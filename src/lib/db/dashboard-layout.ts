import { createClient } from "@/lib/supabase/server";
import { crmReadAllowed } from "@/lib/billing/dal-gate";

/**
 * Spec 15 follow-up — per-user dashboard layout.
 *
 * Shape stored in `dashboard_layouts.layout` (JSONB):
 *
 *   { order: WidgetKey[]; hidden: WidgetKey[] }
 *
 * The DAL doesn't know the WidgetKey type at runtime (it'd create a
 * cycle with the UI module), so we type it as plain strings here and
 * the UI does its own filter-by-known-key on read. Unknown keys are
 * silently dropped — a layout saved before a widget was removed
 * still loads cleanly.
 */

export type DashboardLayout = {
  order: string[];
  hidden: string[];
};

const EMPTY_LAYOUT: DashboardLayout = { order: [], hidden: [] };

type Row = {
  user_id: string;
  layout: unknown;
  updated_at: string;
};

function rowToLayout(r: Row): DashboardLayout {
  const raw = r.layout as { order?: unknown; hidden?: unknown } | null;
  if (!raw || typeof raw !== "object") return EMPTY_LAYOUT;
  const order = Array.isArray(raw.order)
    ? raw.order.filter((k): k is string => typeof k === "string")
    : [];
  const hidden = Array.isArray(raw.hidden)
    ? raw.hidden.filter((k): k is string => typeof k === "string")
    : [];
  return { order, hidden };
}

async function currentUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

/** Read the current user's saved layout. Returns null when no row
 *  exists yet — caller falls back to defaults / localStorage. */
export async function getDashboardLayout(): Promise<DashboardLayout | null> {
  if (!(await crmReadAllowed())) return null;
  const userId = await currentUserId();
  if (!userId) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("dashboard_layouts")
    .select("user_id, layout, updated_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !data) return null;
  return rowToLayout(data as Row);
}

/** Upsert the current user's layout. The client debounces calls so
 *  rapid drag events don't fire dozens of writes. */
export async function saveDashboardLayout(
  layout: DashboardLayout,
): Promise<{ error?: string }> {
  const userId = await currentUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  // Sanitise the payload — strings only, no duplicates, no junk.
  const order = Array.from(
    new Set(
      (layout.order ?? []).filter(
        (k): k is string => typeof k === "string" && k.length < 64,
      ),
    ),
  );
  const hidden = Array.from(
    new Set(
      (layout.hidden ?? []).filter(
        (k): k is string => typeof k === "string" && k.length < 64,
      ),
    ),
  );
  const { error } = await supabase
    .from("dashboard_layouts")
    .upsert(
      {
        user_id: userId,
        layout: { order, hidden },
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
  if (error) return { error: error.message };
  return {};
}
