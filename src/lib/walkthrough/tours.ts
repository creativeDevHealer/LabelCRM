/**
 * Walkthrough content — Dev Corrections §17–§31, reworked for Spec 8 §1.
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
 * Spec 8 §1.3 — every step is about 2–3 lines on the real card width, phones
 * included (≈45–50 Hebrew characters a line), so bodies are capped at
 * STEP_BODY_MAX characters and the test suite enforces it. Copy addresses the
 * user in the plural throughout.
 *
 * Spec 8 §1.1 — tours point at things; they never require doing them. A
 * step's copy may invite a tap ("לחיצה על…") but "הבא" always moves on.
 *
 * Where the spec gives a feature an English name (Facebook, Webhook, Google
 * Calendar) it is kept — §25 explicitly permits that for "the actual external
 * technology/provider" — and everything else is Hebrew, including קנבן rather
 * than "Kanban" (§22).
 *
 * Targets are `[data-tour="..."]` attributes. Anchoring on an attribute rather
 * than a class or a DOM path means a restyle cannot silently break a tour: the
 * attribute is visibly load-bearing where it sits. A missing anchor (no rows
 * yet, a control the role cannot see) degrades to an unanchored card, so the
 * copy of an anchored step must still read correctly without the highlight.
 *
 * Client-safe.
 */

import type { TourTarget } from "@/lib/walkthrough/targets";

export type TourStep = {
  /** `[data-tour]` value to spotlight. Omit for an unanchored step — used for
   *  the §31 completion card, which is about the product rather than about
   *  any one control.
   *
   *  Spec 8 §1.4 — a list is tried in order and the first VISIBLE match wins
   *  (lib/walkthrough/targets): for a control that lives in one place on
   *  desktop and another on phones, or a compact anchor with a fallback. */
  target?: TourTarget;
  /** Spec 8 §1.4 — the anchor lives in the sidebar. Below lg the sidebar is
   *  a drawer that is closed by default, so the host opens it for the step. */
  surface?: "nav";
  title?: string;
  /** Paragraphs, rendered in order. Together ≤ STEP_BODY_MAX characters. */
  body: string[];
  /** Replaces "סיום" on the LAST step only (§31's "מתחילים לעבוד"). Every
   *  other step's button is "הבא" — see `primaryLabel`. */
  cta?: string;
  /** Where the card sits relative to the target on desktop. "auto" picks by
   *  available space; the sidebar steps prefer the side so the card never
   *  covers the nav item it is describing. Phones always get a docked sheet. */
  placement?: "auto" | "side" | "below" | "center";
};

export type Tour = {
  id: string;
  steps: TourStep[];
};

