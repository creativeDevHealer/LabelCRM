/* ===========================================================================
 * Integration catalog
 *
 * Static metadata for every integration tile rendered on
 * /dashboard/integrations. Per the spec, almost everything is currently
 * "coming_soon" — the first real, working integration is Facebook Lead
 * Forms. Anything in `coming_soon` renders the yellow "בקרוב!" pill and
 * is non-interactive. Anything else can be connected by the user.
 *
 * To enable a new integration:
 *   1. Drop its `comingSoon: true` flag.
 *   2. Decide its `setup` type (webhook URL field, OAuth, manual) and
 *      add the handler to the IntegrationDetailDialog.
 *   3. Wire any provider-specific server work in actions.ts.
 * ========================================================================= */

export type IntegrationCategory =
  | "comms"
  | "calendar"
  | "automation"
  | "accounting"
  | "telephony"
  | "leads";

export type CategoryIconKind =
  | "all"
  | "chat"
  | "calendar"
  | "bolt"
  | "receipt"
  | "phone";

/** Filter pills shown above the cards grid. Each entry carries the icon
 *  key the IntegrationsView resolves into a small inline SVG next to
 *  the label. Order matches the design. */
export const INTEGRATION_CATEGORIES: {
  id: IntegrationCategory | "all";
  label: string;
  icon: CategoryIconKind;
}[] = [
  { id: "all", label: "הכל", icon: "all" },
  { id: "comms", label: "צ׳אטים ותקשורת", icon: "chat" },
  { id: "calendar", label: "יומן ופגישות", icon: "calendar" },
  { id: "automation", label: "מערכות אינטגרציה", icon: "bolt" },
  { id: "accounting", label: "הנהלת חשבונות", icon: "receipt" },
  { id: "telephony", label: "מרכזיות וטלפוניה", icon: "phone" },
];

export type IntegrationSetup =
  | { type: "webhook"; placeholder: string; helpUrl?: string; helpLabel?: string }
  | { type: "oauth"; providerLabel: string }
  | { type: "manual"; instructions: string }
  /** Integration with its own bespoke connect dialog (e.g. the WhatsApp
   *  QR flow). The detail dialog delegates to a dedicated component keyed
   *  by integration id. */
  | { type: "custom"; providerLabel: string };

export type CatalogEntry = {
  id: string;
  /** Primary title — Hebrew-first (Lee brief §2). */
  name: string;
  /** English brand name, rendered under/beside the Hebrew title. */
  brandName?: string;
  /** Short blurb shown under the title in the card. */
  description: string;
  /** Longer description for the detail modal. */
  longDescription?: string;
  category: IntegrationCategory;
  /** Pure-CSS brand colour for the icon tile background. */
  iconBg: string;
  iconFg?: string;
  /** Initial letter or short label used for the placeholder icon. Real
   *  brand SVGs can replace this later by rendering against `iconRender`. */
  iconText?: string;
  /** Optional custom inline-SVG renderer for the card icon. */
  iconRender?: () => React.ReactNode;
  /** Set when the integration is not yet active — renders the yellow
   *  "בקרוב!" pill instead of a status + CTA. */
  comingSoon?: boolean;
  /** Marketing "verified / secured" badge — shown on the detail modal
   *  header next to the title. */
  verified?: boolean;
  /** Bullet list of the integration's headline capabilities, surfaced
   *  in the detail modal. */
  features?: string[];
  /** Connection flow type — drives what the detail-modal renders. */
  setup?: IntegrationSetup;
};

