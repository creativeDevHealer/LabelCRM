import { NextResponse } from "next/server";
import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { purgeExpiredBinRows, type Db } from "@/lib/recycle-bin/engine";
import { reportError } from "@/lib/observability/report";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

/**
 * Recycle Bin — daily permanent purge (scheduled in vercel.json).
 *
 * Deletes every bin entry whose 30 days are up (`purge_after <= now()`) and
 * the storage objects only that entry still owned (document PDFs, contact
 * files, project attachments — kept until now so a restore had them).
 *
 *   curl -H "Authorization: Bearer $CRON_SECRET" <site>/api/cron/recycle-bin-purge
 */
async function handle(req: Request) {
  if (!authorized(req)) {
    return new Response("unauthorized", { status: 401 });
  }
  const admin = tryCreateAdminClient();
  if (!admin) {
    return NextResponse.json(
      { ok: false, error: "SUPABASE_SERVICE_ROLE_KEY not configured" },
      { status: 500 },
    );
  }
  try {
    const res = await purgeExpiredBinRows(admin as unknown as Db);
    if (res.errors.length > 0) {
      await reportError(new Error(res.errors.slice(0, 5).join(" | ")), {
        where: "cron-recycle-bin-purge",
      });
    }
    return NextResponse.json({
      ok: true,
      purged: res.purgedIds.length,
      storageRemoved: res.storageRemoved,
      errors: res.errors.length,
    });
  } catch (err) {
    await reportError(err, { where: "cron-recycle-bin-purge" });
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}

export async function GET(req: Request) {
  return handle(req);
}
export async function POST(req: Request) {
  return handle(req);
}
