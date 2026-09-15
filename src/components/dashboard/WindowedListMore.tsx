"use client";

/**
 * Spec 8 §21 — the tail of a windowed list (see lib/incremental-rows): says
 * how much is showing and mounts the next step. Scrolling near the end does
 * the same on its own; the button is there for keyboard users and for when
 * the list doesn't scroll.
 */

const fmt = (n: number) => n.toLocaleString("he-IL");

/** Table row spanning every column. */
export function MoreRowsRow({
  colSpan,
  shown,
  total,
  onMore,
}: {
  colSpan: number;
  shown: number;
  total: number;
  onMore: () => void;
}) {
  return (
    <tr className="bg-[var(--color-bg-soft)]/40">
      <td
        colSpan={colSpan}
        className="border border-[var(--color-border)] px-4 py-2.5 text-right"
      >
        <span className="sticky right-4 inline-flex flex-wrap items-center gap-3 text-[13px] text-[var(--color-fg-muted)]">
          <span>
            מוצגות {fmt(shown)} מתוך {fmt(total)} שורות
          </span>
          <button
            type="button"
            onClick={onMore}
            className="font-semibold text-[var(--color-primary-strong)] underline underline-offset-2"
          >
            הצג עוד
          </button>
        </span>
      </td>
    </tr>
  );
}

/** Button at the bottom of a kanban column. */
export function MoreCardsButton({
  hidden,
  onMore,
}: {
  /** Cards not yet shown. */
  hidden: number;
  onMore: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onMore}
      className="rounded-xl border border-[var(--color-border-soft)] bg-[var(--color-bg-soft)] py-2 text-[12px] font-semibold text-[var(--color-fg-muted)] transition-colors hover:bg-white hover:text-[var(--color-fg)]"
    >
      הצג עוד ({fmt(hidden)})
    </button>
  );
}
