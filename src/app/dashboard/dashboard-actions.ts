"use server";

import {
  getDashboardSnapshot,
  type DashboardRange,
  type DashboardSnapshot,
} from "@/lib/db/dashboard";
import {
  getDashboardLayout,
  saveDashboardLayout,
  type DashboardLayout,
} from "@/lib/db/dashboard-layout";

/**
 * Spec 15 — refetch the dashboard snapshot when the user picks a new
 * date range from the picker. Server-side so the heavy aggregation
 * runs on the server and the client only ships the lightweight
 * snapshot back over the wire.
 */
export async function refreshDashboardAction(
  range: DashboardRange,
): Promise<DashboardSnapshot> {
  return getDashboardSnapshot(range);
}

/** Spec 15 follow-up — read the current user's saved layout
 *  (widget order + hidden set). Returns null when nothing is saved
 *  yet so the client falls back to defaults. */
export async function getDashboardLayoutAction(): Promise<DashboardLayout | null> {
  try {
    return await getDashboardLayout();
  } catch {
    return null;
  }
}

/** Spec 15 follow-up — persist the current user's layout. Debounced
 *  on the client so we don't write on every drag pixel. */
export async function saveDashboardLayoutAction(
  layout: DashboardLayout,
): Promise<{ error?: string }> {
  return saveDashboardLayout(layout);
}
