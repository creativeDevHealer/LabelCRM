/**
 * Dev Corrections §8 — Green API (unofficial WhatsApp API) client.
 *
 * Per-user credentials (instance id + API token, from the user's Green API
 * console) live on the `user_integrations` row for integration_id
 * 'whatsapp-green', config:
 *   { instance_id, api_token, phone? }
 *
 * The connect flow: user pastes instance id + token → we poll
 * getStateInstance; while 'notAuthorized' we render the QR from the /qr
 * endpoint; once 'authorized' the integration flips to connected.
 *
 * Server-only — the API token must never reach the client.
 */

export type GreenApiConfig = {
  instance_id: string;
  api_token: string;
  phone?: string;
};

export type GreenApiState =
  | "authorized"
  | "notAuthorized"
  | "starting"
  | "blocked"
  | "unknown";

function baseUrl(cfg: GreenApiConfig, method: string): string {
  return `https://api.green-api.com/waInstance${encodeURIComponent(
    cfg.instance_id,
  )}/${method}/${encodeURIComponent(cfg.api_token)}`;
}

export async function getInstanceState(
  cfg: GreenApiConfig,
): Promise<GreenApiState> {
  try {
    const resp = await fetch(baseUrl(cfg, "getStateInstance"), {
      cache: "no-store",
    });
    if (!resp.ok) return "unknown";
    const json = (await resp.json()) as { stateInstance?: string };
    const s = json.stateInstance ?? "";
    if (s === "authorized") return "authorized";
    if (s === "notAuthorized") return "notAuthorized";
    if (s === "starting") return "starting";
    if (s === "blocked") return "blocked";
    return "unknown";
  } catch {
    return "unknown";
  }
}

/** Base64 QR image while the instance awaits a scan; null otherwise. */
export async function getQrCode(cfg: GreenApiConfig): Promise<string | null> {
  try {
    const resp = await fetch(baseUrl(cfg, "qr"), { cache: "no-store" });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { type?: string; message?: string };
    if (json.type === "qrCode" && json.message) return json.message;
    return null;
  } catch {
    return null;
  }
}

/** Normalize an Israeli-style phone to a WhatsApp chatId. "0501234567" →
 *  "972501234567@c.us"; already-international numbers pass through. */
export function phoneToChatId(rawPhone: string): string | null {
  const digits = rawPhone.replace(/\D/g, "");
  if (!digits) return null;
  let intl = digits;
  if (digits.startsWith("0")) intl = `972${digits.slice(1)}`;
  if (intl.length < 8) return null;
  return `${intl}@c.us`;
}

/* ---------------------------------------------------------------------------
 * Partner API (Lee brief §1) — with a Green API PARTNER account, Label
 * creates instances programmatically so the user never touches
 * credentials: click Connect → QR → scan → done. Requires the
 * GREEN_API_PARTNER_TOKEN env var; without it the UI falls back to the
 * manual instance-id/token form.
 * ------------------------------------------------------------------------- */

export function isGreenApiPartnerConfigured(): boolean {
  return !!process.env.GREEN_API_PARTNER_TOKEN?.trim();
}

/** Create a fresh instance under the partner account. Returns the
 *  credentials the rest of the client operates on. */
export async function createPartnerInstance(
  name: string,
): Promise<{ cfg?: GreenApiConfig; error?: string }> {
  const partnerToken = process.env.GREEN_API_PARTNER_TOKEN?.trim();
  if (!partnerToken) return { error: "partner token not configured" };
  try {
    const resp = await fetch(
      `https://api.green-api.com/partner/createInstance/${encodeURIComponent(partnerToken)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      },
    );
    if (!resp.ok) {
      return { error: `partner createInstance ${resp.status}: ${await resp.text()}` };
    }
    const json = (await resp.json()) as {
      idInstance?: number | string;
      apiTokenInstance?: string;
    };
    if (!json.idInstance || !json.apiTokenInstance) {
      return { error: "partner createInstance: malformed response" };
    }
    return {
      cfg: {
        instance_id: String(json.idInstance),
        api_token: json.apiTokenInstance,
      },
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/** Delete a partner-created instance (best-effort, on disconnect). */
export async function deletePartnerInstance(
  instanceId: string,
): Promise<void> {
  const partnerToken = process.env.GREEN_API_PARTNER_TOKEN?.trim();
  if (!partnerToken) return;
  try {
    await fetch(
      `https://api.green-api.com/partner/deleteInstanceAccount/${encodeURIComponent(partnerToken)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idInstance: Number(instanceId) }),
      },
    );
  } catch {
    /* best-effort */
  }
}

export async function sendWhatsAppMessage(
  cfg: GreenApiConfig,
  opts: { phone: string; message: string },
): Promise<{ ok: boolean; error?: string }> {
  const chatId = phoneToChatId(opts.phone);
  if (!chatId) return { ok: false, error: "invalid phone" };
  try {
    const resp = await fetch(baseUrl(cfg, "sendMessage"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId, message: opts.message }),
    });
    if (!resp.ok) {
      return { ok: false, error: `green-api ${resp.status}: ${await resp.text()}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
