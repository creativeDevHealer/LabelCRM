"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { DatePickerField } from "@/components/ui/DatePickerField";
import { isWithinDatePicker } from "@/components/ui/DatePicker";
import { formatRangePill } from "@/lib/dates/range-pill";
import {
  EMPTY_DRAFT,
  stageCustomRange,
  type RangeDraft,
} from "@/lib/dates/custom-range";
import type { DateRange, DateRangeKey } from "@/lib/superadmin/types";

/**
 * §9 — the dashboard's global date filter.
 *
 * Deliberately the SAME control the CRM dashboard uses (DashboardView →
 * DateRangePicker): a compact pill showing the active range, opening a popover
 * with quick presets above a custom from/to section. §1 asks the console to
 * reuse the existing Label UI, and a filter bar of seven loose chips did not
 * match anything else in the product.
 *
 * Dates go through `DatePickerField` — the project-wide Hebrew/RTL popover
 * calendar — rather than `<input type="date">`, which renders the browser's own
 * US-formatted control with a chevron on the wrong side under RTL.
 *
 * Selection is written to the URL so the whole page re-renders server-side with
 * the new range; every metric responds without holding its own copy.
 */

/** Short labels for the two-column grid — RANGE_LABEL's full strings
 *  ("30 ימים אחרונים") wrap onto three lines in a 150px cell. */
const PRESETS: { key: DateRangeKey; label: string }[] = [
  { key: "today", label: "היום" },
  { key: "last7", label: "7 ימים" },
  { key: "last30", label: "30 ימים" },
  { key: "this_month", label: "החודש" },
  { key: "prev_month", label: "חודש קודם" },
  { key: "this_quarter", label: "רבעון נוכחי" },
  // Client request (2026-08-14) — the long views. Ordered last so the grid
  // still reads shortest-to-longest down the two columns.
  { key: "this_year", label: "השנה" },
  { key: "last12m", label: "12 חודשים" },
  { key: "last3y", label: "3 שנים" },
  // §9 lists "טווח מותאם אישית" as one of the range OPTIONS, so it belongs in
  // the grid with the rest rather than as a section that is permanently open
  // below them. Shortened from RANGE_LABEL's full string, which wraps to three
  // lines in a 150px cell. Unlike its neighbours this one opens the two date
  // fields instead of navigating — there is nothing to navigate to yet.
  { key: "custom", label: "מותאם אישית" },
];


export function AdminDateFilter({ range }: { range: DateRange }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const wrapperRef = React.useRef<HTMLDivElement>(null);

  // Custom dates are staged locally and only applied once BOTH ends are set —
  // navigating on the first pick would fire a query for a half-defined range
  // and stamp a nonsense window into the URL.
  const [draft, setDraft] = React.useState<{ from: string; to: string }>({
    from: range.from,
    to: range.to,
  });
  React.useEffect(() => {
    setDraft({ from: range.from, to: range.to });
  }, [range.from, range.to]);

  // Whether the from/to fields are showing. Follows the active range so that
  // reopening the picker on a custom range lands back on the dates that
  // produced it, rather than hiding them behind another click.
  const [showCustom, setShowCustom] = React.useState(range.key === "custom");
  React.useEffect(() => {
    if (range.key === "custom") setShowCustom(true);
  }, [range.key]);

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      // The calendar is portalled to document.body, so it is not a descendant
      // of this wrapper — without this check, clicking a day closed the whole
      // popover and the range could never be set.
      if (isWithinDatePicker(e.target)) return;
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const push = (next: Record<string, string | undefined>) => {
    const q = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(next)) {
      if (v === undefined) q.delete(k);
      else q.set(k, v);
    }
    startTransition(() => router.push(`${pathname}?${q.toString()}`));
  };

  const selectPreset = (key: DateRangeKey) => {
    // "Custom" names a range the user has not defined yet, so it reveals the
    // date fields and keeps the popover open. Navigating here would apply
    // whatever `resolveRange` falls back to — a silent jump to a window nobody
    // asked for. The URL changes once both dates are set, in `setCustom`.
    if (key === "custom") {
      setShowCustom(true);
      // Start both fields EMPTY. Seeding them from the outgoing preset looked
      // helpful but broke the whole interaction: `setCustom` applies as soon as
      // both ends are non-empty, so with the preset's dates already in place
      // the very first date the user touched navigated immediately — pairing
      // their new start with the old preset's end, a window they never chose.
      // Blank means the range applies only when the user has picked both.
      setDraft(EMPTY_DRAFT);
      return;
    }
    setShowCustom(false);
    setOpen(false);
    push({ range: key, from: undefined, to: undefined });
  };

  const setCustom = (patch: Partial<RangeDraft>) => {
    const { draft: next, apply } = stageCustomRange(draft, patch);
    setDraft(next);
    if (apply) push({ range: "custom", from: apply.from, to: apply.to });
  };

  return (
    <div ref={wrapperRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label="בחירת טווח תאריכים"
        className="inline-flex h-11 items-center gap-2 rounded-2xl border border-[var(--color-border)] bg-white px-4 text-[13.5px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
      >
        <CalGlyph />
        <span dir="ltr" className="font-mono text-[12.5px]" translate="no">
          {formatRangePill(range.from, range.to)}
        </span>
        {pending && (
          <span
            aria-label="טוען"
            className="h-3 w-3 animate-spin rounded-full border-2 border-[var(--color-primary)] border-t-transparent"
          />
        )}
      </button>

      {open && (
        <div
          dir="rtl"
          className="dialog-anim-card absolute left-0 top-full z-40 mt-2 w-[min(320px,calc(100vw-2rem))] overflow-hidden rounded-2xl bg-white shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
        >
          <div className="p-3">
            <p className="mb-2 text-[11.5px] font-semibold text-[var(--color-fg-muted)]">
              טווחים מהירים
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {PRESETS.map((p) => {
                const active = range.key === p.key;
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => selectPreset(p.key)}
                    className={[
                      "rounded-lg px-3 py-2 text-[12.5px] font-semibold transition-colors",
                      active
                        ? "bg-[var(--color-primary)] text-white"
                        : "bg-[var(--color-bg-soft)] text-[var(--color-fg)] hover:bg-[var(--color-border-soft)]",
                    ].join(" ")}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          {showCustom && (
          <div className="border-t border-[var(--color-border-soft)] p-3">
            <p className="mb-2 text-[11.5px] font-semibold text-[var(--color-fg-muted)]">
              טווח מותאם
            </p>
            <div className="flex items-center gap-2">
              <div className="flex flex-1 flex-col gap-1">
                <span className="text-[11px] text-[var(--color-fg-muted)]">
                  מתחילת
                </span>
                <DatePickerField
                  value={draft.from || null}
                  onChange={(iso) => setCustom({ from: iso ?? "" })}
                  hideTimeToggle
                  placeholder="בחר תאריך"
                  ariaLabel="מתאריך"
                />
              </div>
              <div className="flex flex-1 flex-col gap-1">
                <span className="text-[11px] text-[var(--color-fg-muted)]">
                  עד
                </span>
                <DatePickerField
                  value={draft.to || null}
                  onChange={(iso) => setCustom({ to: iso ?? "" })}
                  hideTimeToggle
                  placeholder="בחר תאריך"
                  ariaLabel="עד תאריך"
                />
              </div>
            </div>
          </div>
          )}
        </div>
      )}
    </div>
  );
}

function CalGlyph() {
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
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  );
}
