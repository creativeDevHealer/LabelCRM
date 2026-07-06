/**
 * Tranzila return handler.
 *
 * Tranzila redirects the *browser* here (success_url / fail_url) after
 * checkout. We render a tiny HTML page that:
 *   - posts a `tranzila-return` message to the opener (so the in-app modal
 *     can close + reconcile), and
 *   - top-navigates back to the app path (?tranzila=<status>&session=<id>)
 *     for the full-page redirect flow.
 *
 * Public — no secrets; the session UUID is echoed back to our own origin.
 */

import { parseNotifyPayload } from "@/lib/tranzila/client";
import { resolveSiteUrl } from "@/lib/tranzila/config";

export const dynamic = "force-dynamic";

function safeRedirectPath(raw: string | null): string {
  // Only allow same-site absolute paths — never an external URL.
  if (!raw) return "/dashboard/settings";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/dashboard/settings";
  return raw;
}

function buildHtml(target: string, status: string, session: string): string {
  const safeTarget = JSON.stringify(target);
  const safeStatus = JSON.stringify(status);
  const safeSession = JSON.stringify(session);
  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>מעבירים…</title></head>
<body>
  <p>מעבירים בחזרה למערכת…</p>
  <script>
    (function () {
      var target = ${safeTarget};
      var payload = { type: 'tranzila-return', status: ${safeStatus}, session: ${safeSession} };
      try { window.parent && window.parent.postMessage(payload, '*'); } catch (e) {}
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
  try {
    const url = new URL(request.url);
    const payload = await parseNotifyPayload(request);

    const rawStatus = (
      url.searchParams.get("status") ||
      payload.status ||
      "fail"
    ).toLowerCase();
    const status = rawStatus === "success" ? "success" : "fail";
    const session =
      url.searchParams.get("session")?.trim() ||
      payload.session?.trim() ||
      payload.myid?.trim() ||
      "";
    const redirectPath = safeRedirectPath(url.searchParams.get("redirect"));

    const site = resolveSiteUrl();
    const sep = redirectPath.includes("?") ? "&" : "?";
    const target = `${site}${redirectPath}${sep}tranzila=${status}${
      session ? `&session=${encodeURIComponent(session)}` : ""
    }`;

    return new Response(buildHtml(target, status, session), {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("tranzila-return error", error);
    return new Response("Error", { status: 500 });
  }
}

export async function GET(request: Request) {
  return handle(request);
}
export async function POST(request: Request) {
  return handle(request);
}
