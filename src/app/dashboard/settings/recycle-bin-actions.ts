"use server";

import { revalidatePath } from "next/cache";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";
import {
  listRecycleBin,
  purgeFromRecycleBin,
  restoreFromRecycleBin,
} from "@/lib/recycle-bin/server";
import { resyncRestoredCalendarEvents } from "@/lib/recycle-bin/calendar-google";
import { clearRemovedGoogleCalendars } from "@/lib/google-calendar/removed-calendars";
import type {
  RecycleBinEntityType,
  RecycleBinItem,
  RecycleBinRestoreResult,
} from "@/lib/recycle-bin/types";

const ENTITY_PATH: Record<RecycleBinEntityType, string> = {
  contact: "/dashboard/contacts",
  pipeline_item: "/dashboard/pipeline",
  task: "/dashboard/tasks",
  document: "/dashboard/documents",
  calendar_event: "/dashboard/calendar",
  pipeline: "/dashboard/pipeline",
  calendar: "/dashboard/calendar",
};

function validIds(ids: unknown): string[] | null {
  if (!Array.isArray(ids)) return null;
  const out = ids.filter((v): v is string => typeof v === "string" && v.length > 0);
  return out.length > 0 && out.length <= 1000 ? out : null;
}

/** The current team's bin — only the entity types the caller may delete. */
export async function listRecycleBinAction(): Promise<{
  data?: RecycleBinItem[];
  error?: string;
}> {
  const gate = await billingReadGateError();
  if (gate) return { error: gate };
  try {
    return { data: await listRecycleBin() };
  } catch (e) {
    console.error("listRecycleBinAction failed", e);
    return { error: "טעינת סל המחזור נכשלה" };
  }
}

/**
 * Restore bin items — from the Settings tab, or the "ביטול" button of the
 * toast that follows a delete. Restoring is not creating, so no plan-quota
 * gate; and undoing a delete shouldn't cost a grace action either.
 */
export async function restoreRecycleBinAction(
  binIds: string[],
): Promise<RecycleBinRestoreResult> {
  const empty = { restoredIds: [], restoredEntityIds: [], warnings: [] };
  const ids = validIds(binIds);
  if (!ids) return { ...empty, error: "בקשה לא תקינה" };
  const gate = await billingGateError({ meter: false });
  if (gate) return { ...empty, error: gate };

  try {
    const res = await restoreFromRecycleBin(ids);
    if (res.error) return { ...empty, error: res.error };

    const warnings = [...res.warnings];
    // BUG-014 — a restored Google calendar is synced again (from its saved
    // sync token; the import dedupes on the Google event id).
    for (const r of res.restored) {
      const ext = r.originalRow.external_calendar_id;
      if (r.entityType === "calendar" && typeof ext === "string" && ext) {
        await clearRemovedGoogleCalendars({
          teamId: String(r.originalRow.team_id ?? "") || null,
          externalCalendarIds: [ext],
        });
      }
    }
    try {
      warnings.push(...(await resyncRestoredCalendarEvents(res.restored)));
    } catch (e) {
      console.warn("[recycle-bin] Google resync failed", e);
    }

    const touched = new Set(res.restored.map((r) => r.entityType));
    for (const t of touched) revalidatePath(ENTITY_PATH[t]);
    revalidatePath("/dashboard/settings");

    const failures = res.failed.map((f) => `${f.title}: ${f.error}`);
    let error: string | undefined;
    if (res.restored.length === 0) {
      error =
        failures[0] ??
        (res.denied.length > 0
          ? "הפריט לא נמצא בסל המחזור, או שאין לך הרשאה לשחזר אותו"
          : warnings[0]
            ? undefined
            : "השחזור נכשל");
    } else if (failures.length > 0) {
      warnings.push(...failures);
    }
    return {
      error,
      restoredIds: res.restored.map((r) => r.binId),
      restoredEntityIds: res.restored.map((r) => r.entityId),
      warnings,
    };
  } catch (e) {
    console.error("restoreRecycleBinAction failed", e);
    return { ...empty, error: "השחזור נכשל. נסו שוב." };
  }
}

/** "מחיקה לצמיתות" — irreversible. */
export async function purgeRecycleBinAction(
  binIds: string[],
): Promise<{ error?: string; purgedIds: string[] }> {
  const ids = validIds(binIds);
  if (!ids) return { error: "בקשה לא תקינה", purgedIds: [] };
  const gate = await billingGateError({ meter: false });
  if (gate) return { error: gate, purgedIds: [] };
  try {
    const res = await purgeFromRecycleBin(ids);
    if (res.error) return { error: res.error, purgedIds: [] };
    revalidatePath("/dashboard/settings");
    if (res.purgedIds.length === 0) {
      return {
        error: "המחיקה נכשלה — ייתכן שאין לך הרשאה למחוק פריט זה",
        purgedIds: [],
      };
    }
    return { purgedIds: res.purgedIds };
  } catch (e) {
    console.error("purgeRecycleBinAction failed", e);
    return { error: "המחיקה לצמיתות נכשלה. נסו שוב.", purgedIds: [] };
  }
}
