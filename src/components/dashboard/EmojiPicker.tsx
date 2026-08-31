"use client";

import * as React from "react";

/**
 * Emoji picker for the WhatsApp composer — QA 31/08 §16.
 *
 * Hand-rolled rather than pulled from npm, deliberately. Every mainstream
 * picker (emoji-mart and friends) ships a several-hundred-kilobyte JSON index
 * of every emoji in Unicode plus a sprite sheet or a CDN font, and the ask here
 * is "users should be able to insert emojis directly into messages" — a
 * business CRM's reply box, not a chat app's full keyboard.
 *
 * So this is a curated set of the emoji people actually send at work, grouped
 * and searchable by keyword, rendered as system text. Nothing to download,
 * nothing to keep in sync with a Unicode release, and it inherits the user's
 * platform emoji so what they pick is what their contact sees.
 *
 * The trade-off is honest and worth stating: this is not every emoji. Anyone
 * who needs one that is not here can still type it with the OS emoji keyboard
 * (Win+. / Cmd+Ctrl+Space) straight into the same input, which the text path
 * carries unchanged.
 */

type Group = {
  id: string;
  label: string;
  /** The tab glyph. */
  icon: string;
  emoji: { char: string; keywords: string }[];
};

/** Keywords are Hebrew-first because the search box sits in a Hebrew UI, with
 *  English aliases so an English-keyboard user finds things too. */
const GROUPS: Group[] = [
  {
    id: "smileys",
    label: "פרצופים",
    icon: "🙂",
    emoji: [
      { char: "😀", keywords: "חיוך שמח smile happy" },
      { char: "😁", keywords: "חיוך שמח grin" },
      { char: "😂", keywords: "צחוק דמעות laugh cry" },
      { char: "🤣", keywords: "צחוק laugh rofl" },
      { char: "😊", keywords: "חיוך נחמד smile blush" },
      { char: "😉", keywords: "קריצה wink" },
      { char: "🙂", keywords: "חיוך slight smile" },
      { char: "😍", keywords: "אהבה עיניים love heart eyes" },
      { char: "😘", keywords: "נשיקה kiss" },
      { char: "🤗", keywords: "חיבוק hug" },
      { char: "🤔", keywords: "חושב thinking" },
      { char: "😅", keywords: "מתוח זיעה sweat smile" },
      { char: "😎", keywords: "מגניב משקפיים cool sunglasses" },
      { char: "🥳", keywords: "חגיגה מסיבה party" },
      { char: "😢", keywords: "עצוב בכי sad cry" },
      { char: "😭", keywords: "בכי cry sob" },
      { char: "😡", keywords: "כועס angry" },
      { char: "😴", keywords: "ישן עייף sleep tired" },
      { char: "🤒", keywords: "חולה sick" },
      { char: "🙄", keywords: "עיניים eye roll" },
      { char: "😬", keywords: "מבוכה grimace" },
      { char: "🤯", keywords: "מופתע mind blown" },
      { char: "😱", keywords: "פחד scream" },
      { char: "🥺", keywords: "מתחנן pleading" },
    ],
  },
  {
    id: "gestures",
    label: "ידיים",
    icon: "👍",
    emoji: [
      { char: "👍", keywords: "אישור מעולה like thumbs up" },
      { char: "👎", keywords: "לא dislike thumbs down" },
      { char: "👌", keywords: "אוקיי ok perfect" },
      { char: "🙏", keywords: "תודה בבקשה thanks please pray" },
      { char: "👏", keywords: "מחיאות כפיים clap bravo" },
      { char: "🤝", keywords: "עסקה לחיצת יד deal handshake" },
      { char: "💪", keywords: "כוח חזק strong muscle" },
      { char: "✌️", keywords: "ניצחון victory peace" },
      { char: "🤞", keywords: "בהצלחה fingers crossed" },
      { char: "👋", keywords: "שלום להתראות hello wave bye" },
      { char: "☝️", keywords: "שים לב point up" },
      { char: "🫡", keywords: "הבנתי salute" },
    ],
  },
  {
    id: "business",
    label: "עסקים",
    icon: "📊",
    emoji: [
      { char: "✅", keywords: "בוצע אישור done check" },
      { char: "❌", keywords: "בוטל שגיאה cancel error x" },
      { char: "⚠️", keywords: "אזהרה warning" },
      { char: "❗", keywords: "חשוב important" },
      { char: "❓", keywords: "שאלה question" },
      { char: "📞", keywords: "טלפון שיחה phone call" },
      { char: "📱", keywords: "נייד mobile" },
      { char: "📧", keywords: "מייל email" },
      { char: "📅", keywords: "יומן פגישה calendar meeting" },
      { char: "⏰", keywords: "תזכורת שעה alarm reminder" },
      { char: "📎", keywords: "קובץ מצורף attachment clip" },
      { char: "📄", keywords: "מסמך document" },
      { char: "📊", keywords: "דוח גרף chart report" },
      { char: "💰", keywords: "כסף תשלום money payment" },
      { char: "💳", keywords: "אשראי card" },
      { char: "🧾", keywords: "חשבונית קבלה invoice receipt" },
      { char: "✍️", keywords: "חתימה sign signature" },
      { char: "📍", keywords: "מיקום כתובת location address" },
      { char: "🏢", keywords: "משרד חברה office company" },
      { char: "🔗", keywords: "קישור link" },
      { char: "🔒", keywords: "מאובטח lock secure" },
      { char: "💼", keywords: "עבודה תיק work briefcase" },
    ],
  },
  {
    id: "objects",
    label: "כללי",
    icon: "🎉",
    emoji: [
      { char: "🎉", keywords: "חגיגה מזל טוב congrats party" },
      { char: "🎁", keywords: "מתנה gift" },
      { char: "🔥", keywords: "מעולה חם fire hot" },
      { char: "⭐", keywords: "כוכב מועדף star favorite" },
      { char: "❤️", keywords: "לב אהבה heart love" },
      { char: "💯", keywords: "מאה אחוז hundred" },
      { char: "🚀", keywords: "מהיר שיגור rocket launch" },
      { char: "💡", keywords: "רעיון idea" },
      { char: "☕", keywords: "קפה פגישה coffee" },
      { char: "🍽️", keywords: "ארוחה food lunch" },
      { char: "🚗", keywords: "נסיעה רכב car drive" },
      { char: "✈️", keywords: "טיסה flight" },
      { char: "🏠", keywords: "בית home" },
      { char: "☀️", keywords: "בוקר טוב sun morning" },
      { char: "🌙", keywords: "לילה טוב moon night" },
      { char: "👨‍💻", keywords: "עבודה מחשב developer work" },
    ],
  },
];

