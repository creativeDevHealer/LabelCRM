/**
 * Cancellation survey and retention offer — Dev Corrections §13–§16.
 *
 * The rule §13 sets is that clicking "cancel" must not cancel. It opens a
 * flow: survey → (maybe) retention offer → cancellation. Each step is
 * recorded, including the ones that end with the customer staying, because §14
 * asks for "whether retention offer was shown / whether it was accepted /
 * whether final cancellation occurred" — three questions you can only answer
 * if the retained attempts are in the table too.
 *
 * Client-safe: reason options and copy only. The actions that write rows and
 * talk to the payment provider live in
 * app/dashboard/settings/cancellation-actions.ts.
 */

/** §13 Step 1 — the survey. Values are stored; labels are what the user sees. */
export const CANCELLATION_REASONS = [
  { value: "price", label: "המחיר גבוה עבורי" },
  { value: "low_usage", label: "אני לא משתמש/ת במערכת מספיק" },
  { value: "too_complex", label: "המערכת מורכבת לי" },
  { value: "missing_feature", label: "חסר לי פיצ'ר שאני צריך/ה" },
  { value: "technical_issue", label: "נתקלתי בבעיה טכנית" },
  { value: "switched", label: "עברתי למערכת אחרת" },
  { value: "not_a_fit", label: "השירות לא התאים לצרכים שלי" },
  { value: "other", label: "אחר" },
] as const;

export type CancellationReason = (typeof CANCELLATION_REASONS)[number]["value"];

export function isCancellationReason(v: unknown): v is CancellationReason {
  return CANCELLATION_REASONS.some((r) => r.value === v);
}

export function reasonLabel(value: string): string {
  return CANCELLATION_REASONS.find((r) => r.value === value)?.label ?? value;
}

/* ==========================================================================
 * Copy
 * ======================================================================== */

/** §13 Step 1. */
export const SURVEY_COPY = {
  title: "😔 חבל לנו לראות אותך עוזב",
  description:
    "לפני שנבטל את המנוי, נשמח להבין מה גרם לך לעזוב. זה יעזור לנו להשתפר.",
  question: "מה הסיבה העיקרית שבגללה החלטת לבטל?",
  /** Shown only when "אחר" is picked. */
  otherPlaceholder: "ספרו לנו קצת יותר",
  followUp: "יש משהו נוסף שתרצה/י שנדע?",
  submit: "המשך",
  back: "חזור",
} as const;

/** §15 — the retention offer. */
export const RETENTION_COPY = {
  title: "רגע לפני שנפרדים – אולי ניתן לזה עוד חודש?",
  description:
    "נשמח לתת לך חודש נוסף עלינו, ללא חיוב, כדי לתת ל-Label הזדמנות נוספת לעבוד בשבילך.",
  accept: "כן, אני רוצה חודש מתנה",
  decline: "לא תודה, המשך לביטול",
} as const;

/** Confirmation shown once the free month has been applied. */
export const RETENTION_ACCEPTED_COPY = {
  title: "🎁 החודש הנוסף שלך הופעל",
  description:
    "המנוי ממשיך כרגיל והחיוב הבא יידחה בחודש. נשמח לשמוע איך אפשר לעזור לך להפיק יותר מ-Label.",
  close: "חזרה למערכת",
} as const;

/** Final step, after the offer is declined or was already used. */
export const CANCELLED_COPY = {
  title: "המנוי בוטל",
  /** §13 — access continues to the end of the period already paid for. */
  description:
    "הגישה למערכת תישאר פעילה עד סוף תקופת החיוב הנוכחית. תמיד אפשר לחדש את המנוי מאזור החיוב.",
  close: "סגירה",
} as const;

/* ==========================================================================
 * Flow state
 * ======================================================================== */

/**
 * Where the cancellation flow is. Driven by the server rather than the client
 * so the "was the offer already used" decision (§16) cannot be re-rolled by
 * reopening the dialog.
 */
export type CancellationStep =
  | "survey"
  | "retention"
  | "accepted"
  | "cancelled";

export type CancellationOutcome = {
  step: CancellationStep;
  /** Row id, so the follow-up actions update the attempt they belong to. */
  cancellationId: string;
  error?: string;
};
