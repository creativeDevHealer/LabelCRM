/** Client-safe types for the System Settings module. */

/* ===========================================================================
 * General settings
 * ========================================================================= */

export type SystemSettings = {
  logoUrl: string;
  companyName: string;
  businessId: string;
  phone: string;
  email: string;
  city: string;
  address: string;
  postalCode: string;
  updatedAt: string | null;
};

export const EMPTY_SYSTEM_SETTINGS: SystemSettings = {
  logoUrl: "",
  companyName: "",
  businessId: "",
  phone: "",
  email: "",
  city: "",
  address: "",
  postalCode: "",
  updatedAt: null,
};

export type SystemSettingsInput = Partial<Omit<SystemSettings, "updatedAt">>;

/* ===========================================================================
 * Notification preferences
 * ========================================================================= */

export type NotificationPreferences = {
  emailTasksEnabled: boolean;
  emailAssigned: boolean;
  emailDueReminder: boolean;
  emailDailySummary: boolean;

  inappEnabled: boolean;
  inappAssigned: boolean;
  inappDueReminder: boolean;
  inappDailySummary: boolean;
};

export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  emailTasksEnabled: true,
  emailAssigned: true,
  emailDueReminder: true,
  emailDailySummary: false,

  inappEnabled: true,
  inappAssigned: true,
  inappDueReminder: true,
  inappDailySummary: false,
};

export type NotificationPreferencesInput = Partial<NotificationPreferences>;

/* ===========================================================================
 * API keys
 * ========================================================================= */

