/**
 * Apple Pay domain-association file.
 *
 * Apple verifies you control a domain before allowing Apple Pay on it. It
 * fetches:
 *
 *   https://<domain>/.well-known/apple-developer-merchantid-domain-association
 *
 * PayPlus supplies the file contents when they enable Apple Pay on the
 * account. Paste them into APPLE_PAY_DOMAIN_ASSOCIATION (Vercel env) and this
 * route serves them — no redeploy of a committed file, and each environment
 * can carry its own value.
 *
 * Registration is required because PayPlus's bridge constructs the
 * ApplePaySession in OUR page (Safari won't expose it to a cross-origin
 * iframe), so Apple validates our domain rather than payplus.co.il. It is
 * therefore per-domain: production, preview, and each project separately.
 *
 * Unset env → 404, which is the honest answer: the domain isn't verified yet.
 * A placeholder would fail verification in a way that's harder to diagnose.
 *
 * Exposed at the well-known path via a rewrite in next.config.ts.
 */

export const dynamic = "force-dynamic";

export async function GET() {
  const body = process.env.APPLE_PAY_DOMAIN_ASSOCIATION?.trim();

  if (!body) {
    return new Response("Not configured", { status: 404 });
  }

  return new Response(body, {
    status: 200,
    headers: {
      // Apple expects the raw file, not JSON or HTML.
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=3600",
    },
  });
}
