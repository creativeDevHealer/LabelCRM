/**
 * §41 Important Event Tracking / §42 Event Data Structure.
 *
 * §43 asked which of the requested data points already exist. The audit:
 *
 *   ALREADY IN THE DATABASE (no events needed — these are read off the tables
 *   the console queries directly):
 *     · workspace counts / registrations   → `teams.created_at`
 *     · paying / trial / cancelled / MRR   → `billing_subscriptions`
 *     · users, users-per-workspace         → `team_memberships`
 *     · contact counts, WhatsApp connected → `contacts`, `user_integrations`
 *     · admin login history                → this feature's own tables
 *
 *   NOT PREVIOUSLY STORED (this module exists for these):
 *     · "meaningful activity" per user / workspace — the CRM tables carry
 *       `created_at` but not `updated_at` on every child, and an *update* left
 *       no trace at all, so §39's definition was uncomputable.
 *     · feature usage counts (§18) and AI usage (§19).
 *     · the landing → signup → activation funnel (§12, §13).
 *
 * §42's shape maps onto `analytics_events` one-to-one. `meaningful` is stamped
 * from the §39 list at write time so activity queries stay one indexed scan
 * instead of a growing NOT IN list.
 *
 * All writes are best-effort and never throw: a analytics hiccup must not fail
 * the customer's actual action. Server-only.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";

/** §41 — the event vocabulary. Extend here, not at call sites. */
export const ANALYTICS_EVENTS = [
  // Acquisition funnel (§12/§13)
  "landing_page_viewed",
  "signup_started",
  "user_signed_up",
  // The signup code was accepted (or Google created the account, which
  // verifies the address itself). Between "user_signed_up" (code sent) and
  // the first onboarding page — where the console could not see people drop.
  "email_verified",
  // One per onboarding page a person opened; `metadata.step` names it.
  // Feeds the console's drop-off-by-page view.
  "onboarding_step_viewed",
  "onboarding_completed",
  "trial_started",
  "user_logged_in",
  // Product usage (§39)
  "excel_imported",
  "contact_created",
  "contact_updated",
  "contact_deleted",
  "pipeline_item_created",
  "pipeline_item_updated",
  "task_created",
  "task_updated",
  "calendar_event_created",
  "document_created",
  "document_sent",
  "digital_signature_sent",
  "whatsapp_connected",
  "whatsapp_message_sent",
  "campaign_sent",
  "ai_used",
  "team_member_invited",
  // Billing lifecycle
  "subscription_started",
  "subscription_cancelled",
  // Dev Corrections §15 — a cancellation attempt that ended in the customer
  // staying. Distinct from "never cancelled": the retention funnel is only
  // measurable if the saves are counted, not just the losses.
  "subscription_retained",
  "trial_ended",
] as const;

export type AnalyticsEventType = (typeof ANALYTICS_EVENTS)[number];

/**
 * §39 — "Meaningful activity should not mean only 'Login'. A user is considered
 * Active when performing a real product action."
 *
 * Everything not on this list (page views, signups, logins, lifecycle
 * webhooks) is recorded but does not mark the workspace active.
 */
const MEANINGFUL: ReadonlySet<string> = new Set<AnalyticsEventType>([
  "excel_imported",
  "contact_created",
  "contact_updated",
  "contact_deleted",
  "pipeline_item_created",
  "pipeline_item_updated",
  "task_created",
  "task_updated",
  "calendar_event_created",
  "document_created",
  "document_sent",
  "digital_signature_sent",
  "whatsapp_message_sent",
  "campaign_sent",
  "ai_used",
  "team_member_invited",
]);

/**
 * §18 — the feature each event rolls up to.
 *
 * Keeping the mapping here (rather than deriving it from the event name) means
 * the feature-usage table stays stable when event names change, and lets
 * several events count toward one feature.
 */
export const EVENT_FEATURE: Record<string, string> = {
  excel_imported: "excel_import",
  contact_created: "contacts",
  contact_updated: "contacts",
  contact_deleted: "contacts",
  pipeline_item_created: "pipelines",
  pipeline_item_updated: "pipelines",
  task_created: "tasks",
  task_updated: "tasks",
  calendar_event_created: "calendar",
  document_created: "documents",
  document_sent: "documents",
  digital_signature_sent: "digital_signature",
  whatsapp_connected: "whatsapp",
  whatsapp_message_sent: "whatsapp",
  campaign_sent: "campaigns",
  ai_used: "ai",
  team_member_invited: "team_users",
};

/** §18 — every feature the console reports on, with its Hebrew label.
 *
 *  Per §18's "add all other major Label features that exist today": this list
 *  was reconciled against the live sidebar and dashboard routes, which is where
 *  contact groups, lead webhooks, broadcasts and custom dashboards came from —
 *  they aren't in the spec's starter list but ship in the product. */
export const FEATURE_CATALOG: { key: string; label: string }[] = [
  { key: "contacts", label: "אנשי קשר" },
  { key: "pipelines", label: "פייפליינים" },
  { key: "tasks", label: "משימות" },
  { key: "calendar", label: "יומן" },
  { key: "documents", label: "מסמכים" },
  { key: "digital_signature", label: "חתימה דיגיטלית" },
  { key: "whatsapp", label: "WhatsApp" },
  { key: "campaigns", label: "דיוור" },
  { key: "ai", label: "Label AI" },
  { key: "dashboards", label: "דשבורדים" },
  { key: "excel_import", label: "ייבוא Excel" },
  { key: "team_users", label: "משתמשי צוות" },
  { key: "contact_groups", label: "קבוצות אנשי קשר" },
  { key: "lead_webhooks", label: "לידים נכנסים" },
  { key: "integrations", label: "אינטגרציות" },
];

export function featureLabel(key: string): string {
  return FEATURE_CATALOG.find((f) => f.key === key)?.label ?? key;
}

export type TrackEventInput = {
  type: AnalyticsEventType;
  userId?: string | null;
  teamId?: string | null;
  objectType?: string;
  objectId?: string;
  source?: string;
  plan?: string;
  metadata?: Record<string, unknown>;
  /** Overrides the §18 feature mapping for events that span features. */
  feature?: string;
};

/**
 * Record one product/marketing event.
 *
 * Deliberately fire-and-forget from the caller's perspective: await it if you
 * want ordering, but a rejected promise is impossible — every failure path is
 * swallowed and logged. The service-role client is used because events are
 * written from webhooks and cron jobs that hold no user session, and because
 * `analytics_events` is RLS-locked with no policies.
 */
export async function trackEvent(input: TrackEventInput): Promise<void> {
  try {
    const db = tryCreateAdminClient();
    if (!db) return;
    await db.from("analytics_events").insert({
      event_type: input.type,
      user_id: input.userId ?? null,
      team_id: input.teamId ?? null,
      feature: input.feature ?? EVENT_FEATURE[input.type] ?? "",
      object_type: input.objectType ?? "",
      object_id: input.objectId ?? "",
      source: input.source ?? "",
      plan: input.plan ?? "",
      meaningful: MEANINGFUL.has(input.type),
      metadata: input.metadata ?? {},
    });
  } catch (err) {
    console.error(
      "trackEvent failed",
      input.type,
      err instanceof Error ? err.message : err,
    );
  }
}

/**
 * Convenience for DAL helpers that already know the acting user and team.
 * Swallows the promise so call sites can stay synchronous-looking without
 * an unhandled rejection warning.
 */
export function trackEventFireAndForget(input: TrackEventInput): void {
  void trackEvent(input);
}
