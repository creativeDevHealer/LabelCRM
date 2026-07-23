"use client";

import * as React from "react";

/**
 * Highlights a whole comparison-table row on hover.
 *
 * The table is built as three independent columns rather than real table rows,
 * so a cell in one column has no CSS relationship to the cells beside it and
 * `:hover` can only ever light up the one cell. This tags every element sharing
 * the hovered `data-row` value instead, styled by `.row-hot` in globals.css.
 *
 * Delegated from the container so it costs two listeners regardless of row
 * count, and driven by pointer events so it simply never fires on touch.
 */
export function RowHighlight({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const root = ref.current;
    if (!root) return;

    let active: string | null = null;
    const apply = (row: string | null) => {
      if (row === active) return;
      active = row;
      for (const cell of root.querySelectorAll<HTMLElement>("[data-row]")) {
        cell.classList.toggle("row-hot", cell.dataset.row === row);
      }
    };

    const onMove = (e: PointerEvent) => {
      const cell = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-row]");
      apply(cell?.dataset.row ?? null);
    };
    const onLeave = () => apply(null);

    root.addEventListener("pointermove", onMove);
    root.addEventListener("pointerleave", onLeave);
    return () => {
      root.removeEventListener("pointermove", onMove);
      root.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
