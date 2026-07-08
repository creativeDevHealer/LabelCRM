/**
 * Lightweight error reporting.
 *
 * Webhook/cron failures previously only hit `console.error`, so a silently
 * failing charge cron paged nobody. This forwards errors to Sentry when a
 * `SENTRY_DSN` is configured — using Sentry's HTTP "store" ingestion endpoint
 * directly, so there's NO SDK dependency and nothing to break the build when
 * the DSN is unset. Always also logs to the console (captured by Vercel).
 *
 * Server-only, best-effort: reporting never throws into the caller.
 */

type ReportContext = {
  where: string;
  extra?: Record<string, unknown>;
  tags?: Record<string, string>;
};

type ParsedDsn = {
  ingestUrl: string;
  publicKey: string;
};

let cachedDsn: ParsedDsn | null | undefined;

function parseDsn(): ParsedDsn | null {
  if (cachedDsn !== undefined) return cachedDsn;
  const dsn = process.env.SENTRY_DSN?.trim();
  if (!dsn) {
    cachedDsn = null;
    return null;
  }
  try {
    const url = new URL(dsn);
    const publicKey = url.username;
    const projectId = url.pathname.replace(/^\//, "");
    if (!publicKey || !projectId) {
      cachedDsn = null;
      return null;
    }
    const ingestUrl = `${url.protocol}//${url.host}/api/${projectId}/store/`;
    cachedDsn = { ingestUrl, publicKey };
  } catch {
    cachedDsn = null;
  }
  return cachedDsn;
}

function uuid(): string {
  // 32-hex event id (Sentry's expected format, no dashes).
  return Array.from({ length: 32 }, () =>
    Math.floor(Math.random() * 16).toString(16),
  ).join("");
}

export async function reportError(
  error: unknown,
  ctx: ReportContext,
): Promise<void> {
  const err = error instanceof Error ? error : new Error(String(error));

  // Always log — structured so log-based alerts can match on `where`.
  console.error(`[${ctx.where}]`, err.message, {
    stack: err.stack,
    ...ctx.extra,
  });

  if (process.env.SENTRY_DSN?.trim()) {
    try {
      const Sentry = await import("@sentry/nextjs");
      Sentry.captureException(err, {
        tags: { where: ctx.where, ...ctx.tags },
        extra: ctx.extra ?? {},
      });
    } catch {
      /* SDK unavailable — fall through to HTTP reporter. */
    }
  }

  const dsn = parseDsn();
  if (!dsn) return;

  try {
    const body = {
      event_id: uuid(),
      timestamp: new Date().toISOString(),
      platform: "node",
      level: "error",
      logger: ctx.where,
      server_name: "labelcrm",
      environment: process.env.VERCEL_ENV || process.env.NODE_ENV || "production",
      tags: { where: ctx.where, ...ctx.tags },
      extra: ctx.extra ?? {},
      exception: {
        values: [
          {
            type: err.name || "Error",
            value: err.message,
            stacktrace: err.stack ? { frames: [] } : undefined,
          },
        ],
      },
    };

    await fetch(dsn.ingestUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${dsn.publicKey}, sentry_client=labelcrm/1.0`,
      },
      body: JSON.stringify(body),
    });
  } catch {
    // Never let reporting failures cascade into the request/cron.
  }
}
