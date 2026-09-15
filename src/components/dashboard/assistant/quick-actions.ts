/**
 * Assistant quick actions — Spec 8 §4.3.
 *
 * Exactly four, and each one is backed by a real tool. The previous set
 * included "טופס ליד מהיר" and "כתיבת מייל", for which the assistant has no
 * tool at all: a click spent an AI turn to be told it could not help.
 *
 * `seed` is what is actually sent, and is worded to steer the model to the
 * right tool — `label` alone is often too terse for that:
 *
 *   המשימות הקרובות שלי     → tasks_list { status: open, due: this_week }
 *   צור פגישה חדשה          → asks for the details, then meetings_create
 *   כמה לידים נכנסו השבוע?  → contacts_list { type: ליד, created: this_week }
 *   צור משימה חדשה          → asks for the details, then tasks_create
 *
 * The two "create" seeds ask the model to collect the details first: both
 * tools mutate, so they go through the confirmation gate
 * (lib/ai/confirmation) anyway, and a meeting with an invented time is worse
 * than one extra question (system prompt §9a).
 *
 * Kept free of React so the list is importable from tests.
 */

export type AssistantQuickActionIcon = "tasks" | "calendar" | "leads" | "plus";

export type AssistantQuickAction = {
  label: string;
  seed: string;
  icon: AssistantQuickActionIcon;
};

export const ASSISTANT_QUICK_ACTIONS: readonly AssistantQuickAction[] = [
  {
    label: "המשימות הקרובות שלי",
    seed: "הצג את המשימות הפתוחות שלי שמועד היעד שלהן היום או בשבוע הקרוב, לפי סדר התאריכים.",
    icon: "tasks",
  },
  {
    label: "צור פגישה חדשה",
    seed: "אני רוצה לקבוע פגישה חדשה ביומן. שאל אותי קודם על הפרטים שחסרים לך — נושא, תאריך, שעה ועם מי — ואז צור אותה.",
    icon: "calendar",
  },
  {
    label: "כמה לידים נכנסו השבוע?",
    seed: "כמה לידים חדשים נכנסו השבוע?",
    icon: "leads",
  },
  {
    label: "צור משימה חדשה",
    seed: "אני רוצה ליצור משימה חדשה. שאל אותי קודם מה הכותרת, מועד היעד והעדיפות — ואז צור אותה.",
    icon: "plus",
  },
];
