/**
 * Client-safe Super Admin types + Hebrew label maps.
 *
 * No server imports — Client Components render these, and §2 requires the
 * visible UI to be Hebrew while the code and spec stay English.
 */

/** §21 — the subscription state a workspace is filtered/reported by. */
export type CustomerStatus =
  | "trial"
  | "paying"
  | "cancelled"
  | "free"
  | "expired";

/** §31 — how healthy the customer looks as a SaaS customer. */
export type HealthStatus = "healthy" | "attention" | "at_risk";

/** §32 — why a customer is not healthy. Empty string when healthy. */
export type RiskReason =
  | ""
  | "trial_at_risk"
  | "paying_at_risk"
  | "inactive"
  | "never_activated";

export type WorkspaceStatus = "active" | "disabled";

/** §9 — the dashboard's global date filter. */
export type DateRangeKey =
  | "today"
  | "last7"
  | "last30"
  | "this_month"
  | "prev_month"
  | "this_quarter"
  | "this_year"
  | "last12m"
  | "last3y"
  | "custom";

export type DateRange = {
  key: DateRangeKey;
  /** Inclusive ISO date (YYYY-MM-DD). */
  from: string;
  /** Inclusive ISO date (YYYY-MM-DD). */
  to: string;
};

/** §14 — growth chart grouping. */
export type Grouping = "day" | "week" | "month" | "year";

export const STATUS_LABEL: Record<CustomerStatus, string> = {
  trial: "ניסיון",
  paying: "משלם",
  cancelled: "בוטל",
  free: "ללא מנוי",
  expired: "פג תוקף",
};

/** Tooltip for the status column: what each status means, in the client's
 *  terms (did they give a card?). Every Stripe checkout, trial included,
 *  takes a card, so "no subscription" is exactly "never gave one". */
export const STATUS_HELP =
  "ללא מנוי — נרשם אך לא השלים תשלום ולא הזין כרטיס אשראי. " +
  "ניסיון — הזין כרטיס אשראי ונמצא בתקופת ניסיון; עדיין לא חויב. " +
  "משלם — מנוי פעיל שכבר חויב. " +
  "בוטל — ביטל את המנוי (ייתכן שהגישה עדיין פעילה עד סוף התקופה). " +
  "פג תוקף — המנוי או הניסיון הסתיימו ללא תשלום.";

export const HEALTH_LABEL: Record<HealthStatus, string> = {
  healthy: "בריא",
  attention: "דורש תשומת לב",
  at_risk: "בסיכון",
};

export const RISK_REASON_LABEL: Record<RiskReason, string> = {
  "": "—",
  trial_at_risk: "ניסיון ללא פעילות",
  paying_at_risk: "לקוח משלם ללא פעילות",
  inactive: "לא פעיל 30 יום",
  never_activated: "מעולם לא הופעל",
};

export const WORKSPACE_STATUS_LABEL: Record<WorkspaceStatus, string> = {
  active: "פעיל",
  disabled: "מושבת",
};

export const RANGE_LABEL: Record<DateRangeKey, string> = {
  today: "היום",
  last7: "7 ימים אחרונים",
  last30: "30 ימים אחרונים",
  this_month: "החודש",
  prev_month: "חודש קודם",
  this_quarter: "רבעון נוכחי",
  this_year: "השנה",
  last12m: "12 החודשים האחרונים",
  last3y: "3 השנים האחרונות",
  custom: "טווח מותאם אישית",
};

export const GROUPING_LABEL: Record<Grouping, string> = {
  day: "יומי",
  week: "שבועי",
  month: "חודשי",
  year: "שנתי",
};

/** §29 — announcement audiences. */
export type AnnouncementAudience =
  | "everyone"
  | "trial"
  | "paying"
  | "cancelled"
  | "by_plan"
  | "specific";

export const AUDIENCE_LABEL: Record<AnnouncementAudience, string> = {
  everyone: "כולם",
  trial: "משתמשי ניסיון",
  paying: "לקוחות משלמים",
  cancelled: "לקוחות שביטלו",
  by_plan: "לפי חבילה",
  specific: "חברות ספציפיות",
};

export type AnnouncementStatus = "draft" | "published" | "archived";

export const ANNOUNCEMENT_STATUS_LABEL: Record<AnnouncementStatus, string> = {
  draft: "טיוטה",
  published: "פורסם",
  archived: "בארכיון",
};

export type Announcement = {
  id: string;
  internalName: string;
  message: string;
  ctaText: string;
  ctaUrl: string;
  startsAt: string | null;
  endsAt: string | null;
  allowDismiss: boolean;
  audience: AnnouncementAudience;
  audiencePlans: string[];
  audienceTeamIds: string[];
  status: AnnouncementStatus;
  viewCount: number;
  dismissCount: number;
  createdAt: string;
};

/** §10 — a dashboard KPI card. */
export type AdminKpi = {
  key: string;
  /** Hebrew card title. */
  label: string;
  /** Pre-formatted display value (numbers already localised / suffixed). */
  value: string;
  /** §11 — Hebrew explanation of meaning + calculation. */
  tooltip: string;
};

/** §14 — one point on the growth chart. */
export type GrowthPoint = {
  /** Bucket start, ISO date. */
  date: string;
  /** Bucket label already formatted for the axis. */
  label: string;
  newWorkspaces: number;
  payingWorkspaces: number;
  cancelledWorkspaces: number;
};