export function EmojiPicker({
  onPick,
  onClose,
}: {
  onPick: (emoji: string) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = React.useState(GROUPS[0].id);
  const [query, setQuery] = React.useState("");
  const rootRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    function onDown(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) onClose();
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    // `mousedown` rather than `click`: the composer's own toggle button would
    // otherwise reopen the picker on the same gesture that closed it.
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const q = query.trim().toLowerCase();
  // Searching looks across every group — someone typing "תודה" should not have
  // to know the 🙏 lives under "ידיים".
  const shown = q
    ? GROUPS.flatMap((g) => g.emoji).filter(
        (e) => e.keywords.toLowerCase().includes(q) || e.char === q,
      )
    : (GROUPS.find((g) => g.id === tab) ?? GROUPS[0]).emoji;

  return (
    <div
      ref={rootRef}
      dir="rtl"
      role="dialog"
      aria-label="בחירת אימוג׳י"
      className="absolute bottom-full left-0 z-30 mb-2 w-[min(320px,calc(100vw-32px))] overflow-hidden rounded-2xl border border-[var(--color-border-soft)] bg-white shadow-[0_16px_48px_rgba(15,17,21,0.18)]"
    >
      <div className="border-b border-[var(--color-border-soft)] p-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="חיפוש אימוג׳י…"
          aria-label="חיפוש אימוג׳י"
          className="h-9 w-full rounded-xl border border-[var(--color-border-soft)] px-3 text-[13px] outline-none transition-colors focus:border-[var(--color-primary)]"
        />
      </div>

      {!q && (
        <div className="flex border-b border-[var(--color-border-soft)]">
          {GROUPS.map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => setTab(g.id)}
              aria-label={g.label}
              aria-pressed={tab === g.id}
              className={`flex-1 py-2 text-[17px] transition-colors ${
                tab === g.id
                  ? "bg-[var(--color-primary-bg)]"
                  : "hover:bg-[var(--color-bg-soft)]"
              }`}
            >
              {g.icon}
            </button>
          ))}
        </div>
      )}

      <div className="scrollbar-modern grid max-h-[200px] grid-cols-8 gap-0.5 overflow-y-auto p-2">
        {shown.length === 0 ? (
          <p className="col-span-8 py-6 text-center text-[12.5px] text-[var(--color-fg-muted)]">
            לא נמצאו תוצאות
          </p>
        ) : (
          shown.map((e) => (
            <button
              key={e.char}
              type="button"
              onClick={() => onPick(e.char)}
              title={e.char}
              className="grid h-9 place-items-center rounded-lg text-[19px] leading-none transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              {e.char}
            </button>
          ))
        )}
      </div>
    </div>
  );
}
