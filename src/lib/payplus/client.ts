/**
 * PayPlus REST client (server-only).
 *
 * Replaces lib/tranzila/client.ts. Key differences from the Tranzila flow:
 *
 *   - Checkout is a hosted page created via an authenticated API call
 *     (PaymentPages/generateLink) rather than a POSTed form. We get back a URL
 *     and load it in an iframe, so there are no card fields in our markup.
 *   - The callback is a signed JSON POST. PayPlus HMACs the body with the API
 *     secret key and sends it in a `hash` header, so we can verify authenticity
 *     instead of trusting a session id in a query string.
 *   - Renewals still charge the saved token ourselves (Transactions/Charge with
 *     use_token) rather than using PayPlus standing orders, preserving the
 *     dunning + tax-invoice logic already built around the cron.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

import {
  requireEnv,
  resolvePayplusBaseUrl,
  type Cadence,
  type CheckoutMode,
  type PaidPlanId,
} from "@/lib/payplus/config";

export { isPayplusConfigured } from "@/lib/payplus/config";

/* -------------------- Low-level request -------------------- */

export type PayplusResponse<T> = {
  ok: boolean;
  status: number;
  data: T | null;
  description: string | null;
  raw: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

async function payplusPost<T>(
  path: string,
  body: Record<string, unknown>,
): Promise<PayplusResponse<T>> {
  const response = await fetch(`${resolvePayplusBaseUrl()}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "api-key": requireEnv("PAYPLUS_API_KEY"),
      "secret-key": requireEnv("PAYPLUS_SECRET_KEY"),
    },
    body: JSON.stringify(body),
  });

  const raw = await response.text();

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      ok: false,
      status: response.status,
      data: null,
      description: "Response was not JSON",
      raw,
    };
  }

  const root = asRecord(parsed);
  // PayPlus spells the status wrapper "results" on some endpoints and
  // "result" on others.
  const results = asRecord(root?.results) ?? asRecord(root?.result);
  const statusText = firstString(results?.status);
  const description = firstString(results?.description);

  return {
    ok: response.ok && statusText?.toLowerCase() === "success",
    status: response.status,
    data: (root?.data as T) ?? null,
    description,
    raw,
  };
}

/* -------------------- Callback verification -------------------- */

/**
 * PayPlus signs the callback body with HMAC-SHA256 keyed by the API secret,
 * base64-encoded, in a `hash` header.
 *
 * Hash the RAW request bytes, never a re-serialized object. PayPlus's own
 * sample hashes JSON.stringify(parsedBody), which only matches when the parser
 * happens to preserve key order and emit identical whitespace — it produces
 * signatures that pass or fail seemingly at random.
 */
export function verifyCallbackSignature(
  rawBody: string,
  hashHeader: string | null,
): boolean {
  if (!hashHeader) return false;

  const expected = createHmac("sha256", requireEnv("PAYPLUS_SECRET_KEY"))
    .update(rawBody, "utf8")
    .digest("base64");

  const a = Buffer.from(expected);
  const b = Buffer.from(hashHeader);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/* -------------------- Payload extraction -------------------- */

export type CallbackPayload = Record<string, unknown>;

/**
 * PayPlus names the saved card `token_uid` — confirmed from a live return
 * (`type=token&status_code=000&token_uid=…`). The docs never state this and
 * their own endpoints disagree elsewhere (`token` on Transactions/Charge,
 * `card_token` on RecurringPayments/Add), so documented spellings are kept as
 * fallbacks.
 */
export function extractPayplusToken(payload: CallbackPayload): string | null {
  const data = asRecord(payload.data);
  const transaction = asRecord(payload.transaction);
  const card = asRecord(data?.card_information);

  return firstString(
    card?.token_uid,
    data?.token_uid,
    transaction?.token_uid,
    payload.token_uid,
    card?.token,
    card?.card_token,
    data?.token,
    data?.card_token,
  );
}

/** Required alongside the token on every Transactions/Charge with use_token. */
export function extractPayplusCustomerUid(
  payload: CallbackPayload,
): string | null {
  const data = asRecord(payload.data);
  const transaction = asRecord(payload.transaction);
  return firstString(
    data?.customer_uid,
    transaction?.customer_uid,
    payload.customer_uid,
  );
}

export function extractTransactionUid(payload: CallbackPayload): string | null {
  const transaction = asRecord(payload.transaction);
  return firstString(
    transaction?.uid,
    payload.transaction_uid,
    payload.uid,
  );
}

export function extractCardMeta(payload: CallbackPayload): {
  last4: string | null;
  brand: string | null;
} {
  const data = asRecord(payload.data);
  const card = asRecord(data?.card_information);

  return {
    last4: firstString(card?.four_digits, data?.four_digits, payload.four_digits),
    brand: firstString(card?.brand_name, card?.brand_id, data?.brand_id),
  };
}

/**
 * Whether PayPlus approved the transaction.
 *
 * The approval code is "000" in return-URL query strings but can arrive as a
 * JSON number (0) in the callback body, so both are accepted. Reject only on an
 * explicit non-approval, never because a field was an unexpected type.
 */
export function describeApproval(payload: CallbackPayload): {
  approved: boolean;
  statusCode: string | null;
  status: string | null;
} {
  const transaction = asRecord(payload.transaction);
  const data = asRecord(payload.data);

  const rawCode =
    transaction?.status_code ?? data?.status_code ?? payload.status_code ?? null;
  const rawStatus = transaction?.status ?? data?.status ?? payload.status ?? null;

  const statusCode =
    typeof rawCode === "number"
      ? String(rawCode)
      : typeof rawCode === "string" && rawCode.trim()
        ? rawCode.trim()
        : null;

  const status =
    typeof rawStatus === "string" && rawStatus.trim() ? rawStatus.trim() : null;

  const codeApproved = statusCode !== null && Number(statusCode) === 0;
  const textApproved = status === "approved" || status === "success";

  return { approved: codeApproved || textApproved, statusCode, status };
}

export function isApproved(payload: CallbackPayload): boolean {
  return describeApproval(payload).approved;
}

/**
 * A capture-only page (trial / card update) succeeds when a token comes back,
 * regardless of the amount being zero.
 */
export function isTokenCaptureSuccess(
  payload: CallbackPayload,
  token: string | null,
): boolean {
  if (!token) return false;
  const { statusCode, status } = describeApproval(payload);
  if (statusCode === null && status === null) return true;
  return describeApproval(payload).approved;
}

/* -------------------- Hosted page checkout -------------------- */

/** J4 — charge immediately. */
const CHARGE_METHOD_CHARGE = 1;
/** J2 — validate the card and return a token without capturing funds. */
const CHARGE_METHOD_TOKEN = 5;

export type PayplusCheckoutBuildInput = {
  plan: PaidPlanId;
  cadence: Cadence;
  mode: CheckoutMode;
  /** Amount to show/charge. 0 for capture-only modes. */
  amount: number;
  sessionId: string;
  userEmail: string | null;
  productIdentifier: string;
  /** Full return-route base, e.g. https://site/api/billing/payplus/return */
  returnUrlBase: string;
  /** Where the browser should land after checkout (path on our site). */
  redirectPath: string;
  /** Full callback URL (server-to-server). */
  callbackUrl: string;
};

export type PayplusCheckoutBuildResult = {
  paymentPageLink: string;
  pageRequestUid: string | null;
};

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

export async function buildPayplusCheckout(
  input: PayplusCheckoutBuildInput,
): Promise<PayplusCheckoutBuildResult> {
  const captureOnly = input.mode === "trial" || input.mode === "update_card";

  const body: Record<string, unknown> = {
    // No terminal_uid here — generateLink takes payment_page_uid, and the page
    // is already bound to a terminal. terminal_uid is only required on the
    // direct /Transactions/* calls.
    payment_page_uid: requireEnv("PAYPLUS_PAYMENT_PAGE_UID"),
    amount: input.amount,
    currency_code: "ILS",
    charge_method: captureOnly ? CHARGE_METHOD_TOKEN : CHARGE_METHOD_CHARGE,
    // Renewals re-charge this token from our cron.
    create_token: true,
    language_code: "he",
    sendEmailApproval: true,
    sendEmailFailure: false,
    refURL_success: buildReturnUrl(
      input.returnUrlBase,
      "success",
      input.sessionId,
      input.redirectPath,
    ),
    refURL_failure: buildReturnUrl(
      input.returnUrlBase,
      "fail",
      input.sessionId,
      input.redirectPath,
    ),
    refURL_cancel: buildReturnUrl(
      input.returnUrlBase,
      "fail",
      input.sessionId,
      input.redirectPath,
    ),
    refURL_callback: input.callbackUrl,
    send_failure_callback: true,
    // Our session id round-trips here — it is the only correlation key, since
    // Transactions/View cannot be queried by page_request_uid.
    more_info: input.sessionId,
    items: [
      {
        name: input.productIdentifier,
        quantity: 1,
        price: input.amount,
      },
    ],
  };

  const cashierUid = process.env.PAYPLUS_CASHIER_UID?.trim();
  if (cashierUid) body.cashier_uid = cashierUid;

  if (input.userEmail) {
    body.customer = { email: input.userEmail };
  }

  const response = await payplusPost<{
    page_request_uid?: string;
    payment_page_link?: string;
  }>("/PaymentPages/generateLink", body);

  const link = response.data?.payment_page_link;
  if (!response.ok || !link) {
    throw new Error(
      `PayPlus generateLink failed (${response.status}): ${
        response.description ?? response.raw.slice(0, 300)
      }`,
    );
  }

  return {
    paymentPageLink: link,
    pageRequestUid: response.data?.page_request_uid ?? null,
  };
}

/* -------------------- Token charge (renewals) -------------------- */

/**
 * Charge a saved card token. Used by the renewal cron for trial conversion,
 * period renewal, and dunning retries.
 *
 * customer_uid is mandatory whenever use_token is true — a token alone is not
 * enough, which is why it is persisted next to the token.
 */
export async function chargePayplusToken(input: {
  token: string;
  customerUid: string;
  amount: number;
  reference?: string;
}): Promise<{ ok: boolean; payload: CallbackPayload; raw: string }> {
  const body: Record<string, unknown> = {
    terminal_uid: requireEnv("PAYPLUS_TERMINAL_UID"),
    cashier_uid: requireEnv("PAYPLUS_CASHIER_UID"),
    amount: input.amount,
    currency_code: "ILS",
    use_token: true,
    token: input.token,
    customer_uid: input.customerUid,
    credit_terms: 1,
  };

  if (input.reference) body.more_info = input.reference;

  const response = await payplusPost<Record<string, unknown>>(
    "/Transactions/Charge",
    body,
  );

  let payload: CallbackPayload = {};
  try {
    payload = (JSON.parse(response.raw) as CallbackPayload) ?? {};
  } catch {
    payload = {};
  }

  return { ok: response.ok, payload, raw: response.raw };
}

/* -------------------- Verification fallback -------------------- */

/**
 * Ask PayPlus directly whether a session's transaction was approved, looking it
 * up by the id we stashed in more_info. Used when a callback arrives without a
 * verifiable signature — never grant entitlement on an unsigned callback
 * without passing through here.
 */
export async function verifyTransactionBySessionId(sessionId: string): Promise<{
  ok: boolean;
  approved: boolean;
  detail: string;
}> {
  const response = await payplusPost<unknown>("/Transactions/View", {
    more_info: sessionId,
  });

  if (!response.ok) {
    return {
      ok: false,
      approved: false,
      detail: response.description ?? response.raw.slice(0, 300),
    };
  }

  const rows = Array.isArray(response.data) ? response.data : [];
  for (const entry of rows) {
    const record = asRecord(entry);
    const transaction = asRecord(record?.transaction) ?? record;
    if (transaction && describeApproval({ transaction }).approved) {
      return { ok: true, approved: true, detail: "approved" };
    }
  }

  return {
    ok: true,
    approved: false,
    detail: `no approved transaction for session (${rows.length} rows)`,
  };
}

/* -------------------- Request helpers -------------------- */

/** Resolve checkout session id from a callback/return request. */
export function resolveCheckoutSessionId(
  request: Request,
  payload: CallbackPayload,
): string | null {
  const fromQuery = new URL(request.url).searchParams.get("session")?.trim();
  if (fromQuery) return fromQuery;

  const transaction = asRecord(payload.transaction);
  const data = asRecord(payload.data);
  return firstString(transaction?.more_info, data?.more_info, payload.more_info);
}

/** Parse a callback body: JSON, falling back to form encoding. */
export async function parseCallbackPayload(
  rawBody: string,
  request: Request,
): Promise<CallbackPayload> {
  if (!rawBody) {
    return Object.fromEntries(new URL(request.url).searchParams);
  }

  try {
    return JSON.parse(rawBody) as CallbackPayload;
  } catch {
    return Object.fromEntries(new URLSearchParams(rawBody));
  }
}
