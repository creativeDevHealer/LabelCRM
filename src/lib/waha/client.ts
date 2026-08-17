/**
 * WAHA (WhatsApp HTTP API) client — self-hosted unofficial WhatsApp backend.
 *
 * Replaces the Green API dependency: instead of one hosted instance per
 * customer, we run a single WAHA server and give each CRM workspace its own
 * *session* on it. See docs/whatsapp-api-feasibility.md for why WAHA over
 * Evolution API.
 *
 * Server-only — WAHA_API_KEY is an admin credential for the whole server and
 * must never reach the browser.
 *
 * Multi-tenancy: one session per workspace, named `w-<workspace-id>`. WAHA
 * session names allow letters, digits, `-` and `_` only, so the uuid works
 * as-is. Every send is scoped by session name, and the inbound webhook maps
 * the session back to the workspace — a tenant can never touch another
 * tenant's session because the name is derived server-side from their auth,
 * never from client input.
 *
 * Docs: https://waha.devlike.pro/docs/how-to/sessions/
 */

const SESSION_PREFIX = "w-";

/** Session lifecycle states reported by WAHA. */
export type WahaSessionStatus =
  | "STOPPED"
  | "STARTING"
  | "SCAN_QR_CODE"
  | "PASSKEY_REQUIRED"
  | "PASSKEY_CONFIRMATION_REQUIRED"
  | "WORKING"
  | "FAILED";

export type WahaConfig = {
  /** WAHA session name for this workspace. */
  session: string;
  /** Connected phone number (E.164, no +), once known. */
  phone?: string;
  /** Display name of the connected WhatsApp account. */
  pushName?: string;
};

export function isWahaConfigured(): boolean {
  return Boolean(process.env.WAHA_BASE_URL?.trim() && process.env.WAHA_API_KEY?.trim());
}

/** Deterministic session name for a workspace. Derived server-side only. */
export function sessionNameFor(workspaceId: string): string {
  return `${SESSION_PREFIX}${workspaceId}`;
}

/** Reverse of sessionNameFor — used by the webhook to route to a tenant. */
export function workspaceIdFromSession(session: string): string | null {
  if (!session.startsWith(SESSION_PREFIX)) return null;
  const id = session.slice(SESSION_PREFIX.length);
  return id.length ? id : null;
}

function baseUrl(): string {
  const raw = process.env.WAHA_BASE_URL?.trim() ?? "";
  return raw.replace(/\/$/, "");
}

type RequestOpts = {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  /** Treat these statuses as success rather than throwing (e.g. 404 on delete). */
  tolerate?: number[];
};

/**
 * Low-level WAHA call. Throws on unexpected status so callers can decide;
 * every public helper below converts that into a typed result instead of
 * letting an exception escape into a request handler.
 */
async function waha<T>(path: string, opts: RequestOpts = {}): Promise<T | null> {
  const key = process.env.WAHA_API_KEY?.trim();
  if (!key || !baseUrl()) throw new Error("WAHA not configured");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const resp = await fetch(`${baseUrl()}${path}`, {
      method: opts.method ?? "GET",
      headers: {
        "X-Api-Key": key,
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: "no-store",
      signal: controller.signal,
    });
    if (!resp.ok) {
      if (opts.tolerate?.includes(resp.status)) return null;
      throw new Error(`WAHA ${opts.method ?? "GET"} ${path} → ${resp.status}: ${await resp.text()}`);
    }
    if (resp.status === 204) return null;
    const text = await resp.text();
    return text ? (JSON.parse(text) as T) : null;
  } finally {
    clearTimeout(timer);
  }
}

/* -------------------- Session lifecycle -------------------- */

type SessionResponse = {
  name: string;
  status: WahaSessionStatus;
  me?: { id?: string; pushName?: string } | null;
};

/**
 * Create the session if absent and make sure it is started. Idempotent —
 * safe to call on every "connect" click. Returns the current status.
 *
 * The webhook is registered as part of session config rather than globally,
 * so each tenant's events arrive with their own HMAC secret.
 */
export async function ensureSession(session: string): Promise<WahaSessionStatus> {
  const existing = await waha<SessionResponse>(`/api/sessions/${encodeURIComponent(session)}`, {
    tolerate: [404],
  });

  if (!existing) {
    await waha(`/api/sessions`, {
      method: "POST",
      body: { name: session, start: true, config: sessionConfig() },
    });
    return "STARTING";
  }

  // A stopped or failed session needs an explicit start before a QR appears.
  if (existing.status === "STOPPED" || existing.status === "FAILED") {
    await waha(`/api/sessions/${encodeURIComponent(session)}/start`, { method: "POST" });
    return "STARTING";
  }
  return existing.status;
}