export const INTEGRATIONS_CATALOG: CatalogEntry[] = [
  {
    id: "facebook-lead-forms",
    name: "טופסי לידים של פייסבוק",
    brandName: "Facebook Lead Forms",
    description:
      "קליטת לידים ישירות מטפסי הלידים של פייסבוק אל תוך הפייפליין.",
    longDescription:
      "חבר את עמוד הפייסבוק שלך ל-Label כדי לסנכרן לידים שמוזנים בטפסי הלידים אוטומטית. הליד נקלט בפייפליין עם כל פרטי הטופס, מקור הקמפיין והתגיות.",
    category: "leads",
    iconBg: "#FFFFFF",
    iconText: "F",
    verified: true,
    features: [
      "סנכרון אוטומטי בזמן אמת",
      "מיפוי שדות טופס לפייפליין",
      "תיוג לפי קמפיין",
    ],
    setup: {
      type: "oauth",
      providerLabel: "Facebook",
    },
  },
  {
    // Lee brief §8 — generic AI-mapped webhooks for landing pages. One
    // webhook per landing page; the first test lead teaches the AI the
    // form's field layout.
    id: "lead-webhooks",
    name: "חיבור דפי נחיתה",
    brandName: "Landing Page Webhooks",
    description:
      "קליטת לידים מכל דף נחיתה — וורדפרס, אלמנטור, Wix ועוד — בעזרת Webhook חכם.",
    longDescription:
      "צור כתובת Webhook, הדבק אותה בדף הנחיתה שלך ושלח ליד בדיקה אחד. ה-AI מזהה אוטומטית את שדות הטופס (שם, טלפון, אימייל וכו׳), ומרגע האישור כל ליד חדש הופך לאיש קשר במערכת — בלי שורת קוד.",
    category: "leads",
    iconBg: "#FFFFFF",
    iconText: "🔗",
    verified: true,
    features: [
      "עובד עם כל פלטפורמת דפי נחיתה",
      "זיהוי שדות אוטומטי עם AI",
      "כמה Webhooks לכמה קמפיינים",
    ],
    setup: {
      type: "custom",
      providerLabel: "Label Webhooks",
    },
  },
  {
    id: "zapier",
    name: "אוטומציות וחיבורים",
    brandName: "Zapier",
    description:
      "קליטת לידים ישירות מהקמפיינים אל תוך הפייפליין.",
    category: "automation",
    iconBg: "#FFFFFF",
    iconText: "⚡",
    comingSoon: true,
  },
  {
    // WhatsApp via self-hosted WAHA. One session per workspace on our own
    // server — no per-instance vendor fees, and the whole connect flow is
    // Connect → QR → scan. The only WhatsApp backend — Green API was
    // removed on 2026-07-31.
    id: "whatsapp-waha",
    name: "WhatsApp – חיבור לא רשמי",
    brandName: "WAHA",
    description: "חיבור מספר הוואטסאפ שלך לשליחת תפוצות ללקוחות.",
    longDescription:
      "התממשקות ל-WhatsApp דרך שרת WAHA שלנו (API לא-רשמי): לוחצים על חיבור, סורקים את קוד ה-QR עם אפליקציית WhatsApp (הגדרות ← מכשירים מקושרים) — והמספר המחובר ישמש לשליחת תפוצות ממסך התפוצות. אין צורך להזין פרטי התחברות.",
    category: "comms",
    iconBg: "#FFFFFF",
    iconText: "W",
    verified: true,
    features: [
      "חיבור בסריקת QR — ללא הזנת פרטים",
      "שליחת תפוצות במנות מבוקרות",
      "מעקב סטטוס חיבור בזמן אמת",
    ],
    setup: {
      type: "custom",
      providerLabel: "WAHA",
    },
  },
  {
    id: "make",
    name: "אוטומציות מתקדמות",
    brandName: "Make",
    description:
      "חיבור ליותר מ-1000 אפליקציות באמצעות Webhooks.",
    longDescription:
      "שלח נתונים מהמערכת ישירות ל-Make.com באמצעות Webhook מותאם אישית. צור תרחיש חדש ב-Make, הוסף רכיב Webhook והעתק את הכתובת לכאן.",
    category: "automation",
    // Asset-backed integrations use a neutral white tile so the PNG's
    // own colours aren't fighting a coloured circle behind them.
    iconBg: "#FFFFFF",
    iconText: "M",
    verified: true,
    comingSoon: true,
    features: [
      "מותאמים Webhooks",
      "טריגרים על בסיס אירועים",
      "סנכרון מידע רב-מערכתי",
    ],
    setup: {
      type: "webhook",
      placeholder: "https://hook.make.com/…",
      helpUrl: "https://www.make.com/en/help",
      helpLabel: "Make (Integromat)",
    },
  },
  {
    id: "voicenter",
    name: "טלפוניה ומוקד",
    brandName: "Voicenter",
    description:
      "הקפצת פרטי לקוח בשיחה נכנסת וחיוג בלחיצת כפתור.",
    category: "telephony",
    iconBg: "#FFFFFF",
    iconText: "V",
    comingSoon: true,
  },
  {
    id: "morning",
    name: "חשבוניות וקבלות",
    brandName: "Morning (מורנינג)",
    description:
      "הפקת חשבוניות וקבלות אוטומטית למערכת הנהלת חשבונות.",
    category: "accounting",
    iconBg: "#FFFFFF",
    iconText: "M",
    comingSoon: true,
  },
  {
    id: "icount",
    name: "חשבוניות וקבלות",
    brandName: "iCount",
    description:
      "הפקת חשבוניות וקבלות אוטומטית למערכת הנהלת חשבונות.",
    category: "accounting",
    iconBg: "#FFFFFF",
    iconText: "i",
    comingSoon: true,
  },
  {
    // One Google connection powers both calendar sync (Spec 9.1) and Gmail
    // email broadcasts (§9.1) — a single OAuth grant covering both scopes.
    id: "google-calendar",
    name: "Google",
    brandName: "Google",
    description:
      "חיבור אחד ל-Google — סנכרון יומן ושליחת תפוצות מייל מהכתובת שלך.",
    longDescription:
      "התחברות רשמית (OAuth) אחת לחשבון Google שלך מפעילה שני דברים: (1) סנכרון פגישות דו-כיווני עם יומן Google — אירועים שנוצרים ב-CRM מופיעים ביומן ולהפך; (2) שליחת תפוצות מייל ממסך התפוצות, כאשר הכתובת המחוברת משמשת ככתובת השולח. אין צורך לחבר את Gmail בנפרד.",
    category: "calendar",
    iconBg: "#FFFFFF",
    iconText: "G",
    verified: true,
    features: [
      "סנכרון יומן דו-כיווני בזמן אמת",
      "שליחת תפוצות מייל מכתובת ה-Gmail שלך",
      "חיבור אחד — יומן ומייל יחד",
    ],
    setup: {
      type: "oauth",
      providerLabel: "Google",
    },
  },
];

