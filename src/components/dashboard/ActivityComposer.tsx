"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { CalendarIcon, MicIcon, SendIcon } from "@/components/icons";
import { DatePicker } from "@/components/ui/DatePicker";
import { ButtonSpinner } from "@/components/ui/Spinner";
import {
  renderActivityBody,
  type MentionClickHandlers,
} from "@/lib/render-mentions";

// --------------------------------------------------------------------------
// Web Speech API typings — `SpeechRecognition` isn't in lib.dom yet, so we
// declare just enough of the surface to use it. Both names (`webkit-` and
// the unprefixed standard one) are looked up at runtime; the prefixed form
// is what Chromium / Edge / Safari actually ship today.
// --------------------------------------------------------------------------
type SpeechRecognitionAlternative = { transcript: string; confidence: number };
type SpeechRecognitionResult = {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternative;
};
type SpeechRecognitionResultList = {
  length: number;
  [index: number]: SpeechRecognitionResult;
};
type SpeechRecognitionEvent = {
  resultIndex: number;
  results: SpeechRecognitionResultList;
};
type SpeechRecognitionErrorEvent = { error: string; message?: string };
type SpeechRecognitionInstance = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SpeechRecognitionEvent) => void) | null;
  onerror: ((e: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** 3×5 grid — order matches design (row-major, RTL grid flow). */
const ACTIVITY_EMOJIS = [
  "💪",
  "👋",
  "🙏",
  "⚠️",
  "💡",
  "❤️",
  "🎉",
  "👍",
  "😊",
  "😀",
  "📅",
  "📧",
  "📞",
  "✅",
  "🔥",
] as const;

export type MentionOption = { id: string; label: string; kind: string };

type Props = {
  draft: string;
  onDraftChange: (v: string) => void;
  occurredAt: string;
  onOccurredAtChange: (iso: string) => void;
  mentionOptions?: MentionOption[];
  /** Click handlers for the mention pills rendered in the composer's
   *  mirror layer. Pass the same handlers the drawer's activity-body
   *  uses so clicks behave consistently between editing and viewing. */
  mentionHandlers?: MentionClickHandlers;
  onSubmit: () => void;
  submitLabel?: string;
  disabled?: boolean;
  /** When true, the submit button replaces its content with a spinner
   *  (no text, no icon) and is force-disabled. Parents that don't
   *  pass this still get the legacy behavior — button stays enabled
   *  unless `disabled` is true. */
  submitting?: boolean;
  onAttach?: (files: FileList) => void;
};

function formatActivityDatetime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function isoToDateAndTime(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return {
      date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
      time: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
    };
  }
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

function dateTimeToIso(date: string, time: string): string {
  const d = new Date(`${date}T${time}`);
  if (Number.isNaN(d.getTime())) return new Date().toISOString();
  return d.toISOString();
}

const iconBtnCls =
  "grid h-9 w-9 shrink-0 place-items-center rounded-lg text-[#8E9AAF] transition-colors hover:bg-white hover:text-[var(--color-fg-muted)]";

const iconBtnActiveCls =
  "grid h-9 w-9 shrink-0 place-items-center rounded-xl border-2 border-[var(--color-fg)] bg-white text-[var(--color-fg)] shadow-[0_2px_8px_rgba(15,17,21,0.1)]";

const EMOJI_PANEL_W = 208;
const EMOJI_GAP_PX = 4;

function EmojiPickerPortal({
  anchorRect,
  onPick,
  menuRef,
}: {
  anchorRect: DOMRect;
  onPick: (emoji: string) => void;
  menuRef: React.RefObject<HTMLDivElement | null>;
}) {
  const margin = 8;
  const [placeBelow, setPlaceBelow] = React.useState(false);

  let left = anchorRect.left + anchorRect.width / 2 - EMOJI_PANEL_W / 2;
  left = Math.max(margin, Math.min(left, window.innerWidth - EMOJI_PANEL_W - margin));

  React.useLayoutEffect(() => {
    const h = menuRef.current?.offsetHeight ?? 0;
    setPlaceBelow(anchorRect.top < h + EMOJI_GAP_PX + margin);
  }, [anchorRect.top, anchorRect.left, anchorRect.bottom, menuRef]);

  const style: React.CSSProperties = placeBelow
    ? { top: anchorRect.bottom + EMOJI_GAP_PX, left, width: EMOJI_PANEL_W }
    : {
        bottom: window.innerHeight - anchorRect.top + EMOJI_GAP_PX,
        left,
        width: EMOJI_PANEL_W,
      };

  return createPortal(
    <div
      ref={menuRef}
      role="listbox"
      aria-label="בחירת אימוג'י"
      style={style}
      className="dialog-anim-card fixed z-[120] rounded-2xl border border-[var(--color-border-soft)] bg-white p-2 shadow-[0_12px_40px_rgba(15,17,21,0.16)]"
    >
      <div dir="ltr" className="grid grid-cols-5 gap-1">
        {ACTIVITY_EMOJIS.map((e) => (
          <button
            key={e}
            type="button"
            role="option"
            className="grid h-9 w-9 place-items-center rounded-lg text-[20px] leading-none transition-colors hover:bg-[var(--color-bg-soft)]"
            onClick={() => onPick(e)}
          >
            {e}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}

export function ActivityComposer({
  draft,
  onDraftChange,
  occurredAt,
  onOccurredAtChange,
  mentionOptions = [],
  mentionHandlers,
  onSubmit,
  submitLabel = "הוספת תיעוד",
  disabled,
  submitting = false,
  onAttach,
}: Props) {
  const [emojiOpen, setEmojiOpen] = React.useState(false);
  const [emojiAnchor, setEmojiAnchor] = React.useState<DOMRect | null>(null);
  const [mentionOpen, setMentionOpen] = React.useState(false);
  const [mentionQ, setMentionQ] = React.useState("");
  const [datePickerOpen, setDatePickerOpen] = React.useState(false);
  const [dateAnchor, setDateAnchor] = React.useState<DOMRect | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const dateTriggerRef = React.useRef<HTMLButtonElement>(null);
  const emojiTriggerRef = React.useRef<HTMLButtonElement>(null);
  const emojiMenuRef = React.useRef<HTMLDivElement>(null);
  const areaRef = React.useRef<HTMLTextAreaElement>(null);

  const { date: activityDate, time: activityTime } = isoToDateAndTime(occurredAt);
  const datetimeLabel = formatActivityDatetime(occurredAt);

  const filteredMentions = mentionOptions.filter((m) =>
    m.label.includes(mentionQ),
  );

  const insertAtCursor = (text: string) => {
    const el = areaRef.current;
    if (!el) {
      onDraftChange(draft + text);
      return;
    }
    const start = el.selectionStart ?? draft.length;
    const end = el.selectionEnd ?? draft.length;
    const next = draft.slice(0, start) + text + draft.slice(end);
    onDraftChange(next);
  };

  const onTextChange = (value: string) => {
    onDraftChange(value);
    const at = value.lastIndexOf("@");
    if (at >= 0 && (at === 0 || /\s/.test(value[at - 1] ?? ""))) {
      const q = value.slice(at + 1);
      if (!q.includes(" ") && mentionOptions.length > 0) {
        setMentionQ(q);
        setMentionOpen(true);
        return;
      }
    }
    setMentionOpen(false);
  };

  const openMentionPicker = () => {
    const el = areaRef.current;
    const start = el?.selectionStart ?? draft.length;
    const next = `${draft.slice(0, start)}@${draft.slice(start)}`;
    onDraftChange(next);
    setMentionQ("");
    setMentionOpen(true);
    setEmojiOpen(false);
    setDatePickerOpen(false);
    areaRef.current?.focus();
  };

  const pickEmoji = (e: string) => {
    insertAtCursor(e);
    setEmojiOpen(false);
    areaRef.current?.focus();
  };

  const toggleEmoji = () => {
    if (emojiOpen) {
      setEmojiOpen(false);
      return;
    }
    setEmojiAnchor(emojiTriggerRef.current?.getBoundingClientRect() ?? null);
    setEmojiOpen(true);
    setDatePickerOpen(false);
  };

  React.useEffect(() => {
    if (!emojiOpen) return;
    const onPointer = (ev: MouseEvent) => {
      const t = ev.target as Node;
      if (
        !emojiTriggerRef.current?.contains(t) &&
        !emojiMenuRef.current?.contains(t)
      ) {
        setEmojiOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setEmojiOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [emojiOpen]);

  // --------------------------------------------------------------------------
  // Voice dictation. Uses Web Speech API (Chrome / Edge / Safari) — first
  // click starts a Hebrew-locale recognition session, second click stops it.
  // Final transcripts are appended to the draft as they come back; interim
  // text isn't inserted (it would churn the textarea on every word). The
  // base used for appends is captured on session start so multiple final
  // results don't compound off a stale draft snapshot.
  // --------------------------------------------------------------------------
  const [listening, setListening] = React.useState(false);
  const recognitionRef = React.useRef<SpeechRecognitionInstance | null>(null);
  const draftBaseRef = React.useRef("");
  const draftRef = React.useRef(draft);
  React.useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  const stopDictation = React.useCallback(() => {
    const r = recognitionRef.current;
    if (r) {
      try {
        r.stop();
      } catch {
        /* no-op: stopping an already-stopped session throws on some impls */
      }
    }
    setListening(false);
  }, []);

  const startDictation = React.useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      alert(
        "הדפדפן הזה לא תומך בהקלטה קולית. נסה ב-Chrome, Edge או Safari.",
      );
      return;
    }
    const rec = new Ctor();
    rec.lang = "he-IL";
    rec.continuous = true;
    rec.interimResults = true;

    // Anchor the appends to whatever was in the textarea when recording
    // started, so multiple final-result events don't keep re-reading a
    // growing draft and compounding the captured text.
    const base = draftRef.current;
    draftBaseRef.current = base;
    let finalSoFar = "";

    rec.onresult = (e) => {
      let chunk = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) chunk += r[0]?.transcript ?? "";
      }
      if (!chunk) return;
      finalSoFar += chunk;
      const joiner = base && !/\s$/.test(base) ? " " : "";
      onDraftChange(`${base}${joiner}${finalSoFar.trim()}`);
    };
    rec.onerror = (ev) => {
      // `aborted` and `no-speech` fire on normal end-of-session — silent.
      if (ev.error !== "aborted" && ev.error !== "no-speech") {
        const msg =
          ev.error === "not-allowed"
            ? "הגישה למיקרופון נחסמה. הפעל הרשאת מיקרופון בדפדפן."
            : "ההקלטה נכשלה. נסה שוב.";
        alert(msg);
      }
      setListening(false);
    };
    rec.onend = () => setListening(false);

    try {
      rec.start();
      recognitionRef.current = rec;
      setListening(true);
    } catch {
      setListening(false);
    }
  }, [onDraftChange]);

  const toggleDictation = () => {
    if (listening) stopDictation();
    else startDictation();
  };

  React.useEffect(() => {
    // Tear down any active session if the composer is removed mid-recording
    // (e.g. drawer closed while the mic is hot) so the OS mic indicator
    // releases. abort() is preferred over stop() — it skips delivering any
    // queued final result we'd no longer apply.
    return () => {
      const r = recognitionRef.current;
      if (!r) return;
      try {
        r.abort();
      } catch {
        /* no-op */
      }
      recognitionRef.current = null;
    };
  }, []);

  return (
    <div
      dir="rtl"
      className="rounded-2xl border border-[var(--color-border-soft)] bg-[#F8F9FB] shadow-[0_2px_8px_rgba(15,17,21,0.06)]"
    >
      {/* Textarea + mirror overlay. The textarea is the source of truth
          for the draft text and the caret; the mirror div above it
          renders the same text but with @-mention pills styled like the
          saved-activity body. Pills inside the mirror are real <Link>s
          (`pointer-events: auto` by default), so clicking a mention
          navigates to its entity drawer. The mirror itself has
          `pointer-events: none` so all clicks on the *background* text
          still position the caret in the underlying textarea, keeping
          typing behavior intact. The textarea's own text is made
          transparent (caret-color preserves the cursor) so the two
          layers don't double-render the same characters. */}
      <div className="relative">
        {/* Source order: textarea first, mirror second. Both are
            positioned, so the later element paints on top — putting the
            mirror above the textarea in stacking. With
            `pointer-events-none` on the mirror, background text passes
            clicks through to the textarea below; `pointer-events-auto`
            on individual mention pills means clicks on a pill land on
            its <Link> and navigate. */}
        <textarea
          ref={areaRef}
          value={draft}
          onChange={(e) => onTextChange(e.target.value)}
          placeholder="הקלד עדכון חדש..."
          className="relative z-0 block min-h-[88px] w-full resize-none bg-transparent px-4 pb-2 pt-4 text-right text-[14px] leading-relaxed text-transparent caret-[var(--color-fg)] outline-none placeholder:text-[#8E9AAF]"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-10 whitespace-pre-wrap break-words px-4 pb-2 pt-4 text-right text-[14px] leading-relaxed text-[var(--color-fg)]"
        >
          {/* Re-enable pointer events on the actual mention pill —
              `<a>` when the renderer falls back to a Link (no handler
              supplied) and `<button>` when a handler is wired (the
              normal case across the four drawers). The surrounding
              mirror keeps `pointer-events-none` so plain-text clicks
              still pass through to the textarea below. */}
          <span className="[&_a]:pointer-events-auto [&_button]:pointer-events-auto">
            {renderActivityBody(draft, mentionOptions, mentionHandlers)}
          </span>
          {"​"}
        </div>
      </div>

      {mentionOpen && mentionOptions.length > 0 && (
        <ul className="mx-3 mb-2 max-h-40 overflow-y-auto rounded-xl border border-[var(--color-border-soft)] bg-white py-1 text-right text-[13px] shadow-[0_8px_24px_rgba(15,17,21,0.1)]">
          {filteredMentions.length === 0 && (
            <li className="px-3 py-2 text-[12px] text-[var(--color-fg-muted)]">
              לא נמצאו תוצאות
            </li>
          )}
          {filteredMentions.slice(0, 12).map((m) => (
            <li key={m.id}>
              <button
                type="button"
                className="w-full px-3 py-1.5 text-right transition-colors hover:bg-[var(--color-bg-soft)]"
                onClick={() => {
                  const at = draft.lastIndexOf("@");
                  const base = at >= 0 ? draft.slice(0, at) : draft;
                  onDraftChange(`${base}@${m.label} `);
                  setMentionOpen(false);
                }}
              >
                <span className="text-[var(--color-fg-muted)]">{m.kind}</span>{" "}
                {m.label}
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="relative flex items-center justify-between gap-2 overflow-visible border-t border-[var(--color-border-soft)] px-3 py-2.5">
        {/* Utility icons — RTL: paperclip | @ | emoji (left → right) */}
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label="צרף קובץ"
            onClick={() => fileRef.current?.click()}
            className={iconBtnCls}
          >
            <PaperclipGlyph />
          </button>
          <input
            ref={fileRef}
            type="file"
            className="hidden"
            multiple
            onChange={(e) => {
              if (e.target.files?.length) {
                if (onAttach) onAttach(e.target.files);
                else {
                  const names = Array.from(e.target.files)
                    .map((f) => f.name)
                    .join(", ");
                  insertAtCursor(`\n📎 ${names}\n`);
                }
              }
              e.target.value = "";
            }}
          />

          <button
            type="button"
            aria-label="אזכור"
            onClick={openMentionPicker}
            className={iconBtnCls}
          >
            <AtGlyph />
          </button>

          <button
            ref={emojiTriggerRef}
            type="button"
            aria-label="אימוג'י"
            aria-expanded={emojiOpen}
            onClick={toggleEmoji}
            className={emojiOpen ? iconBtnActiveCls : iconBtnCls}
          >
            <SmileGlyph />
          </button>
          {emojiOpen && emojiAnchor && (
            <EmojiPickerPortal
              anchorRect={emojiAnchor}
              onPick={pickEmoji}
              menuRef={emojiMenuRef}
            />
          )}
        </div>

        {/* Date — center */}
        <button
          ref={dateTriggerRef}
          type="button"
          onClick={() => {
            if (datePickerOpen) return;
            setDateAnchor(
              dateTriggerRef.current?.getBoundingClientRect() ?? null,
            );
            setDatePickerOpen(true);
            setEmojiOpen(false);
            setMentionOpen(false);
          }}
          className={[
            "relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border bg-white px-3.5 text-[12px] transition-colors",
            datePickerOpen
              ? "border-[var(--color-primary)] text-[var(--color-fg)] shadow-[0_0_0_2px_rgba(91,127,255,0.2)]"
              : "border-[var(--color-border-soft)] text-[#8E9AAF] shadow-[0_1px_4px_rgba(15,17,21,0.08)] hover:border-[var(--color-border)] hover:text-[var(--color-fg-muted)]",
          ].join(" ")}
          aria-label="תאריך ושעה"
          aria-expanded={datePickerOpen}
        >
          <span
            dir="ltr"
            className="pointer-events-none whitespace-nowrap tabular-nums text-[13px] font-medium"
          >
            {datetimeLabel}
          </span>
          <CalendarIcon size={14} className="pointer-events-none shrink-0" />
        </button>
        {datePickerOpen && (
          <DatePicker
            value={activityDate}
            time={activityTime}
            anchorRect={dateAnchor}
            onChange={(d, t) => {
              const nextDate = d ?? activityDate;
              const nextTime = t ?? activityTime;
              onOccurredAtChange(dateTimeToIso(nextDate, nextTime));
            }}
            onClose={() => setDatePickerOpen(false)}
          />
        )}

        {/* Submit + mic — inline-end (left in RTL) */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            aria-label={listening ? "עצור הקלטה" : "הקלטה קולית"}
            aria-pressed={listening}
            onClick={toggleDictation}
            className={
              listening
                ? "grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#FEE2E2] text-[#DC2626] shadow-[0_0_0_3px_rgba(220,38,38,0.18)] transition-colors animate-pulse"
                : iconBtnCls
            }
          >
            <MicIcon size={18} />
          </button>
          <button
            type="button"
            onClick={onSubmit}
            disabled={disabled || submitting || !draft.trim()}
            aria-busy={submitting || undefined}
            className="relative inline-flex h-10 shrink-0 items-center gap-2 rounded-xl bg-[#1C1C1C] px-4 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span
              className={[
                "inline-flex items-center gap-2",
                submitting ? "invisible" : "",
              ].join(" ")}
            >
              <span>{submitLabel}</span>
              <SendIcon size={16} />
            </span>
            <ButtonSpinner loading={submitting} />
          </button>
        </div>
      </div>
    </div>
  );
}

function SmileGlyph() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M8 14s1.5 2 4 2 4-2 4-2" />
      <line x1="9" y1="9" x2="9.01" y2="9" />
      <line x1="15" y1="9" x2="15.01" y2="9" />
    </svg>
  );
}

function AtGlyph() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.92 7.94" />
    </svg>
  );
}

function PaperclipGlyph() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
    </svg>
  );
}
