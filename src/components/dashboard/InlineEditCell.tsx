"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { DatePicker } from "@/components/ui/DatePicker";

export type EditKind =
  | "text"
  | "number"
  | "tel"
  | "date"
  | "datetime"
  | "select";

export type EditOption = { value: string; label: string };

const EDITOR_CLS =
  "h-9 w-full rounded-[8px] bg-white px-2 text-[14px] text-[var(--color-fg)] outline-none ring-2 ring-[var(--color-primary)]";

/**
 * Styled single-select editor that auto-opens its menu on mount (so a single
 * click on the cell both enters edit mode and opens the list). The menu is
 * portal-anchored to escape the table's scroll overflow and matches the app's
 * `Dropdown` look. Picking an option commits; clicking away / Escape cancels.
 */
function SelectEditor({
  initial,
  options,
  dir,
  onCommit,
  onCancel,
}: {
  initial: string;
  options: EditOption[];
  dir?: "ltr" | "rtl";
  onCommit: (value: string) => void;
  onCancel: () => void;
}) {
  const anchorRef = React.useRef<HTMLButtonElement | null>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const doneRef = React.useRef(false);

  const commit = (v: string) => {
    if (doneRef.current) return;
    doneRef.current = true;
    onCommit(v);
  };
  const cancel = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onCancel();
  };

  // Measure the trigger as soon as it mounts (ref callback — no effect needed).
  const measure = React.useCallback((el: HTMLButtonElement | null) => {
    anchorRef.current = el;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setCoords({
      top: r.bottom + 4,
      left: r.left,
      width: Math.max(r.width, 180),
    });
  }, []);

  React.useEffect(() => {
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!menuRef.current?.contains(t) && !anchorRef.current?.contains(t)) {
        cancel();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancel();
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", cancel, true);
    window.addEventListener("resize", cancel);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", cancel, true);
      window.removeEventListener("resize", cancel);
    };
    // Listeners are stable for this editor's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const current = options.find((o) => o.value === initial);

  return (
    <>
      <button
        ref={measure}
        type="button"
        dir={dir}
        onClick={() => cancel()}
        className="flex h-9 w-full items-center justify-between gap-2 rounded-[8px] bg-white px-2.5 text-[14px] text-[var(--color-fg)] outline-none ring-2 ring-[var(--color-primary)]"
      >
        <span className="truncate">{current?.label ?? initial}</span>
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="shrink-0 rotate-180 text-[var(--color-fg-muted)]"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {coords &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            dir={dir ?? "rtl"}
            style={{ top: coords.top, left: coords.left, minWidth: coords.width }}
            className="dialog-anim-card fixed z-[120] max-h-[280px] overflow-auto rounded-2xl bg-white py-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            {options.map((o) => {
              const active = o.value === initial;
              return (
                <button
                  key={o.value}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => commit(o.value)}
                  className={[
                    "flex w-full items-center justify-between gap-3 px-4 py-2.5 text-right text-[14px] transition-colors hover:bg-[var(--color-bg-soft)]",
                    active
                      ? "font-semibold text-[var(--color-primary-strong)]"
                      : "text-[var(--color-fg)]",
                  ].join(" ")}
                >
                  <span>{o.label}</span>
                  {active && (
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                  )}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}

/** "yyyy-mm-dd" -> "dd/mm/yyyy" (with optional " HH:MM") for the trigger label. */
function fmtDateTrigger(iso: string, time?: string): string {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return time ? `${d}/${m}/${y} ${time}` : `${d}/${m}/${y}`;
}

/**
 * Date / datetime editor that opens the app's modern DatePicker popover anchored
 * to the cell (instead of the native browser date input). For a date-only cell,
 * picking a day commits immediately; for datetime, edits are gathered and
 * committed when the popover closes.
 */
function PopoverDateEditor({
  initial,
  withTime,
  onCommit,
}: {
  initial: string;
  withTime: boolean;
  onCommit: (value: string) => void;
}) {
  const parsed = React.useMemo(() => {
    const [d, t] = initial ? initial.split("T") : ["", ""];
    return { iso: d || null, time: (t || "09:00").slice(0, 5), hasTime: !!t };
  }, [initial]);

  // Start with the clock on if the column is a datetime one OR the existing
  // value already carries a time.
  const startWithTime = withTime || parsed.hasTime;
  const [iso, setIso] = React.useState<string | null>(parsed.iso);
  const [time, setTime] = React.useState(parsed.time);
  const [timeOn, setTimeOn] = React.useState(startWithTime);
  const [rect, setRect] = React.useState<DOMRect | null>(null);
  const doneRef = React.useRef(false);

  const measure = (el: HTMLButtonElement | null) => {
    if (el && !rect) setRect(el.getBoundingClientRect());
  };

  const finish = (commitIso: string | null, commitTime: string | null) => {
    if (doneRef.current) return;
    doneRef.current = true;
    if (!commitIso) onCommit("");
    else onCommit(commitTime ? `${commitIso}T${commitTime}` : commitIso);
  };

  return (
    <>
      <button
        ref={measure}
        type="button"
        className="h-9 w-full rounded-[8px] bg-white px-2 text-center text-[14px] tabular-nums text-[var(--color-fg)] outline-none ring-2 ring-[var(--color-primary)]"
      >
        {iso ? fmtDateTrigger(iso, timeOn ? time : undefined) : "—"}
      </button>
      <DatePicker
        value={iso}
        time={time}
        initialWithTime={startWithTime}
        anchorRect={rect}
        onChange={(d, t) => {
          const on = t != null;
          setIso(d);
          setTimeOn(on);
          if (t) setTime(t);
          // Clock off: an actual day pick commits & closes immediately. With the
          // clock on we keep the popover open so the time can be set too.
          if (!on && d && d !== iso) finish(d, null);
        }}
        onClose={() => finish(iso, timeOn ? time : null)}
      />
    </>
  );
}

function CellEditor({
  initial,
  kind,
  options,
  dir,
  placeholder,
  onCommit,
  onCancel,
}: {
  initial: string;
  kind: EditKind;
  options?: EditOption[];
  dir?: "ltr" | "rtl";
  placeholder?: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = React.useState(initial);
  // Commit/cancel must fire at most once: pressing Escape (cancel) can be
  // followed by a blur (commit) as the editor unmounts, which would otherwise
  // re-apply the value the user just discarded.
  const doneRef = React.useRef(false);
  const commit = (value: string) => {
    if (doneRef.current) return;
    doneRef.current = true;
    onCommit(value);
  };
  const cancel = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onCancel();
  };

  if (kind === "select") {
    return (
      <SelectEditor
        initial={initial}
        options={options ?? []}
        dir={dir}
        onCommit={onCommit}
        onCancel={onCancel}
      />
    );
  }

  if (kind === "date" || kind === "datetime") {
    return (
      <PopoverDateEditor
        initial={initial}
        withTime={kind === "datetime"}
        onCommit={onCommit}
      />
    );
  }

  const type = kind === "number" ? "number" : "text";
  const inputMode =
    kind === "tel" ? "tel" : kind === "number" ? "decimal" : undefined;

  return (
    <input
      autoFocus
      type={type}
      inputMode={inputMode}
      dir={dir}
      value={draft}
      placeholder={placeholder}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) =>
        // Phone: keep only digits and phone punctuation (+, spaces, -, ()).
        setDraft(
          kind === "tel"
            ? e.target.value.replace(/[^\d+()\-\s]/g, "")
            : e.target.value,
        )
      }
      onBlur={() => commit(draft)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit(draft);
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancel();
        }
      }}
      className={EDITOR_CLS}
    />
  );
}