/** §13 — one stage of the acquisition funnel. */
export type FunnelStage = {
  key: string;
  label: string;
  count: number;
  /** Conversion from the stage it is measured against (`base`), 0–100.
   *  Null for the first stage. */
  conversionFromPrev: number | null;
  /** What triggers this stage, shown as the stage's tooltip. */
  hint: string;
  /** Set when the stage has no event source yet (§12 "if available"). */
  unavailable?: boolean;
};

/** One row of the journey table (Dev Corrections 13, Task 4): reached /
 *  continued / dropped / drop-off % per page, onboarding pages numbered. */
export type JourneyStep = {
  key: string;
  /** The analytics event counted (e.g. "onboarding_step_viewed"). */
  event: string;
  /** Its `metadata.step` for onboarding pages ("profile"…), else null. */
  step: string | null;
  /** "שלב Onboarding 3" for onboarding pages, else the stage name. */
  label: string;
  /** The page or question name shown next to the number. */
  page: string;
  /** What is counted at this step, for its tooltip. */
  hint: string;
  /** Distinct people who reached this step in the range. */
  reached: number;
  /** Of those, how many reached the next step. Null on the last step. */
  continued: number | null;
  /** reached − continued: left at this step. Null on the last step. */
  dropped: number | null;
  /** dropped ÷ reached, 0–100. Null on the last step or with nobody reached. */
  dropPct: number | null;
};

/** §15 — revenue overview block. */
export type RevenueOverview = {
  mrr: number;
  newMrr: number;
  churnedMrr: number;
  arpu: number;
  newPayingWorkspaces: number;
  cancelledSubscriptions: number;
  currency: string;
  recentCancellations: {
    teamId: string;
    customer: string;
    plan: string;
    amount: number;
    cancelledAt: string | null;
    subscriptionStart: string | null;
  }[];
};

/** §16 — user / workspace usage block. */
export type UsageOverview = {
  totalUsers: number;
  activeUsers: number;
  avgUsersPerWorkspace: number;
  dau: number;
  wau: number;
  mau: number;
  activeWorkspaces: number;
  /**
   * When `analytics_events` first recorded anything, ISO — i.e. the earliest
   * date any activity figure on this page can speak for. Null once the table
   * is empty (fresh environment).
   *
   * Every "active" metric is computed from that table, so a range reaching
   * back before this date reports zero activity for the uncovered part — not
   * because nothing happened, but because nothing was being recorded. The UI
   * says so rather than letting a silent zero read as churn.
   */
  trackingSince: string | null;
};

/** §18 — one row of the feature usage table. */
export type FeatureUsageRow = {
  feature: string;
  label: string;
  workspaces: number;
  users: number;
  usageCount: number;
  /** 0–100. */
  pctOfActiveWorkspaces: number;
};

/** §19 — simplified AI usage. */
export type AiUsageSummary = {
  workspaces: number;
  users: number;
  requests: number;
  avgRequestsPerUser: number;
  topActions: { action: string; count: number }[];
};

/** §20 — one row of the customers table. */
export type CustomerRow = {
  teamId: string;
  companyName: string;
  ownerUserId: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  userCount: number;
  plan: string;
  status: CustomerStatus;
  workspaceStatus: WorkspaceStatus;
  registeredAt: string;
  trialEndsAt: string | null;
  subscriptionStartedAt: string | null;
  cancelledAt: string | null;
  lastActivityAt: string | null;
  contactsCount: number;
  aiUsed: boolean;
  whatsappConnected: boolean;
  health: HealthStatus;
  riskReason: RiskReason;
  amount: number | null;
  currency: string;
  /** Excluded from every console metric (test or internal workspace). */
  isTest: boolean;
  /** The admin's decision: true = test, false = real, null = automatic. */
  testOverride: boolean | null;
};

/** §34 — one audit log row. */
export type AuditEntry = {
  id: string;
  createdAt: string;
  adminEmail: string;
  teamId: string | null;
  teamName: string;
  targetUserEmail: string;
  action: string;
  objectType: string;
  objectId: string;
  beforeValue: unknown;
  afterValue: unknown;
  metadata: Record<string, unknown>;
  ipAddress: string;
};

/** §5 — one admin login-history row. */
export type LoginAttempt = {
  id: string;
  createdAt: string;
  email: string;
  success: boolean;
  stage: string;
  reason: string;
  method: string;
  ipAddress: string;
  device: string;
  browser: string;
  sessionId: string | null;
};

/**
 * §6 — the action vocabulary written to the audit log.
 *
 * A closed union rather than free-form strings: the audit page renders the
 * Hebrew label from this map, and a typo would otherwise ship a blank cell.
 */
export const AUDIT_ACTION_LABEL: Record<string, string> = {
  super_admin_login: "כניסת סופר אדמין",
  super_admin_logout: "יציאת סופר אדמין",
  view_workspace: "צפייה במערכת לקוח",
  exit_workspace: "יציאה ממערכת לקוח",
  login_as_admin: "כניסה כאדמין",
  edit_customer: "עריכת פרטי לקוח",
  change_subscription: "שינוי מנוי",
  change_plan: "שינוי חבילה",
  extend_trial: "הארכת ניסיון",
  cancel_subscription: "ביטול מנוי",
  change_owner: "החלפת בעל חשבון",
  disable_workspace: "השבתת חברה",
  enable_workspace: "הפעלת חברה",
  set_test_workspace: "סימון חשבון בדיקה",
  create_announcement: "יצירת הודעה",
  edit_announcement: "עריכת הודעה",
  delete_announcement: "מחיקת הודעה",
  publish_announcement: "פרסום הודעה",
};

export function auditActionLabel(action: string): string {
  return AUDIT_ACTION_LABEL[action] ?? action;
}