/** Webhook block attached to every session we create. */
function sessionConfig(): Record<string, unknown> {
  const url = process.env.WAHA_WEBHOOK_URL?.trim();
  const hmacKey = process.env.WAHA_WEBHOOK_SECRET?.trim();
  if (!url) return {};
  return {
    webhooks: [
      {
        url,
        // Only what the CRM consumes — fewer events, less noise, less load.
        events: ["message", "session.status", "message.ack"],
        ...(hmacKey ? { hmac: { key: hmacKey } } : {}),
        retries: { policy: "exponential", delaySeconds: 2, attempts: 5 },
      },
    ],
  };
}

export async function getSessionStatus(
  session: string,
): Promise<{ status: WahaSessionStatus | "NOT_FOUND"; me?: SessionResponse["me"] }> {
  const res = await waha<SessionResponse>(`/api/sessions/${encodeURIComponent(session)}`, {
    tolerate: [404],
  });
  if (!res) return { status: "NOT_FOUND" };
  return { status: res.status, me: res.me };
}

/**
 * QR image for a pending scan, as a data URL ready for <img src>.
 * WAHA returns a binary PNG here, not JSON.
 */
export async function getQrDataUrl(session: string): Promise<string | null> {
  const key = process.env.WAHA_API_KEY?.trim();
  if (!key || !baseUrl()) return null;
  try {
    const resp = await fetch(
      `${baseUrl()}/api/${encodeURIComponent(session)}/auth/qr?format=image`,
      { headers: { "X-Api-Key": key, Accept: "image/png" }, cache: "no-store" },
    );
    if (!resp.ok) return null;
    const buf = Buffer.from(await resp.arrayBuffer());
    if (!buf.length) return null;
    return `data:image/png;base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

/** Log out (frees the phone pairing) and delete the session and its data. */
export async function deleteSession(session: string): Promise<void> {
  const path = `/api/sessions/${encodeURIComponent(session)}`;
  try {
    await waha(`${path}/logout`, { method: "POST", tolerate: [404, 422] });
  } catch {
    /* best-effort — deleting below removes it regardless */
  }
  await waha(path, { method: "DELETE", tolerate: [404] });
}

/** Every session known to the WAHA server, including stopped ones. */
export async function listSessions(): Promise<
  { name: string; status: WahaSessionStatus }[]
> {
  const res = await waha<SessionResponse[]>(`/api/sessions?all=true`);
  return (res ?? []).map((s) => ({ name: s.name, status: s.status }));
}

/** Restart a session in-place — used by the recovery cron on FAILED/STOPPED. */
export async function restartSession(session: string): Promise<void> {
  await waha(`/api/sessions/${encodeURIComponent(session)}/restart`, {
    method: "POST",
    tolerate: [404, 422],
  });
}

/**
 * Is the WAHA server itself reachable? Never throws — this is used by health
 * surfaces that must render a red light rather than a stack trace.
 */
export async function pingServer(): Promise<{ up: boolean; error?: string }> {
  if (!isWahaConfigured()) return { up: false, error: "not configured" };
  try {
    await waha(`/api/sessions?all=true`);
    return { up: true };
  } catch (err) {
    return { up: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/* -------------------- LID resolution -------------------- */

/**
 * Resolve a WhatsApp LID to the real phone number behind it.
 *
 * WhatsApp increasingly addresses conversations by "linked id"
 * (`69570450690085@lid`) instead of by number (`972533556337@c.us`). A LID is
 * an opaque per-account identifier, so a chat addressed that way arrives with
 * no phone number and no name attached — which is why the inbox was showing
 * rows titled "שיחה ללא שם" with a 14-digit non-number underneath.
 *
 * The engine does hold the mapping (tens of thousands of pairs, built from the
 * account's own contact list) and exposes it per-LID. One lookup per new
 * conversation is cheap; the result never changes, so it is cached for the life
 * of the process rather than re-fetched per message.
 *
 * Returns bare digits ("972533556337") to match `phoneFromChatId`, or null when
 * the engine has no mapping — a contact who has never been in this account's
 * address book genuinely has no resolvable number, and inventing one would put
 * us back where we started.
 */
const lidPhoneCache = new Map<string, string | null>();

export function isLidChatId(chatId: string): boolean {
  return chatId.endsWith("@lid");
}

export async function resolveLidPhone(
  session: string,
  lidChatId: string,
): Promise<string | null> {
  if (!isLidChatId(lidChatId)) return null;

  const key = `${session}|${lidChatId}`;
  const cached = lidPhoneCache.get(key);
  if (cached !== undefined) return cached;

  let phone: string | null = null;
  try {
    const res = await waha<{ lid?: string; pn?: string }>(
      `/api/${encodeURIComponent(session)}/lids/${encodeURIComponent(lidChatId)}`,
      { method: "GET" },
    );
    // `pn` comes back as a full chat id ("972533556337@c.us").
    const digits = (res?.pn ?? "").split("@")[0]?.replace(/\D/g, "") ?? "";
    phone = /^\d{6,}$/.test(digits) ? digits : null;
  } catch {
    // A 404 means "no mapping", which is a legitimate answer, not a failure.
    // Anything else is transient — cache the null either way so one unlucky
    // request cannot make every later message pay for the lookup again.
    phone = null;
  }

  lidPhoneCache.set(key, phone);
  return phone;
}

/* -------------------- Messaging -------------------- */

/**
 * Normalise an Israeli-style phone to a WhatsApp chatId.
 * "0501234567" → "972501234567@c.us"; already-international numbers pass through.
 * Kept behaviourally identical to the Green API helper so switching provider
 * cannot silently change who a broadcast reaches.
 */
export function phoneToChatId(rawPhone: string): string | null {
  const digits = rawPhone.replace(/\D/g, "");
  if (!digits) return null;
  let intl = digits;
  if (digits.startsWith("0")) intl = `972${digits.slice(1)}`;
  if (intl.length < 8) return null;
  return `${intl}@c.us`;
}

/**
 * Send a text message.
 *
 * Accepts either a phone number (broadcasts, which start from a contact's
 * number) or a full chat id (replies, which already know the conversation's
 * address).
 *
 * Passing the stored chat id VERBATIM matters: a conversation can be addressed
 * by `@lid` rather than `@c.us`, and rebuilding `<digits>@c.us` from a LID is
 * what produced "no LID found for …@s.whatsapp.net" and a 500 on every reply.
 * Only a genuine phone number may be converted.
 */
export async function sendText(
  session: string,
  opts: { phone?: string; chatId?: string; message: string },
): Promise<{ ok: boolean; id?: string; error?: string }> {
  const chatId = opts.chatId?.includes("@")
    ? opts.chatId
    : phoneToChatId(opts.chatId ?? opts.phone ?? "");
  if (!chatId) return { ok: false, error: "invalid phone" };
  try {
    const res = await waha<{ id?: string | { _serialized?: string } }>("/api/sendText", {
      method: "POST",
      body: { session, chatId, text: opts.message },
    });
    const raw = res?.id;
    const id = typeof raw === "string" ? raw : raw?._serialized;
    return { ok: true, id };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/* -------------------- History (existing conversations) -------------------- */

/**
 * WAHA returns ids either as a bare string or as `{ _serialized }`, depending
 * on engine and endpoint. Normalise once so callers never branch.
 */
function serialisedId(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (raw && typeof raw === "object" && "_serialized" in raw) {
    const v = (raw as { _serialized?: unknown })._serialized;
    if (typeof v === "string") return v;
  }
  return "";
}

export type WahaChatOverview = {
  /** Full chat id, e.g. "972501234567@c.us" or "…@lid". */
  chatId: string;
  name: string;
};

/**
 * Conversations that already exist on the connected phone.
 *
 * WAHA does not replay history to the webhook — it only pushes messages that
 * arrive AFTER pairing — so this is the only way to show a newly-connected
 * workspace the conversations it already has.
 *
 * `tolerate: [404, 501]` because not every WAHA engine implements the chats
 * endpoint; where it is missing, history import degrades to "nothing to
 * import" rather than failing the connect flow.
 */
export async function listWahaChats(
  session: string,
  limit = 100,
): Promise<WahaChatOverview[]> {
  const rows = await waha<unknown[]>(
    `/api/${encodeURIComponent(session)}/chats?limit=${limit}&sortBy=conversationTimestamp&sortOrder=desc`,
    { tolerate: [404, 501] },
  );
  if (!Array.isArray(rows)) return [];
  return rows
    .map((r) => {
      const row = (r ?? {}) as Record<string, unknown>;
      return {
        chatId: serialisedId(row.id),
        name:
          typeof row.name === "string"
            ? row.name
            : typeof row.subject === "string"
              ? row.subject
              : "",
      };
    })
    .filter((c) => c.chatId);
}

/**
 * Recent messages in one conversation, newest-first as WAHA returns them.
 *
 * `downloadMedia=false` on purpose: history import would otherwise pull every
 * image and file on the phone through the WAHA server on connect. Media stays
 * reachable through the live webhook path.
 */
export async function fetchWahaChatMessages(
  session: string,
  chatId: string,
  limit = 50,
): Promise<Record<string, unknown>[]> {
  const rows = await waha<unknown[]>(
    `/api/${encodeURIComponent(session)}/chats/${encodeURIComponent(chatId)}/messages?limit=${limit}&downloadMedia=false`,
    { tolerate: [404, 501] },
  );
  return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
}

/** Normalise one raw WAHA message into the fields history import stores. */
export function normaliseWahaMessage(raw: Record<string, unknown>): {
  id: string;
  body: string | null;
  fromMe: boolean;
  timestamp: number | undefined;
  type: string;
  from: string;
  to: string;
} {
  return {
    id: serialisedId(raw.id),
    body: typeof raw.body === "string" ? raw.body : null,
    fromMe: raw.fromMe === true,
    timestamp: typeof raw.timestamp === "number" ? raw.timestamp : undefined,
    type: typeof raw.type === "string" ? raw.type : "chat",
    from: serialisedId(raw.from),
    to: serialisedId(raw.to),
  };
}