export type IntegrationState = "connected" | "waiting" | "disconnected";

export type UserIntegration = {
  integrationId: string;
  state: IntegrationState;
  config: Record<string, unknown>;
  connectedAt: string | null;
};

/** Resolve catalog entry + per-workspace state into one render-time shape. */
export type Integration = CatalogEntry & {
  state: IntegrationState;
  config: Record<string, unknown>;
  connectedAt: string | null;
};

export function mergeCatalogWithState(
  states: UserIntegration[],
): Integration[] {
  const byId = new Map(states.map((s) => [s.integrationId, s]));
  return INTEGRATIONS_CATALOG.map((c) => {
    const s = byId.get(c.id);
    return {
      ...c,
      state: s?.state ?? "disconnected",
      config: s?.config ?? {},
      connectedAt: s?.connectedAt ?? null,
    };
  });
}

/** Landing-page webhooks (Lee §8) never write a user_integrations row — each
 *  webhook is its own lead_webhooks row — so the card's state is derived from
 *  those rows instead. Any live webhook = connected; one still waiting for its
 *  test lead or mapping approval = waiting; none (or all paused) =
 *  disconnected. */
export function leadWebhooksState(
  statuses: readonly string[],
): IntegrationState {
  if (statuses.includes("active")) return "connected";
  if (
    statuses.some((s) => s === "awaiting_sample" || s === "awaiting_mapping")
  ) {
    return "waiting";
  }
  return "disconnected";
}
