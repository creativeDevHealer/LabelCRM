/**
 * All copy + structured content for the marketing landing page, kept in one
 * place so the section components stay presentational. Hebrew (RTL) throughout.
 */

import {
  BILLING_PLANS,
  FAIR_USE_FOOTNOTE,
  SEAT_PRICING_NOTE,
} from "@/lib/db/settings-types";

export const IMG = (n: number, ext: "png" | "jpg" = "png") =>
  `/landing/testinomial/avatar.svg`;

/* ---------- Navigation ---------- */

export const NAV_LINKS = [
  { label: "פתרונות", href: "#features" },
  { label: "מחירון", href: "#pricing" },
  { label: "לקוחות מספרים", href: "#testimonials" },
  { label: "יצירת קשר", href: "#footer" },
];

/* ---------- Hero floating avatars ---------- */

export type FloatItem = {
  img: string;
  label: string;
  /** accent colour for the pill behind the label */
  tone: "violet" | "pink" | "peach" | "green" | "blue";
  /** rough placement on the hero canvas (percentages) */
  top: string;
  side: string; // start/end offset
  edge: "start" | "end";
};

// Positioned to hug the outer edges so the cluster frames — never overlaps —
// the centred headline.
export const HERO_FLOATS: FloatItem[] = [
  { img: IMG(4), label: "מומחה AI", tone: "violet", top: "16%", side: "2%", edge: "end" },
  { img: IMG(5), label: "סוכנות שיווק", tone: "pink", top: "40%", side: "6%", edge: "end" },
  { img: IMG(10), label: "בונת אתרים", tone: "peach", top: "64%", side: "1%", edge: "end" },
  { img: IMG(23), label: "מנהל קמפיינים", tone: "green", top: "16%", side: "2%", edge: "start" },
  { img: IMG(1), label: "מעצבת", tone: "blue", top: "40%", side: "6%", edge: "start" },
  { img: IMG(13), label: "עו״ד", tone: "pink", top: "64%", side: "1%", edge: "start" },
];

/* ---------- Lead sources cards ---------- */

export const LEAD_CARDS = [
  {
    title: "פחות לידים שנופלים בין הכיסאות",
    body: "תזכורות ופולואפים עוזרים לכם לחזור בזמן, לפני שהליד מתקרר.",
  },
  {
    title: "כל ליד מקבל טיפול ברור",
    body: "כל ליד מקבל סטטוס, אחראי, מקור והמשך טיפול ברור.",
    isNew: true,
  },
  {
    title: "כל הפניות במקום אחד",
    body: "פניות מפייסבוק, אינסטגרם, האתר וטפסים נכנסות אוטומטית למקום אחד.",
  },
];

/* ---------- Bento feature cards ---------- */

export type BentoCard = {
  title: string;
  body: string;
  img: string;
  /** natural aspect ratio of the rasterised illustration */
  ratio: string;
  /** side = illustration beside the text (wide cards); bottom = under it */
  layout: "side" | "bottom";
  /**
   * Width of the body copy as a % of the text column, measured off the Figma
   * frames. Controls where the paragraph wraps, so no <br> is needed.
   */
  bodyWidth?: string;
};

// Full card artwork from the design: dotted texture + illustration + card
// background. Only the title/body are overlaid in code.
//
// Dev Corrections (10) §7 — all seven cards now come from 3x Figma renders of
// the same frames (scripts/export-bento-hd.mjs), replacing the 1x flats that
// looked blurry on retina screens. The script verifies each one against its
// 1x flat (back{n}.png, kept as that reference), so the design is unchanged.
// Keep the whole set on one source: when cards 2, 3 and 6 briefly ran on 2x
// rebuilds, the mix made them visibly crisper than their neighbours.
const RB = (n: number) => `/landing/business/hd/back${n}.webp`;