/** Spec 8 §1.3 — 2–3 lines on a 320–340px card at 13.5px. */
export const STEP_BODY_MAX = 130;
/** One line on the same card. */
export const STEP_TITLE_MAX = 40;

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
      surface: "nav",
      title: "✨ הכירו את העוזר האישי של Label",
      body: [
        'דברו עם Label במקום לעדכן ידנית, למשל: "סיימתי פגישה עם דני, צריך לשלוח לו הצעת מחיר". עובד גם מהטלפון.',
      ],
      placement: "side",
    },
    {
      // §21
      target: "nav-dashboard",
      surface: "nav",
      title: "כל העסק שלכם במבט אחד",
      body: [
        "עסקאות, משימות ופגישות במסך אחד, ו-Label AI מציף אוטומטית את מה ששווה לשים אליו לב.",
      ],
      placement: "side",
    },
    {
      // §22
      target: "nav-contacts",
      surface: "nav",
      title: "כל האנשים של העסק – במקום אחד",
      body: [
        "לידים, לקוחות, ספקים וחברי צוות. אפשר לעבור לתצוגת קנבן ולגרור כרטיסים בין סטטוסים.",
      ],
      placement: "side",
    },
    {
      // §23
      target: "nav-tasks",
      surface: "nav",
      title: "לא שוכחים יותר מה צריך לעשות",
      body: [
        "המשימות מסודרות לפי היום, מחר והשבוע. קשרו משימה לאיש קשר וכל הפעילות תישאר במקום אחד.",
      ],
      placement: "side",
    },
    {
      // §24
      target: "nav-integrations",
      surface: "nav",
      title: "חברו את Label לכלים שלכם",
      body: ["וואטסאפ, Google, מקורות לידים ועוד – את כל החיבורים מנהלים מכאן."],
      placement: "side",
    },
    {
      // §31 — completion. No anchor: it is about the product, not a control.
      title: "🚀 זהו, אתם מוכנים להתחיל",
      body: [
        "נהלו את המערכת ידנית, או פשוט דברו עם העוזר האישי ותנו לו לעשות לכם סדר.",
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
 * Keyed by the route that triggers them — every path must be a real page
 * (the test suite checks). Matched longest-prefix-first, so a nested screen
 * could still override its parent.
 *
 * §17 asks for "a small explanation relevant to that screen", not a second
 * tour — Spec 8 §1.1 splits a few into 2 anchored steps where the screen has
 * two things worth pointing at. Never more than 3, except contacts (4): it
 * also carries §25 and §26, see below.
 *
 * Spec 8 §1 — §25 (lead sources) and §26 (groups) used to be their own tours
 * keyed to `/dashboard/integrations/lead-sources` and
 * `/dashboard/contacts/groups`. Neither route has a page, so both tours could
 * never fire. Both features are entered from the contacts screen's toolbar
 * ("ניהול קבוצות", "חיבור מקור לידים"), so they are steps of the contacts tour
 * now. Users who somehow have `groups` / `lead-sources` in their persisted
 * seen-map keep a key nothing reads; "הצג שוב" clears it like any other.
 */
export const CONTEXTUAL_TOURS: { path: string; tour: Tour }[] = [
  {
    // §22, §26, §25 — the contacts screen's own contextual tour, shown on the
    // first visit to the screen itself rather than during the initial tour.
    // Steps follow the screen's reading order (header, then the toolbar).
    path: "/dashboard/contacts",
    tour: {
      id: "contacts",
      steps: [
        {
          // §22. Only rendered for roles that can edit — the copy reads fine
          // without the highlight for everyone else.
          target: "contacts-new-row",
          title: "בואו נוסיף את איש הקשר הראשון שלכם",
          body: [
            "כאן מוסיפים לידים, לקוחות וספקים. לחיצה על כרטיס פותחת את כל המידע עליו לצפייה ועריכה.",
          ],
          placement: "auto",
        },
        {
          // §22
          target: "contacts-view-toggle",
          title: "רשימה או קנבן",
          body: [
            "עברו לתצוגת קנבן כדי לגרור כרטיסים בין סטטוסים, או סננו לפי סוג איש קשר.",
          ],
          placement: "auto",
        },
        {
          // §26 — the "ניהול קבוצות" button. Editors only; unanchored
          // otherwise, like the first step.
          target: "contacts-groups",
          title: "קבוצות ופילוחים של אנשי קשר",
          body: [
            "צרו קבוצות ופילוחים של אנשי קשר כדי שתוכלו להשתמש בהם בהמשך לתפוצות ופעולות נוספות.",
          ],
          placement: "auto",
        },
        {
          // §25 — the "חיבור מקור לידים" button. Editors only, as above.
          target: "contacts-lead-source",
          title: "רוצים שהלידים ייכנסו לבד?",
          body: [
            "חברו טופס לידים של Facebook או דף נחיתה באמצעות Webhook, והלידים ייכנסו ישירות ל-Label.",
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
    //
    // Spec 8 §1.1 — the example the spec itself gives: point at where a PDF
    // is uploaded, then at the send action. Uploading is never required; the
    // dropzone lives inside the "מסמך חדש" dialog, so the button is the anchor.
    path: "/dashboard/documents",
    tour: {
      id: "documents",
      steps: [
        {
          target: "documents-new",
          title: "שליחת מסמכים לחתימה ישירות מ-Label",
          body: [
            'בלחיצה על "מסמך חדש" מעלים קובץ PDF ובוחרים את איש הקשר שיחתום עליו. אין צורך להעלות עכשיו.',
          ],
          placement: "auto",
        },
        {
          // Per-row, so it only exists once there is a document. Without one
          // the step shows unanchored and still makes sense.
          target: "documents-send",
          title: "שליחה בוואטסאפ או במייל",
          body: [
            "כל מסמך ברשימה נשלח לחתימה דיגיטלית בוואטסאפ או במייל – ישירות מתוך המערכת.",
          ],
          placement: "auto",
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
          // Spec 8 §1.4 — the desktop rail's button, or on phones (where the
          // rail is hidden) the connect strip under the top bar. Both exist
          // only while Google is not connected; unanchored once it is.
          target: ["calendar-google", "calendar-google-mobile"],
          title: "הפגישות שלכם מחוברות לעסק",
          body: [
            "חברו את Google Calendar ותוכלו לראות ולנהל את הפגישות שלכם ישירות מתוך Label.",
          ],
          placement: "side",
        },
        {
          target: "calendar-views",
          title: "חודש, שבוע או יום",
          body: [
            "עברו בין התצוגות, ולחצו על משבצת פנויה כדי לקבוע פגישה חדשה.",
          ],
          placement: "auto",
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
          target: "broadcast-steps",
          title: "שלחו הודעה לקבוצה שלמה במקום אחד",
          body: [
            "לאחר חיבור האימייל או הוואטסאפ, בוחרים קבוצת אנשי קשר, כותבים הודעה ושולחים – שלב אחר שלב.",
          ],
          placement: "auto",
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
          // Spec 8 §1.4 — the connect action (and the QR once shown) inside
          // WahaConnectPanel, not the whole card: the card is taller than the
          // space a phone's sheet leaves, so it was aligned by its top edge
          // and partly covered. The card is the fallback — the panel renders
          // no action when WAHA is not configured on the server.
          target: ["whatsapp-connect-action", "whatsapp-connect"],
          title: "הוואטסאפ שלכם בתוך Label",
          body: [
            "חברו את חשבון הוואטסאפ כדי לנהל שיחות עם לקוחות ישירות מתוך המערכת, בלי לדלג בין אפליקציות.",
          ],
          placement: "auto",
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
  done: "סיום",
  /** §19 — the permanent opt-out, offered alongside דלג. */
  disable: "אל תציג לי יותר הדרכות",
  /** Spec 8 §1.2 — the chip a tour collapses into when the user opens
   *  something from the highlighted element. */
  resume: "המשך הדרכה",
  /** aria-label of the chip's dismiss button (acts like דלג). */
  dismiss: "סגירת ההדרכה",
} as const;

/**
 * Spec 8 §1.2 — the main button of step `index`: "הבא" on every step but the
 * last, where it is the step's own CTA or "סיום". A `cta` on a non-final step
 * is ignored rather than trusted — the user must always see "הבא" to move on.
 */
export function primaryLabel(tour: Tour, index: number): string {
  const isLast = index >= tour.steps.length - 1;
  if (!isLast) return TOUR_BUTTONS.next;
  return tour.steps[index]?.cta ?? TOUR_BUTTONS.done;
}

/** §18 — "מתוך 5 2", i.e. step 2 of 5. */
export function progressLabel(index: number, total: number): string {
  return `${index + 1} מתוך ${total}`;
}

/** §19 — confirmation before turning walkthroughs off for good. */
export const DISABLE_CONFIRM = {
  title: "לבטל את ההדרכות?",
  description:
    "לא נציג יותר הסברים אוטומטיים כשתיכנסו למסכים חדשים. תמיד ניתן להפעיל את ההדרכות מחדש דרך אזור העזרה.",
  confirm: "כן, אל תציג יותר",
  cancel: "חזור",
  /** Spec 8 §1.5 — the save used to fail silently and the tours came back. */
  error: "לא הצלחנו לשמור את ההגדרה. נסו שוב.",
} as const;

/** §37 — first-use tooltip on the floating assistant widget. Lives here so
 *  every piece of guided copy is in one file. */
export const AI_WIDGET_TOOLTIP = "✨ צריכים משהו? פשוט תשאלו את Label";
