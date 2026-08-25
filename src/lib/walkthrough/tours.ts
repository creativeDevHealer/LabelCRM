/**
 * Walkthrough content — Dev Corrections §17–§31.
 *
 * §17 asks for two layers rather than one long tutorial:
 *
 *   Layer 1  a 4–5 step tour of the important features on first entry.
 *   Layer 2  a short, contextual explanation the first time someone opens
 *            another major screen.
 *
 * Both are the same data shape, so the renderer does not care which it is
 * showing. What differs is only when they fire: the initial tour on first
 * entry to the dashboard, a contextual one on first visit to its route.
 *
 * Every string here is the Hebrew from the spec. Where the spec gives a
 * feature an English name (Facebook, Webhook, Google Calendar) it is kept —
 * §25 explicitly permits that for "the actual external technology/provider" —
 * and everything else is Hebrew, including קנבן rather than "Kanban" (§22).
 *
 * Targets are `[data-tour="..."]` attributes. Anchoring on an attribute rather
 * than a class or a DOM path means a restyle cannot silently break a tour: the
 * attribute is visibly load-bearing where it sits.
 *
 * Client-safe.
 */

export type TourStep = {
  /** `[data-tour]` value to spotlight. Omit for a centred step with no
   *  anchor — used for the §31 completion card, which is about the product
   *  rather than about any one control. */
  target?: string;
  title?: string;
  /** Paragraphs, rendered in order. */
  body: string[];
  /** Overrides "הבא" on the last step of a tour (§20's "בואו ננסה"). */
  cta?: string;
  /** Where the card sits relative to the target. "auto" picks by available
   *  space; the sidebar steps pin to the side so the card never covers the
   *  nav item it is describing. */
  placement?: "auto" | "side" | "below" | "center";
};

export type Tour = {
  id: string;
  steps: TourStep[];
};

/* ==========================================================================
 * Layer 1 — the initial walkthrough (§20–§24, §31)
 * ======================================================================== */

/**
 * Five steps, in the order §20–§24 sets out, finished by the §31 card.
 *
 * All five anchors are sidebar items, which is deliberate on our side as well
 * as the spec's: they are all on screen at once, so the tour never has to
 * navigate between routes mid-flow — and a tour that navigates is a tour that
 * breaks the moment a page is slow.
 */
export const INITIAL_TOUR: Tour = {
  id: "initial",
  steps: [
    {
      // §20
      target: "nav-assistant",
      title: "✨ הכירו את העוזר האישי של Label",
      body: [
        "במקום לעבור בין מסכים ולעדכן הכול ידנית, פשוט דברו עם Label. תוכלו להוסיף ולעדכן אנשי קשר, פרויקטים ומשימות, לתעד שיחות ופגישות ולשאול שאלות על העסק שלכם.",
        'לדוגמה: "סיימתי פגישה עם דני, צריך לשלוח לו הצעת מחיר ביום ראשון".',
        "אפשר לעבוד עם העוזר גם מהטלפון – כך שגם כשאתם בשטח, Label ממשיך לעשות לכם סדר.",
      ],
      placement: "side",
    },
    {
      // §21
      target: "nav-dashboard",
      title: "כל העסק שלכם במבט אחד",
      body: [
        "בדשבורד תוכלו לראות נתונים מרכזיים על העסק – עסקאות, משימות, פגישות, פעילות ועוד.",
        "Label AI מחפש עבורכם דברים ששווה לשים אליהם לב ומציג תובנות באופן אוטומטי – למשל משימות באיחור, עסקאות פעילות או פגישות שמתוכננות לשבוע הקרוב.",
      ],
      placement: "side",
    },
    {
      // §22
      target: "nav-contacts",
      title: "כל האנשים שקשורים לעסק – במקום אחד",
      body: [
        "כאן מנהלים לידים, לקוחות, ספקים, שיתופי פעולה וחברי צוות.",
        "ניתן לעבור בין תצוגת רשימה לתצוגת קנבן, לסנן לפי סוג איש קשר ולגרור כרטיסים בין סטטוסים.",
      ],
      placement: "side",
    },
    {
      // §23
      target: "nav-tasks",
      title: "לא שוכחים יותר מה צריך לעשות",
      body: [
        "כאן מרוכזות כל המשימות שלכם לפי היום, מחר, השבוע ותאריכי היעד שקבעתם.",
        "מומלץ לקשר כל משימה לאיש קשר רלוונטי, כך שכל הפעילות סביב הלקוח נשארת מסודרת במקום אחד.",
      ],
      placement: "side",
    },
    {
      // §24
      target: "nav-integrations",
      title: "חברו את Label לכלים שאתם כבר עובדים איתם",
      body: [
        "מכאן תוכלו לנהל את החיבורים שלכם לוואטסאפ, Google, מקורות לידים ואינטגרציות נוספות.",
      ],
      placement: "side",
    },
    {
      // §31 — completion. No anchor: it is about the product, not a control.
      title: "🚀 זהו, אתם מוכנים להתחיל",
      body: [
        "Label נועדה לעבוד בשבילכם, לא להפך. תוכלו לנהל את המערכת ידנית או פשוט לדבר עם העוזר האישי ולתת לו לעזור לכם לעשות סדר.",
      ],
      cta: "מתחילים לעבוד",
      placement: "center",
    },
  ],
};

/* ==========================================================================
 * Layer 2 — contextual walkthroughs (§22, §25–§30)
 * ======================================================================== */