// Row 1 (2 wide), Row 2 (3), Row 3 (2 wide) — matches the Figma bento.
export const BENTO_ROWS: BentoCard[][] = [
  [
    {
      title: "כל התהליכים במבט על",
      body: "תמונת מצב חדה של כל פרויקט ולקוח. תדעו בדיוק איפה הכסף עומד בלי לנחש.",
      img: RB(1),
      ratio: "264 / 260",
      layout: "side",
      bodyWidth: "97%",
    },
    {
      title: "חיבורים פשוטים ללא ידע טכני",
      body: "כל החיבורים שהעסק שלכם צריך בכמה קליקים, וללא הצורך בידע טכני.",
      img: RB(2),
      ratio: "252 / 236",
      layout: "side",
      bodyWidth: "91%",
    },
  ],
  [
    {
      title: "כולם פה",
      body: "לקוחות, ספקים, קולגות ואנשי צוות. כל המידע שלהם זמין, מסודר ומוכן לשליפה ברגע האמת.",
      img: RB(3),
      ratio: "392 / 140",
      layout: "bottom",
      bodyWidth: "99%",
    },
    {
      title: "כל שיחה במקום שלה",
      body: "ריכוז ההודעות במסך אחד, סוף לחיפושים המתישים בהיסטוריית הטלפון.",
      img: RB(4),
      ratio: "392 / 152",
      layout: "bottom",
      bodyWidth: "82%",
    },
    {
      title: "ניהול מסמכים בקליק",
      body: "הצעות מחיר וחוזים שיוצאים ברגע. הכל מתועד ונשמר ישירות בכרטיס הלקוח.",
      img: RB(5),
      ratio: "146 / 190",
      layout: "bottom",
      bodyWidth: "67%",
    },
  ],
  [
    {
      title: "פשוט לדבר עם המערכת",
      body: "העוזר שהופך בקשות פשוטות לפעולות בתוך העסק. תגידו לו מה לעשות והוא יעדכן הכל.",
      img: RB(6),
      ratio: "312 / 251",
      layout: "side",
      bodyWidth: "87%",
    },
    {
      title: "משימות או לא להיות",
      body: "פניות, הצעות ופולואפים מסודרים לפי שלבים. יודעים למי לחזור ומה מקדם את העסק היום.",
      img: RB(7),
      ratio: "286 / 245",
      layout: "side",
      bodyWidth: "97%",
    },
  ],
];

/* ---------- Stats ---------- */

export const STATS = [
  { value: "60%", label: "עלייה ביעילות ובפוקוס היומיומי של העסק" },
  { value: "100%", label: "מההודעות, המשימות והלקוחות במסך אחד" },
  { value: "+7 שעות", label: "נחסכות בשבוע על עדכונים ידניים והזנת נתונים" },
  { value: "2x", label: "יותר עסקאות ופולואפים שנסגרים בזמן" },
];

/* ---------- Audience cards ---------- */

export const AUDIENCES = [
  {
    title: "צוותים קטנים וסוכנויות",
    body: "למי שעובד עם עוד אנשים על אותם לקוחות.",
    tags: ["סוכנות שיווק", "משרדי דיגיטל"],
    icon: "users",
  },
  {
    title: "עצמאים ופרילנסרים",
    body: "אתם עושים הכל בעצמכם — שיווק, מכירות וביצוע.",
    tags: ["מעצבים", "משווקים", "אנשי אוטומציה"],
    icon: "user",
  },
  {
    title: "עסקים מקומיים",
    body: "למי שצריך לסנכרן יומנים בין אנשי צוות, לנהל תורים ולשמור על קשר שוטף.",
    tags: ["קליניקות", "מטפלים"],
    icon: "target",
  },
  {
    title: "משרדים ונותני שירות",
    body: "למי שחייב לשמור את כל המסמכים, החוזים וההיסטוריה הלקוח בצורה מסודרת.",
    tags: ["עורכי דין", "רואי חשבון", "יועצים"],
    icon: "briefcase",
  },
];

/* ---------- Comparison table ---------- */

