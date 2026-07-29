/**
 * Tranzila hosted-iframe checkout + token-charge client.
 *
 * Ported from the chatmen-onboarding Supabase Edge Function to Node/Next
 * (process.env instead of Deno.env, global fetch). We use the DirectNG
 * hosted iframe for card capture and the tranzila31tk.cgi token endpoint
 * for offline renewals. Standing orders / API V2 are intentionally NOT
 * used — renewals are driven by our own cron re-charging the saved token.
 *
 * Server-only. Never import from a client component.
 */

import {
  expiresAtFor,
  periodTypeFor,
  resolveCheckoutMode,
  resolveProductIdentifier,
  type Cadence,
  type CheckoutMode,
  type PaidPlanId,
} from "./config";

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing environment variable: ${name}`);
  return value;
}

export function isTranzilaConfigured(): boolean {
  return !!process.env.TRANZILA_TERMINAL_NAME?.trim();
}

/* -------------------- Response parsing -------------------- */

export function parseTranzilaCgiResponse(raw: string): Record<string, string> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith("{")) {
    try {
      const json = JSON.parse(trimmed) as Record<string, unknown>;
      return Object.fromEntries(
        Object.entries(json).map(([k, v]) => [k, String(v ?? "")]),
      );
    } catch {
      // fall through to query-string parsing
    }
  }
  const query = trimmed.includes("=") ? trimmed.replace(/^\?/, "") : "";
  if (query) return Object.fromEntries(new URLSearchParams(query));
  return {};
}

export function isTranzilaSuccessCode(code: string | null | undefined): boolean {
  if (!code) return false;
  const normalized = code.trim();
  return normalized === "000" || normalized === "0";
}

export function extractTranzilaToken(
  payload: Record<string, string>,
): string | null {
  const candidates = [
    payload.TranzilaTK,
    payload.tranzilatk,
    payload.tranzila_tk,
    payload.token,
  ];
  for (const value of candidates) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

export function extractTranzilaExpdate(
  payload: Record<string, string>,
): string | null {
  const direct = payload.expdate?.trim() || payload.expDate?.trim();
  if (direct && /^\d{4}$/.test(direct)) return direct;
  const month = payload.expmonth?.trim() || payload.ccmonth?.trim();
  const year = payload.expyear?.trim() || payload.ccyear?.trim();
  if (month && year) {
    const yy = year.length === 4 ? year.slice(-2) : year;
    const mm = month.padStart(2, "0");
    return `${mm}${yy}`;
  }
  return null;
}

/** Tranzila's numeric `cardtype` → human brand. Values are Tranzila's
 *  documented issuer codes; unknown codes fall back to null. */
const TRANZILA_CARD_BRANDS: Record<string, string> = {
  "1": "Isracard",
  "2": "Visa",
  "3": "Mastercard",
  "4": "American Express",
  "5": "Diners",
  "6": "Discover",
};

/** Pull a displayable card summary (last 4 + brand) from a Tranzila
 *  payload. Both fields are best-effort — Tranzila's field set varies by
 *  terminal config, so callers must handle nulls. */
export function extractCardMeta(payload: Record<string, string>): {
  last4: string | null;
  brand: string | null;
} {
  const ccno =
    payload.ccno?.trim() ||
    payload.cc_no?.trim() ||
    payload.card_number?.trim() ||
    "";
  const digits = ccno.replace(/\D/g, "");
  const last4 = digits.length >= 4 ? digits.slice(-4) : null;

  const named =
    payload.card_type_name?.trim() ||
    payload.cardissuer?.trim() ||
    payload.issuer?.trim();
  const brand =
    (named && /[A-Za-z\u0590-\u05FF]/.test(named) ? named : null) ??
    TRANZILA_CARD_BRANDS[payload.cardtype?.trim() ?? ""] ??
    null;

  return { last4, brand };
}

/** Trial capture (tranmode=K, sum=0) may return no Response code; a token
 *  is enough to consider the card successfully saved. */
export function isTranzilaTokenCaptureSuccess(
  payload: Record<string, string>,
  token: string | null,
): boolean {
  if (!token) return false;
  const responseCode = payload.Response ?? payload.response ?? null;
  if (responseCode === undefined || responseCode === null || responseCode === "") {
    return true;
  }
  return isTranzilaSuccessCode(responseCode);
}

/* -------------------- Token charge (renewals) -------------------- */

function resolveTokenChargeTerminal(): string {
  return (
    process.env.TRANZILA_TERMINAL_TOKEN?.trim() ||
    requireEnv("TRANZILA_TERMINAL_NAME")
  );
}

function resolveTokenChargePassword(): string {
  return (
    process.env.TRANZILA_TERMINAL_TOKEN_PW?.trim() ||
    requireEnv("TRANZILA_TERMINAL_PW")
  );
}

export async function chargeTranzilaToken(input: {
  token: string;
  expdate: string;
  sum: number;
  reference?: string;
}): Promise<{ ok: boolean; payload: Record<string, string>; raw: string }> {
  const url = new URL("https://secure5.tranzila.com/cgi-bin/tranzila31tk.cgi");
  url.searchParams.set("supplier", resolveTokenChargeTerminal());
  url.searchParams.set("sum", String(input.sum));
  url.searchParams.set("currency", "1");
  url.searchParams.set("cred_type", "1");
  url.searchParams.set("tranmode", "A");
  url.searchParams.set("TranzilaTK", input.token);
  url.searchParams.set("expdate", input.expdate);
  url.searchParams.set("TranzilaPW", resolveTokenChargePassword());
  if (input.reference) url.searchParams.set("pdesc", input.reference);

  const response = await fetch(url.toString(), { method: "GET" });
  const raw = (await response.text()).trim();
  const payload = parseTranzilaCgiResponse(raw);
  const responseCode = payload.Response ?? payload.response ?? null;
  return { ok: isTranzilaSuccessCode(responseCode), payload, raw };
}

/* -------------------- Hosted iframe checkout -------------------- */

export type TranzilaCheckoutTarget = "iframe" | "top" | "popup";

export type TranzilaCheckoutBuildInput = {
  plan: PaidPlanId;
  cadence: Cadence;
  mode: CheckoutMode;
  amount: number;
  sessionId: string;
  userEmail: string | null;
  /** Full return-route base, e.g. https://site/api/billing/tranzila/return */
  returnUrlBase: string;
  /** Where the browser should land after checkout (path on our site). */
  redirectPath: string;
  /** Full notify-route URL (already carries ?session=). */
  notifyUrl: string;
};

export type TranzilaCheckoutBuildResult = {
  supplier: string;
  iframeUrl: string;
  formFields: Record<string, string>;
  useIframeSrc: boolean;
  checkoutTarget: TranzilaCheckoutTarget;
};

function resolveTranzilaIframeHost(): string {
  return (
    process.env.TRANZILA_IFRAME_HOST?.trim() || "https://direct.tranzila.com"
  );
}

function resolveCheckoutTarget(): TranzilaCheckoutTarget {
  const mode = (
    process.env.TRANZILA_CHECKOUT_TARGET ??
    process.env.NEXT_PUBLIC_TRANZILA_CHECKOUT_TARGET
  )
    ?.trim()
    .toLowerCase();
  return mode === "top" || mode === "popup" ? mode : "iframe";
}

function buildReturnUrl(
  returnUrlBase: string,
  status: "success" | "fail",
  sessionId: string,
  redirectPath: string,
): string {
  const url = new URL(returnUrlBase);
  url.searchParams.set("status", status);
  url.searchParams.set("session", sessionId);
  url.searchParams.set("redirect", redirectPath);
  return url.toString();
}

/** Append checkout session to the notify base URL. */
export function buildTranzilaNotifyUrl(
  notifyUrlBase: string,
  sessionId: string,
): string {
  const url = new URL(notifyUrlBase);
  url.searchParams.set("session", sessionId);
  return url.toString();
}

/** Resolve checkout session id from a notify/return request. */
export function resolveCheckoutSessionId(
  request: Request,
  payload: Record<string, string>,
): string | null {
  const fromQuery = new URL(request.url).searchParams.get("session")?.trim();
  if (fromQuery) return fromQuery;
  const fromBody = payload.session?.trim() || payload.myid?.trim();
  return fromBody || null;
}

/**
 * Surface Apple Pay + Google Pay in the Tranzila iframe. Terminal-side toggles
 * must also be on in my.tranzila.com.
 *
 * Wallets require a NON-ZERO sum. Confirmed in Tranzila's own page script
 * (direct.tranzila.com/js/npay.js): Google Pay reads `#sum` only when > 0 and
 * otherwise aborts with `err_google_pay`, while Apple Pay is handed
 * `amount: 0`, which ApplePaySession rejects. That is why capture-only
 * checkouts verify ₪1 instead of sending sum=0 — see resolveVerifyAmount.
 */
