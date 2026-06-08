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
 * Billing (UI-only — populated from real provider once integrated)
 * ========================================================================= */

export type BillingPlanId = "free" | "growth" | "advanced";

export type BillingPlan = {
  id: BillingPlanId;
  name: string;
  priceMonthly: number;
  priceYearly: number;
  highlight?: boolean;
  description: string;
  features: { label: string; included: boolean }[];
};

export const BILLING_PLANS: BillingPlan[] = [
  {
    id: "free",
    name: "התחלה",
    priceMonthly: 0,
    priceYearly: 0,
    description: "המסלול הבסיסי להתנסות במערכת.",
    features: [
      { label: "איזשהו משהו לבחבילה הזאת", included: true },
      { label: "איזשהו משהו לבחבילה הזאת", included: true },
      { label: "משהו שלא נמצא בחבילה הזאת", included: false },
      { label: "משהו שלא נמצא בחבילה הזאת", included: false },
      { label: "משהו שלא נמצא בחבילה הזאת", included: false },
    ],
  },
  {
    id: "growth",
    name: "צמיחה",
    priceMonthly: 49.9,
    priceYearly: 49.9 * 12 * 0.6,
    highlight: true,
    description: "מיועד לעסקים שרוצים לגדול מהר וחכם יותר.",
    features: [
      { label: "איזשהו משהו לבחבילה הזאת", included: true },
      { label: "איזשהו משהו לבחבילה הזאת", included: true },
      { label: "איזשהו משהו לבחבילה הזאת", included: true },
      { label: "איזשהו משהו לבחבילה הזאת", included: true },
      { label: "איזשהו משהו לבחבילה הזאת", included: true },
      { label: "משהו שלא נמצא בחבילה הזאת", included: false },
    ],
  },
  {
    id: "advanced",
    name: "מתקדם",
    priceMonthly: 89.9,
    priceYearly: 89.9 * 12 * 0.6,
    description: "ולעסקים וחברות גדולות",
    features: [
      { label: "איזשהו משהו לבחבילה הזאת", included: true },
      { label: "איזשהו משהו לבחבילה הזאת", included: true },
      { label: "איזשהו משהו לבחבילה הזאת", included: true },
      { label: "איזשהו משהו לבחבילה הזאת", included: true },
      { label: "איזשהו משהו לבחבילה הזאת", included: true },
    ],
  },
];

export type Subscription = {
  planId: BillingPlanId;
  active: boolean;
  nextBillingDate: string;
  maxUsers: number;
};

export const MOCK_SUBSCRIPTION: Subscription = {
  planId: "growth",
  active: true,
  nextBillingDate: "2026-05-01",
  maxUsers: 10,
};

export type PaymentMethod = {
  brand: "mastercard" | "visa";
  last4: string;
  expMonth: number;
  expYear: number;
};

export const MOCK_PAYMENT_METHOD: PaymentMethod = {
  brand: "mastercard",
  last4: "4592",
  expMonth: 12,
  expYear: 28,
};

export type Invoice = {
  id: string;
  number: string;
  amount: number;
  date: string;
  status: "paid" | "pending" | "failed";
};

export const MOCK_INVOICES: Invoice[] = [
  { id: "1", number: "2026-041", amount: 49.9, date: "2026-04-01", status: "paid" },
  { id: "2", number: "2026-038", amount: 49.9, date: "2026-03-01", status: "paid" },
  { id: "3", number: "2026-022", amount: 49.9, date: "2026-02-01", status: "paid" },
];

/** Tabs in the right-rail. Order matches the design. Notifications are
 *  configured per-user on /dashboard/profile, not in system settings,
 *  so the tab doesn't appear here. */
export const SETTINGS_TABS = [
  { id: "general", label: "כללי" },
  { id: "security", label: "אבטחה והרשאות" },
  { id: "billing", label: "חיוב ומנוי" },
] as const;

export type SettingsTabId = (typeof SETTINGS_TABS)[number]["id"];