/**
 * Keyed by the route that triggers them. Matched longest-prefix-first, so
 * `/dashboard/contacts/groups` wins over `/dashboard/contacts`.
 *
 * One step each, per §17: "a small explanation relevant to that screen", not
 * a second tour.
 */
export const CONTEXTUAL_TOURS: { path: string; tour: Tour }[] = [
  {
    // §25 — lead sources live in the integrations area.
    path: "/dashboard/integrations/lead-sources",
    tour: {
      id: "lead-sources",
      steps: [
        {
          title: "רוצים שהלידים ייכנסו לבד?",
          body: [
            "חברו טופס לידים של Facebook או דף נחיתה באמצעות Webhook, והלידים ייכנסו ישירות ל-Label.",
          ],
          placement: "center",
        },
      ],
    },
  },
  {
    // §26
    path: "/dashboard/contacts/groups",
    tour: {
      id: "groups",
      steps: [
        {
          title: "קבוצות ופילוחים של אנשי קשר",
          body: [
            "צרו קבוצות ופילוחים של אנשי קשר כדי שתוכלו להשתמש בהם בהמשך לתפוצות ופעולות נוספות.",
          ],
          placement: "center",
        },
      ],
    },
  },
  {
    // §22 — the contacts screen's own contextual note, shown on the first
    // visit to the screen itself rather than during the initial tour.
    path: "/dashboard/contacts",
    tour: {
      id: "contacts",
      steps: [
        {
          target: "contacts-new-row",
          title: "בואו נוסיף את איש הקשר הראשון שלכם",
          body: [
            "לחצו על הכרטיס כדי לראות ולערוך את כל המידע עליו.",
            "ניתן לעבור בין תצוגת רשימה לתצוגת קנבן, לסנן לפי סוג איש קשר ולגרור כרטיסים בין סטטוסים.",
          ],
          placement: "auto",
        },
      ],
    },
  },
  {
    // §27 — deliberately NOT presented as general file management. At this
    // stage the feature is documents for signature, and describing it as more
    // would be a promise the product does not keep.
    path: "/dashboard/documents",
    tour: {
      id: "documents",
      steps: [
        {
          title: "שליחת מסמכים לחתימה ישירות מ-Label",
          body: [
            "צרו מסמך חדש, בחרו את איש הקשר ושלחו לו מסמך לחתימה דיגיטלית – ישירות מתוך המערכת.",
          ],
          placement: "center",
        },
      ],
    },
  },
  {
    // §28
    path: "/dashboard/calendar",
    tour: {
      id: "calendar",
      steps: [
        {
          title: "הפגישות שלכם מחוברות לעסק",
          body: [
            "חברו את Google Calendar שלכם ותוכלו לראות ולנהל את הפגישות שלכם ישירות מתוך Label.",
          ],
          placement: "center",
        },
      ],
    },
  },
  {
    // §29
    path: "/dashboard/broadcast",
    tour: {
      id: "broadcasts",
      steps: [
        {
          title: "שלחו הודעה לקבוצה שלמה במקום אחד",
          body: [
            "לאחר חיבור האימייל או הוואטסאפ תוכלו לשלוח תפוצות לקבוצות אנשי הקשר שיצרתם במערכת.",
          ],
          placement: "center",
        },
      ],
    },
  },
  {
    // §30
    path: "/dashboard/whatsapp",
    tour: {
      id: "whatsapp",
      steps: [
        {
          title: "הוואטסאפ שלכם בתוך Label",
          body: [
            "חברו את חשבון הוואטסאפ כדי לראות ולנהל שיחות עם לקוחות ישירות מתוך המערכת, בלי לדלג בין Label לוואטסאפ.",
          ],
          placement: "center",
        },
      ],
    },
  },
];

/** The contextual tour for a route, if any. Longest prefix wins. */
export function contextualTourFor(pathname: string): Tour | null {
  let best: { path: string; tour: Tour } | null = null;
  for (const entry of CONTEXTUAL_TOURS) {
    if (pathname === entry.path || pathname.startsWith(entry.path + "/")) {
      if (!best || entry.path.length > best.path.length) best = entry;
    }
  }
  return best?.tour ?? null;
}

/* ==========================================================================
 * Chrome (§18, §19)
 * ======================================================================== */

export const TOUR_BUTTONS = {
  next: "הבא",
  back: "חזור",
  skip: "דלג",
  /** §19 — the permanent opt-out, offered alongside דלג. */
  disable: "אל תציג לי יותר הדרכות",
} as const;

/** §18 — "מתוך 5 2", i.e. step 2 of 5. */
export function progressLabel(index: number, total: number): string {
  return `${index + 1} מתוך ${total}`;
}

/** §19 — confirmation before turning walkthroughs off for good. */
export const DISABLE_CONFIRM = {
  title: "לבטל את ההדרכות?",
  description:
    "לא נציג יותר הסברים אוטומטיים כשתיכנס למסכים חדשים. תמיד ניתן להפעיל את ההדרכות מחדש דרך אזור העזרה.",
  confirm: "כן, אל תציג יותר",
  cancel: "חזור",
} as const;

/** §37 — first-use tooltip on the floating assistant widget. Lives here so
 *  every piece of guided copy is in one file. */
export const AI_WIDGET_TOOLTIP = "✨ צריכים משהו? פשוט תשאלו את Label";
