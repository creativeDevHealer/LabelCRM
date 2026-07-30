import "server-only";

/**
 * Tranzila Hosted Fields — V2 API helpers (server-only).
 *
 * Hosted Fields drives the charge from the browser via the TzlaHostedFields
 * SDK, so the card form is ours (our markup/CSS) and only the secure inputs are
 * Tranzila iframes. Two server-side pieces are required:
 *
 *   1. createHostedHandshakeToken — mints a `thtk` that locks the amount. Hosted
 *      Fields REQUIRES it; a browser that submits a mismatched amount is rejected
 *      with error 912791.
 *   2. verifyTransactionByIndex — after the browser charges, we re-read approval
 *      + the vault token from the Reports API by transaction index. The browser
 *      is never trusted for the outcome.
 *
 * Auth is the V2 four-header HMAC (works from serverless — no IP allowlist,
 * unlike the legacy secure5 CGI). Keys are generated in My Tranzila → API V2
 * keys and are NOT the terminal password.
 *
 * Ported from the verified reference at E:/tranzila_integration.
 */

import { createHmac, randomBytes } from "node:crypto";

function v2Credentials(): { appKey: string; privateKey: string } | null {
  const appKey = process.env.TRANZILA_API_APP_KEY?.trim();
  const privateKey = process.env.TRANZILA_API_PRIVATE_KEY?.trim();
  if (!appKey || !privateKey) return null;
  return { appKey, privateKey };
}

/** access-token = HMAC_SHA256(message=appKey, key=privateKey+time+nonce), hex. */
function authHeaders(creds: { appKey: string; privateKey: string }): Record<string, string> {
  const time = Math.floor(Date.now() / 1000);
  const nonce = randomBytes(20).toString("hex"); // 40 chars
  const accessToken = createHmac("sha256", creds.privateKey + time + nonce)
    .update(creds.appKey)
    .digest("hex");
  return {
    "X-tranzila-api-app-key": creds.appKey,
    "X-tranzila-api-request-time": String(time),
    "X-tranzila-api-nonce": nonce,
    "X-tranzila-api-access-token": accessToken,
    "Content-Type": "application/json",
  };
}

export function isHostedFieldsConfigured(): boolean {
  return Boolean(v2Credentials() && process.env.TRANZILA_TERMINAL_NAME?.trim());
}

/** TranzilaTK shape — classic tokens are 14–64 alphanumerics. */
export function looksLikeTranzilaToken(token: unknown): token is string {
  return typeof token === "string" && /^[A-Za-z0-9]{14,64}$/.test(token);
}

/**
 * Mint a `thtk` handshake token (POST /v2/handshake/create). Locks the amount
 * server-side; valid 20 minutes.
 */
export async function createHostedHandshakeToken(params: {
  sum: number;
  requestParams?: Record<string, unknown>;
}): Promise<{ ok: boolean; thtk?: string; errorCode?: number; message?: string }> {
  const creds = v2Credentials();
  const terminal = process.env.TRANZILA_TERMINAL_NAME?.trim();
  if (!creds || !terminal) {
    return { ok: false, message: "missing_v2_credentials" };
  }

  const res = await fetch("https://api.tranzila.com/v2/handshake/create", {
    method: "POST",
    headers: authHeaders(creds),
    body: JSON.stringify({
      terminal_name: terminal,
      sum: params.sum,
      ...(params.requestParams ? { request_params: params.requestParams } : {}),
    }),
  });
  const text = await res.text();
  let body: { thtk?: string; error_code?: number; message?: string } | null = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }

  const ok = body?.error_code === 0 && typeof body?.thtk === "string" && body.thtk.length > 0;
  return { ok, thtk: ok ? body!.thtk : undefined, errorCode: body?.error_code, message: body?.message };
}

export type TxnLookup = {
  found: boolean;
  approved: boolean;
  amount?: number;
  token?: string;
  expMonth?: string;
  expYear?: string;
  responseCode?: string;
};

/**
 * Read-only lookup of a transaction by its Tranzila index via the Reports API.
 * The anti-forgery check: the browser/callback can claim anything, but only a
 * real transaction shows up here — and we vault the token from THIS result.
 */
export async function verifyTransactionByIndex(index: number): Promise<TxnLookup> {
  const creds = v2Credentials();
  const terminal = process.env.TRANZILA_TERMINAL_NAME?.trim();
  if (!creds || !terminal) return { found: false, approved: false };

  const res = await fetch("https://report.tranzila.com/v1/transaction", {
    method: "POST",
    headers: authHeaders(creds),
    body: JSON.stringify({ terminal_name: terminal, transaction_index: index }),
  });
  const text = await res.text();
  let body: { transactions?: Array<Record<string, unknown>> } | null = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }

  const txns = Array.isArray(body?.transactions) ? body!.transactions! : [];
  const txn = txns.find((t) => Number(t.index) === Number(index)) ?? null;
  if (!txn) return { found: false, approved: false };

  return {
    found: true,
    approved: String(txn.processor_response_code) === "000",
    amount: Number(txn.amount),
    token: typeof txn.credit_card_token === "string" ? txn.credit_card_token : undefined,
    expMonth: txn.expiration_month != null ? String(txn.expiration_month) : undefined,
    expYear: txn.expiration_year != null ? String(txn.expiration_year) : undefined,
    responseCode: String(txn.processor_response_code ?? ""),
  };
}

/**
 * Verify a Hosted Fields charge by index and shape the result into the payload
 * `applyTranzilaCheckoutResult` expects, so the existing provisioning is reused
 * with a token that came from Reports (not the browser).
 *
 * `expectedAmountAgorot` is the anti-forgery amount check — a real capture must
 * report the amount we handshake-locked, so a forged index can't point at an
 * unrelated paid transaction and steal its token.
 */
export async function resolveHostedFieldsPayload(params: {
  index: number;
  expectedAmountAgorot: number;
}): Promise<{ approved: boolean; payload: Record<string, string> } | null> {
  let lookup: TxnLookup | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt) await new Promise((r) => setTimeout(r, 800));
    try {
      lookup = await verifyTransactionByIndex(params.index);
      if (lookup.found) break;
    } catch {
      // retry
    }
  }

  if (!lookup?.found || !lookup.approved || !lookup.token) return { approved: false, payload: {} };
  if (Number(lookup.amount) !== params.expectedAmountAgorot) {
    return { approved: false, payload: {} };
  }

  const expMonth = lookup.expMonth ?? "";
  const expYear = lookup.expYear ? String(lookup.expYear).slice(-2) : "";
  return {
    approved: true,
    payload: {
      Response: "000",
      TranzilaTK: lookup.token,
      expmonth: expMonth,
      expyear: expYear,
      index: String(params.index),
    },
  };
}