function appendWalletPaymentOptions(params: Record<string, string>): void {
  params.apple_pay = "1";
  params.google_pay = "1";
  params.allowpaymentrequest = "true";
}

/**
 * Amount used to verify (J5) the card on a capture-only checkout.
 *
 * Not captured — tranmode=VK runs a verification, so this is an authorization
 * hold that releases on its own, not a charge. It exists only because wallets
 * need a non-zero sum to render, and it is hidden from the customer with
 * `hidesum=1` (Tranzila permits that flag only with tranmode K / VK / NK).
 */
function resolveVerifyAmount(): number {
  const raw = process.env.TRANZILA_VERIFY_AMOUNT?.trim();
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function buildIframeQueryParams(
  input: TranzilaCheckoutBuildInput,
): Record<string, string> {
  const productId = resolveProductIdentifier(input.plan, input.cadence);
  // Trial and update-card both only capture a token (no charge today).
  const captureOnly = input.mode === "trial" || input.mode === "update_card";

  const params: Record<string, string> = {
    // Capture-only: tranmode VK verifies (J5) a ₪1 hold AND returns a token —
    // no money is captured. VK rather than plain K because wallets refuse to
    // render at sum=0, which made capture-only checkouts card-only. The sum is
    // hidden from the customer via hidesum below.
    // Immediate: tranmode AK = charge + return TranzilaTK so the renewal
    // cron can re-charge at end-of-period.
    sum: captureOnly ? String(resolveVerifyAmount()) : String(input.amount),
    cred_type: "1",
    currency: "1",
    tranmode: captureOnly ? "VK" : "AK",
    lang: "il",
    success_url_address: buildReturnUrl(
      input.returnUrlBase,
      "success",
      input.sessionId,
      input.redirectPath,
    ),
    fail_url_address: buildReturnUrl(
      input.returnUrlBase,
      "fail",
      input.sessionId,
      input.redirectPath,
    ),
    notify_url_address: input.notifyUrl,
    pdesc: productId,
    nologo: "1",
  };

  if (input.mode === "trial") {
    params.buttonLabel = "התחל ניסיון חינם";
  } else if (input.mode === "update_card") {
    params.buttonLabel = "שמירת כרטיס";
  }

  if (captureOnly) {
    // Tranzila allows hidesum only with tranmode K / VK / NK. Without it the
    // page would show the ₪1 verification next to "free trial" copy.
    params.hidesum = "1";
  }

  // Wallets on every path now that capture-only carries a non-zero sum.
  appendWalletPaymentOptions(params);

  // Render the custom-branded template instead of Tranzila's default form.
  // Inert until Tranzila installs the template against this terminal (see
  // tranzila-template/README.md); off by default so a fresh deploy never
  // renders a template that isn't there yet.
  if (process.env.TRANZILA_USE_CUSTOM_TEMPLATE === "true") {
    params.template = "custom";
  }

  if (input.userEmail) params.email = input.userEmail;
  return params;
}

export function buildTranzilaCheckout(
  input: TranzilaCheckoutBuildInput,
): TranzilaCheckoutBuildResult {
  const supplier = requireEnv("TRANZILA_TERMINAL_NAME");
  const host = resolveTranzilaIframeHost().replace(/\/$/, "");
  const params = buildIframeQueryParams(input);
  const postUrl = `${host}/${supplier}/iframenew.php`;
  return {
    supplier,
    iframeUrl: postUrl,
    formFields: params,
    useIframeSrc: false,
    checkoutTarget: resolveCheckoutTarget(),
  };
}

/* -------------------- Notify payload parsing -------------------- */

export async function parseNotifyPayload(
  request: Request,
): Promise<Record<string, string>> {
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const json = (await request.json()) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(json).map(([k, v]) => [k, String(v ?? "")]),
    );
  }
  if (
    contentType.includes("application/x-www-form-urlencoded") ||
    contentType.includes("multipart/form-data")
  ) {
    const form = await request.formData();
    return Object.fromEntries(
      [...form.entries()].map(([k, v]) => [k, String(v)]),
    );
  }
  const url = new URL(request.url);
  return Object.fromEntries(url.searchParams.entries());
}

/* -------------------- Re-exports for convenience -------------------- */

export {
  expiresAtFor,
  periodTypeFor,
  resolveCheckoutMode,
  resolveProductIdentifier,
};