/**
 * Renders a table cell's content that switches between a read-only display and
 * an in-place editor. Clicking the display (outside any nested link/button)
 * starts editing; Enter / blur commits, Escape cancels. `select` editors commit
 * immediately on change.
 */
export function InlineEditCell({
  editing,
  editable = true,
  display,
  value,
  kind,
  options,
  dir,
  placeholder,
  onStart,
  onCommit,
  onCancel,
}: {
  editing: boolean;
  editable?: boolean;
  display: React.ReactNode;
  value: string;
  kind: EditKind;
  options?: EditOption[];
  dir?: "ltr" | "rtl";
  placeholder?: string;
  onStart: () => void;
  onCommit: (value: string) => void;
  onCancel: () => void;
}) {
  if (editing) {
    // Keep the normal display in flow but invisible so the cell holds its exact
    // width, then overlay the editor absolutely on top. This way the auto-layout
    // table's column width is identical whether or not the cell is being edited
    // (a native <input>/<select>'s intrinsic width never affects sizing).
    return (
      <>
        <span className="invisible" aria-hidden="true">
          {display}
        </span>
        <span className="absolute inset-0 z-10 flex items-center px-1">
          <CellEditor
            initial={value}
            kind={kind}
            options={options}
            dir={dir}
            placeholder={placeholder}
            onCommit={onCommit}
            onCancel={onCancel}
          />
        </span>
      </>
    );
  }

  if (!editable) return <>{display}</>;

  return (
    <div
      className="w-full cursor-text"
      onClick={(e) => {
        // Let nested links/buttons (mail, tel, WhatsApp) handle their own click.
        if ((e.target as HTMLElement).closest("a, button")) return;
        onStart();
      }}
    >
      {display}
    </div>
  );
}