export type ApiKey = {
  id: string;
  name: string;
  /** Display-only preview ("69e6cf88…******"). Never the secret itself. */
  preview: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

/** Returned from `createApiKey` — includes the FULL plaintext exactly
 *  once. UI shows it, then we forget it. */
export type ApiKeyWithSecret = ApiKey & {
  secret: string;
};

/* ===========================================================================
 * Activity log
 * ========================================================================= */

export type ActivityLogStatus = "success" | "failure" | "unknown";

export type ActivityLogEntry = {
  id: string;
  actorEmail: string;
  actorName: string;
  ipAddress: string;
  device: string;
  browser: string;
  status: ActivityLogStatus;
  createdAt: string;
};

export const ACTIVITY_STATUS_LABEL: Record<ActivityLogStatus, string> = {
  success: "הצלחה",
  failure: "כישלון",
  unknown: "לא ידוע",
};


/* ===========================================================================
 * Billing — plan catalogue (Dev Corrections §2–§6, §11)
 *
 * Names, prices and the feature bullets shown on the three pricing cards.
 * The ENFORCED side of a plan (quotas, feature switches, fair-use ceilings)
 * lives in `lib/entitlements/plans.ts`; the ids here are the join between the
 * two, so a card and its enforcement always describe the same tier.
 *
 * §2.1 — the displayed names are בסיסי / צמיחה / מתקדם. "Basic / Growth /
 * Advanced" are development context only and must never reach the front-end,
 * which is why they survive as ids and nowhere else.
 * ========================================================================= */

export type BillingPlanId = "basic" | "growth" | "advanced";

export type BillingPlan = {
  id: BillingPlanId;
  name: string;
  priceMonthly: number;
  priceYearly: number;
  highlight?: boolean;
  description: string;
  features: { label: string; included: boolean }[];
};

/**
 * §6 — every "ללא הגבלה" bullet carries an asterisk, and the pricing area
 * footnotes it. Kept next to the plans so a new unlimited bullet can't be
 * added without the footnote that legally qualifies it.
 */
export const UNLIMITED_LABEL = "ללא הגבלה*";

export const FAIR_USE_FOOTNOTE =
  "*השימוש כפוף למדיניות שימוש הוגן ולמגבלות שימוש חריגות, לרבות שימושי AI וטוקנים.";

/** §11 — grey secondary line under each card's price. */
export const SEAT_PRICING_NOTE = "+ ₪29 לחודש לכל משתמש פעיל נוסף";

/**
 * BUG-005 — a shekel amount as shown in a price breakdown: whole numbers bare
 * (`29`), anything else to the agora (`208.80`).
 *
 * The breakdown used to print the per-seat price with `toFixed(0)`, so a
 * yearly seat (₪208.80) read "2 × 209 ₪" next to a line total of ₪417.60 —
 * a sum the customer could not reproduce. Every figure in a breakdown goes
 * through this so the multiplication on screen always checks out.
 */
export function formatBreakdownAmount(amount: number): string {
  const cents = Math.round(amount * 100);
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

/**
 * The seat-price line for a subscriber's own cadence. `SEAT_PRICING_NOTE` is
 * the monthly list price; quoting "₪29 לחודש" to a yearly subscriber, whose
 * seat is billed ₪208.80 a year (the same 40% annual discount as the plan),
 * would misstate their price.
 */
export function seatPricingNote(
  cadence: "monthly" | "yearly",
  seatPrice: number,
): string {
  if (cadence === "monthly") return SEAT_PRICING_NOTE;
  return `+ ₪${formatBreakdownAmount(seatPrice)} לשנה לכל משתמש פעיל נוסף`;
}

/**
 * The eight capabilities every paid plan includes (§3 / §4 shared block).
 * Extracted so בסיסי and צמיחה cannot drift apart on the shared rows.
 */
const CORE_FEATURES: { label: string; included: boolean }[] = [
  { label: "עוזר אישי מבוסס AI", included: true },
  { label: "דשבורד נתונים", included: true },
  { label: "אנשי קשר ולידים", included: true },
  { label: "ניהול משימות", included: true },
  { label: "מסמכים וחתימה דיגיטלית", included: true },
  { label: "יומן פגישות", included: true },
  { label: "אינטגרציות", included: true },
  { label: "ניהול משתמשים וצוות", included: true },
];

export const BILLING_PLANS: BillingPlan[] = [
  {
    // §3 — חבילת בסיסי. Replaces the old ₪0 "התחלה" tier: there is no free
    // plan any more, so the entry point into Label is a paid subscription.
    id: "basic",
    name: "בסיסי",
    priceMonthly: 79,
    priceYearly: 79 * 12 * 0.6,
    description: "כל מה שצריך כדי לנהל את הלקוחות והמשימות במקום אחד.",
    features: [
      ...CORE_FEATURES,
      // QA 29-09 §14 — the cap is stated on the card, not only enforced.
      { label: "2 תפוצות בחודש (אימייל + וואטסאפ)", included: true },
      { label: "צ'אט וואטסאפ בתוך המערכת", included: true },
      { label: "פרויקטים", included: false },
    ],
  },
  {
    // §4 — חבילת צמיחה.
    id: "growth",
    name: "צמיחה",
    priceMonthly: 129,
    priceYearly: 129 * 12 * 0.6,
    highlight: true,
    description: "מיועד לעסקים שרוצים לגדול מהר וחכם יותר.",
    features: [
      ...CORE_FEATURES,
      { label: "ניהול פרויקטים", included: true },
      { label: "תפוצות באימייל ובוואטסאפ", included: true },
      { label: "צ'אט וואטסאפ בתוך המערכת", included: true },
      { label: "מגבלות שימוש מורחבות", included: true },
    ],
  },
  {
    // §5 — חבילת מתקדם. "This plan includes all features available in צמיחה,
    // with the primary usage limits displayed as ללא הגבלה*", so the card
    // leads with the limits rather than repeating the same feature list.
    id: "advanced",
    name: "מתקדם",
    priceMonthly: 199,
    priceYearly: 199 * 12 * 0.6,
    description: "כל היכולות של צמיחה, ללא תקרות שימוש.",
    features: [
      { label: `אנשי קשר – ${UNLIMITED_LABEL}`, included: true },
      { label: `משימות – ${UNLIMITED_LABEL}`, included: true },
      { label: `פרויקטים – ${UNLIMITED_LABEL}`, included: true },
      { label: `מסמכים – ${UNLIMITED_LABEL}`, included: true },
      { label: `תפוצות – ${UNLIMITED_LABEL}`, included: true },
      { label: `שימוש בעוזר AI – ${UNLIMITED_LABEL}`, included: true },
      { label: "צ'אט וואטסאפ בתוך המערכת", included: true },
    ],
  },
];

/** Tabs in the right-rail. Order matches the design. Notifications are
 *  configured per-user on /dashboard/profile, not in system settings,
 *  so the tab doesn't appear here. */
export const SETTINGS_TABS = [
  { id: "general", label: "כללי" },
  { id: "security", label: "אבטחה והרשאות" },
  { id: "billing", label: "חיוב ומנוי" },
  { id: "recycle-bin", label: "סל מחזור" },
] as const;

export type SettingsTabId = (typeof SETTINGS_TABS)[number]["id"];