export const COMPARISON = [
  { feature: "תהליך הטמעה", label: "כמה קליקים והתחלתם לעבוד", other: "שבועות של הגדרות והדרכות" },
  { feature: "שפת עבודה", label: "עברית פשוטה ובגובה העיניים", other: "אנגלית טכנית ומונחים מסובכים" },
  { feature: "עדכון נתונים", label: "הודעה לעוזר החכם והכל מתעדכן", other: "הקלדה ידנית של כל פרט" },
  { feature: "מיקוד וכלים", label: "רק הכלים שבאמת צריך", other: "עשרות תפריטים שלא תפתחו בחיים" },
  { feature: "חוויית עבודה", label: "שקט נפשי וסדר מהרגע הראשון", other: "מרגיש כמו עוד מטלה מתישה" },
  { feature: "שינויים במערכת", label: "הכל מותאם ומוכן לעבודה", other: "תלות באיש מקצוע" },
];

/* ---------- Testimonials ---------- */

/* PLACEHOLDER CONTENT — these quotes are AI-written and the people are not real
 * customers; the portraits are reused stock faces from the closing banner. The
 * client asked for believable filler while the real testimonials are collected.
 * Replace every entry before launch: publishing invented testimonials as though
 * they were genuine would be straightforwardly deceptive advertising. */
export const TESTIMONIALS = [
  {
    quote:
      "לפני Label ניהלתי הכל בין וואטסאפ לאקסל, וכל הזמן פספסתי דברים. היום כל הפניות נכנסות למקום אחד ואני יודעת בדיוק מה פתוח ומה כבר נסגר.",
    name: "מיכל אברהמי",
    role: "סטודיו לעיצוב פנים",
    img: "/landing/belowbanner/below-2.webp",
  },
  {
    quote:
      "ההטמעה לקחה לי חצי שעה, בלי הדרכות ובלי הגדרות מסובכות. פשוט נכנסתי והתחלתי לעבוד — וזה בדיוק מה שחיפשתי.",
    name: "רון לוי",
    role: "יועץ עסקי עצמאי",
    img: "/landing/testinomial/avatar.svg",
  },
  {
    quote:
      "העוזר החכם חוסך לי את כל התיעוד. אני כותב לו מה קרה בפגישה, והכרטיס של הלקוח מתעדכן לבד בלי שאני נוגע בכלום.",
    name: "אבי מזרחי",
    role: "חברה לשיפוצים ובנייה",
    img: "/landing/belowbanner/below-4.webp",
  },
  {
    quote:
      "הפסקנו לאבד לידים בין הכיסאות. לכל פנייה יש אחראי ותאריך יעד, ואחוזי הסגירה שלנו עלו כבר בחודש הראשון.",
    name: "דנה כהן",
    role: "מנהלת שיווק",
    img: "/landing/belowbanner/below-1.webp",
  },
  {
    quote:
      "סוף סוף מערכת בעברית שנעים להסתכל עליה ולא מרגישה כמו טופס ממשלתי. הצוות שלי התחיל להשתמש בה בלי שביקשתי פעמיים.",
    name: "יעל בן דוד",
    role: "סטודיו לצילום אירועים",
    img: "/landing/belowbanner/below-3.webp",
  },
];

/* ---------- Pricing ---------- */

/**
 * QA 31/08 §2 — the landing cards and the in-app package screen must show the
 * same packages.
 *
 * They did not: this file used to carry its own hand-written catalogue
 * (התחלה ₪0 / צמיחה ₪49.9 / מתקדם ₪89.9) which had drifted a whole pricing
 * revision behind the application (בסיסי ₪79 / צמיחה ₪129 / מתקדם ₪199, and no
 * free tier at all). Two hand-maintained lists will always drift again, so the
 * fix is not to retype the new numbers here — it is to delete the second list.
 *
 * `BILLING_PLANS` is now the only place a package is described. It is already
 * client-safe (pure data, no server imports) and is the same module the
 * in-app PlanPicker reads, so the landing page cannot fall behind again.
 */

export type Plan = {
  name: string;
  monthly: number;
  tagline: string;
  featured?: boolean;
  cta: string;
  features: { text: string; included: boolean }[];
};

