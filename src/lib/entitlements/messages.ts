/**
 * User-facing copy for entitlement limits — Dev Corrections §9.
 *
 * Client-safe. Kept apart from the enforcement code so the exact Hebrew
 * wording the spec dictates lives in one greppable place, and so the paywall
 * dialog can import it without dragging a server module into the bundle.
 *
 * §7 "Important" is load-bearing here: the user must never see "Contacts",
 * "Tasks", "Projects", "Documents" or "Broadcasts". Every metric therefore has
 * a Hebrew label, and nothing else may name a metric in the UI.
 */

import { BILLING_PLANS } from "@/lib/db/settings-types";
import type { QuotaMetric } from "@/lib/entitlements/plans";

/** §7 — the terminology the user sees. Also the terminology in the limit
 *  message, so a card and the wall it produces read the same. */
export const METRIC_LABELS: Record<QuotaMetric, string> = {
  contacts: "אנשי קשר",
  tasks: "משימות",
  projects: "פרויקטים",
  documents_monthly: "מסמכים לחתימה",
  broadcasts_monthly: "תפוצות",
  ai_monthly: "שימוש בעוזר AI",
};

/** Singular forms, for messages that name one blocked item. */
export const METRIC_SINGULAR: Record<QuotaMetric, string> = {
  contacts: "איש קשר",
  tasks: "משימה",
  projects: "פרויקט",
  documents_monthly: "מסמך לחתימה",
  broadcasts_monthly: "תפוצה",
  ai_monthly: "פנייה לעוזר",
};

/** §9 — the standard limit dialog. */
export const LIMIT_TITLE = "הגעת למגבלת החבילה שלך";
export const LIMIT_DESCRIPTION =
  "כדי להמשיך ולהוסיף נתונים, ניתן לשדרג את המסלול שלך.";
export const LIMIT_CTA = "שדרוג מסלול";

/** Hebrew plan name for a persisted plan id. Falls back to the id so a
 *  message about an unrecognised plan is still a message, not a crash. */
export function planName(planId: string | null | undefined): string {
  if (!planId) return "";
  return BILLING_PLANS.find((p) => p.id === planId)?.name ?? planId;
}

/**
 * The optional specific line from §9: "הגעת למגבלה של 1,000 אנשי קשר בחבילת
 * בסיסי." Returned separately from LIMIT_DESCRIPTION rather than replacing it,
 * because the spec shows the generic description AND allows the specific line
 * — the first says what to do, the second says why.
 */
export function limitDetail(
  metric: QuotaMetric,
  limit: number,
  planId: string | null | undefined,
): string {
  const name = planName(planId);
  const amount = limit.toLocaleString("he-IL");
  const noun = METRIC_LABELS[metric];
  return name
    ? `הגעת למגבלה של ${amount} ${noun} בחבילת ${name}.`
    : `הגעת למגבלה של ${amount} ${noun}.`;
}

/**
 * §8.3 / §8.5 — a feature the plan does not include at all, which is a
 * different message from running out of an allowance you do have.
 */
export function featureLockedDetail(
  metric: QuotaMetric,
  planId: string | null | undefined,
): string {
  const name = planName(planId);
  const noun = METRIC_LABELS[metric];
  return name
    ? `${noun} אינם כלולים בחבילת ${name}.`
    : `${noun} אינם כלולים בחבילה הנוכחית.`;
}

/**
 * §6 — the wall a "ללא הגבלה*" customer hits. Deliberately NOT the §9 upgrade
 * message: they are already on the top plan, so telling them to upgrade is
 * both useless and insulting. This routes to a conversation instead.
 */
export function fairUseDetail(metric: QuotaMetric): string {
  return (
    `${METRIC_LABELS[metric]} — חרגת ממדיניות השימוש ההוגן של החבילה. ` +
    "נשמח להתאים עבורך מכסה גבוהה יותר, פנו אלינו."
  );
}

/**
 * One flat string for server actions, whose return channel is a single
 * `error` field. The dialog gets the structured version; an action that is hit
 * directly (a crafted request, the public API) gets this.
 */
export function limitErrorMessage(detail: string): string {
  return `${LIMIT_TITLE} ${detail} ${LIMIT_DESCRIPTION}`;
}
