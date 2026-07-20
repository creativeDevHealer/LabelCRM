/**
 * PayPlus return handler.
 *
 * PayPlus redirects the *browser* here (refURL_success / refURL_failure) after
 * checkout. We render a tiny HTML page that:
 *   - posts a `payplus-return` message to the opener/parent (so the in-app
 *     modal can close + reconcile), and
 *   - top-navigates back to the app path (?payplus=<status>&session=<id>) for
 *     the full-page redirect flow.
 *
 * We also provision here. In production the signed callback usually lands
 * first and this is an idempotent no-op; on deploys PayPlus can't reach
 * (localhost dev) it is the only activation path.
 *
 * IMPORTANT: the browser return carries no signature, so it is NOT trusted on
 * its own. Provisioning from here goes through Transactions/View to confirm
 * with PayPlus that the transaction really was approved.
 */

import { applyPayplusCheckoutResult } from "@/lib/billing/payplus-provision";
import { verifyTransactionBySessionId } from "@/lib/payplus/client";
import { resolveSiteUrl } from "@/lib/payplus/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function safeRedirectPath(raw: string | null): string {
  // Only allow same-site absolute paths — never an external URL.
  if (!raw) return "/dashboard/settings";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/dashboard/settings";
  return raw;
}

function buildHtml(
  target: string,
  status: string,
  session: string,
  origin: string,
): string {
  const safeTarget = JSON.stringify(target);
  const safeStatus = JSON.stringify(status);
  const safeSession = JSON.stringify(session);
  const safeOrigin = JSON.stringify(origin);
  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>מעבירים…</title></head>
<body>
  <p>מעבירים בחזרה למערכת…</p>
  <script>
    (function () {
      var target = ${safeTarget};
      var origin = ${safeOrigin};
      var payload = { type: 'payplus-return', status: ${safeStatus}, session: ${safeSession} };
      // Target our own origin rather than '*' — this page is served from our
      // domain, so the opener/parent is same-origin and no other embedder
      // should be able to read the message.
      try {
        if (window.opener && window.opener !== window) {
          window.opener.postMessage(payload, origin);
          window.close();
          return;
        }
      } catch (e) {}
      try { window.parent && window.parent.postMessage(payload, origin); } catch (e) {}
      try {
        if (window.top && window.top !== window) { window.top.location.replace(target); return; }
      } catch (e) {}
      window.location.replace(target);
    })();
  </script>
</body>
</html>`;
}

async function handle(request: Request) {
  const url = new URL(request.url);
  const status = url.searchParams.get("status") === "success" ? "success" : "fail";
  const session = url.searchParams.get("session")?.trim() ?? "";
  const redirectPath = safeRedirectPath(url.searchParams.get("redirect"));
  const site = resolveSiteUrl();

  if (session && status === "success") {
    try {
      // The return URL is attacker-controllable — anyone can hit it with a
      // session id and status=success. Confirm with PayPlus before provisioning.
      const verified = await verifyTransactionBySessionId(session);

      if (verified.ok && verified.approved) {
        // Payload is intentionally minimal: Transactions/View told us it was
        // approved, but the return query string does not carry the token. If
        // the callback hasn't landed yet this records the approval; the
        // callback then fills in the token, or the session stays incomplete
        // and the user is prompted to retry rather than silently un-renewable.
        await applyPayplusCheckoutResult(
          session,
          Object.fromEntries(url.searchParams),
          "return",
        );
      } else {
        console.warn("payplus-return: not confirmed by PayPlus", {
          session,
          detail: verified.detail,
        });
      }
    } catch (error) {
      console.error("payplus-return: provisioning failed", error);
    }
  }

  const target = `${site}${redirectPath}${
    redirectPath.includes("?") ? "&" : "?"
  }payplus=${status}&session=${encodeURIComponent(session)}`;

  return new Response(buildHtml(target, status, session, site), {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

export async function GET(request: Request) {
  return handle(request);
}
export async function POST(request: Request) {
  return handle(request);
}