/** Every tier is paid now, and each one carries the trial the FAQ on this
 *  same page describes. There is no longer a "current plan" card.
 *
 *  Dev Corrections (10) §6 — marketing CTAs do not name the number of trial
 *  days; the paywall after onboarding is where the 30 days are spelled out. */
const PLAN_CTA = "נסו עכשיו בחינם";

// Ordered right→left for the RTL grid: בסיסי (right), צמיחה (center,
// featured), מתקדם (left) — which is the order BILLING_PLANS already declares.
export const PLANS: Plan[] = BILLING_PLANS.map((plan) => ({
  name: plan.name,
  monthly: plan.priceMonthly,
  tagline: plan.description,
  featured: plan.highlight,
  cta: PLAN_CTA,
  features: plan.features.map((f) => ({ text: f.label, included: f.included })),
}));

/** §11 — the per-seat line the in-app cards carry, repeated here so the
 *  advertised price and the billed price agree. */
export const PLAN_SEAT_NOTE = SEAT_PRICING_NOTE;

/** §6 — the asterisk on every "ללא הגבלה" bullet has to be footnoted wherever
 *  those bullets are rendered, and they are rendered here now. */
export const PLAN_FAIR_USE_NOTE = FAIR_USE_FOOTNOTE;

/* ---------- FAQ ---------- */

export const FAQ = [
  {
    q: "צריך איש מקצוע כדי להטמיע את המערכת בעסק?",
    a: "ממש לא. המערכת נבנתה במיוחד כדי לחסוך לכם אלפי שקלים על מטמיעים ויועצים. כל אחד יכול להתחיל לעבוד לבד תוך 60 שניות. בנוסף, העוזר החכם בתוך המערכת נמצא שם תמיד כדי לכוון ולנווט אתכם צעד אחר צעד.",
  },
  {
    q: "אני עובד.ת היום עם אקסל, אפשר להעביר את המידע אליכם?",
    a: "זו השאלה האהובה עלינו. התשובה היא ברור שכן. כבר בצעדי ההרשמה הראשונים תוכלו פשוט לגרור את קובץ האקסל שלכם פנימה, והמערכת תשאב ותסדר את הנתונים באופן אוטומטי במקומם הנכון.",
  },
  {
    q: "מה מקבלים במהלך 30 ימי הניסיון?",
    a: "גישה מלאה לכל האזורים והכלים במערכת, כולל העוזר החכם. אין אצלנו פיצ׳רים חסומים או הגבלות מתישות. מה ששלנו שלכם למשך חודש שלם, בלי אותיות קטנות ובלי צורך בכרטיס אשראי.",
  },
  {
    q: "צריך להתקין תוכנה כלשהי על המחשב?",
    a: "אין צורך בשום התקנה. המערכת מבוססת אונליין ועובדת ישירות מתוך דפדפן האינטרנט שלכם, גם מהמחשב וגם מהטלפון הנייד. כל מה שצריך זה חיבור לאינטרנט.",
  },
  {
    q: "איך אתם שומרים על המידע שלי?",
    a: "הנתונים שלכם מוגנים ומגובים באופן רציף על גבי תשתיות הענן המאובטחות ביותר בעולם. מעבר לזה, המידע שלכם הוא אך ורק שלכם - אנחנו מתחייבים להשתמש בו אך ורק כדי לתת לכם שירות. נקודה.",
  },
  {
    q: "מה קורה אם אני צריכ.ה עזרה או תמיכה?",
    a: "אנחנו כאן בשבילכם. אתם יכולים לפתוח פנייה מהירה ישירות מתוך המערכת או לשלוח לנו מייל. אנחנו זמינים בימים א-ה בין השעות 09:00 ל-18:00 ומחזירים מענה אנושי ותכל'ס תוך כמה שעות בודדות (ולכל המאוחר תוך יום עסקים).",
  },
];

export const FOOTER_LINKS: { label: string; href: string }[] = [
  { label: "נגישות", href: "/accessibility" },
  { label: "תנאי שימוש", href: "/terms" },
  { label: "פרטיות", href: "/privacy" },
  { label: "מחיקת נתונים", href: "/data-deletion" },
];
