"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { CalendarIcon, MicIcon, SendIcon } from "@/components/icons";
import { DatePicker } from "@/components/ui/DatePicker";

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
  onSubmit: () => void;
  submitLabel?: string;
  disabled?: boolean;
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
  onSubmit,
  submitLabel = "הוספת תיעוד",
  disabled,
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

  return (
    <div
      dir="rtl"
      className="rounded-2xl border border-[var(--color-border-soft)] bg-[#F8F9FB] shadow-[0_2px_8px_rgba(15,17,21,0.06)]"
    >
      <textarea
        ref={areaRef}
        value={draft}
        onChange={(e) => onTextChange(e.target.value)}
        placeholder="הקלד עדכון חדש..."
        className="min-h-[88px] w-full resize-none bg-transparent px-4 pb-2 pt-4 text-right text-[14px] leading-relaxed text-[var(--color-fg)] outline-none placeholder:text-[#8E9AAF]"
      />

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
            aria-label="הקלטה קולית"
            className={iconBtnCls}
          >
            <MicIcon size={18} />
          </button>
          <button
            type="button"
            onClick={onSubmit}
            disabled={disabled || !draft.trim()}
            className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl bg-[#1C1C1C] px-4 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span>{submitLabel}</span>
            <SendIcon size={16} />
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
