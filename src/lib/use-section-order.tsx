"use client";

import * as React from "react";

/**
 * `useSectionOrder` — drives the user-customisable order of collapsible
 * sections inside every entity drawer (Contact / Task / Document /
 * Pipeline). Each drawer passes a stable `storageKey` plus the
 * canonical list of section keys; the hook returns the current order
 * (read from `localStorage` if the user has previously reordered) and
 * a `reorder(from, to)` function that drag-and-drop wires call.
 *
 * Behaviour notes:
 *  - On mount we merge the saved order with `defaultOrder`: keys that
 *    no longer exist are dropped, keys added since the last save are
 *    appended at the end. That way new sections introduced in code
 *    show up immediately without forcing every user to reset.
 *  - localStorage writes happen synchronously on each reorder so the
 *    layout survives reload + reopen.
 *  - SSR-safe: the initial state is `defaultOrder`; hydration happens
 *    in `useEffect`. No `window` access in render.
 */
export function useSectionOrder(
  storageKey: string,
  defaultOrder: readonly string[],
) {
  const [order, setOrder] = React.useState<string[]>(() => [...defaultOrder]);

  React.useEffect(() => {
    try {
      const raw =
        typeof window === "undefined"
          ? null
          : window.localStorage.getItem(storageKey);
      if (!raw) return;
      const saved = JSON.parse(raw) as unknown;
      if (!Array.isArray(saved)) return;
      const savedKeys = saved.filter(
        (k): k is string => typeof k === "string",
      );
      const known = new Set(defaultOrder);
      const valid = savedKeys.filter((k) => known.has(k));
      const missing = defaultOrder.filter((k) => !valid.includes(k));
      const merged = [...valid, ...missing];
      // Avoid touching state if nothing actually changed — keeps React
      // from triggering a no-op re-render after hydration.
      setOrder((prev) => {
        if (prev.length === merged.length && prev.every((k, i) => k === merged[i])) {
          return prev;
        }
        return merged;
      });
    } catch {
      /* corrupt localStorage — fall back to defaultOrder, ignore */
    }
    // `defaultOrder` is read once for set membership; we deliberately
    // skip it from the dep array so callers don't have to memoise their
    // const arrays — the storageKey changing is what triggers a reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  const reorder = React.useCallback(
    (from: string, to: string) => {
      if (from === to) return;
      setOrder((curr) => {
        const fromIdx = curr.indexOf(from);
        const toIdx = curr.indexOf(to);
        if (fromIdx < 0 || toIdx < 0) return curr;
        const next = [...curr];
        next.splice(fromIdx, 1);
        next.splice(toIdx, 0, from);
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          /* ignore — quota / private mode */
        }
        return next;
      });
    },
    [storageKey],
  );

  return { order, reorder };
}

/**
 * Per-section drag-and-drop wrapper used by every drawer.
 *
 * The whole section is draggable (HTML5 native drag and drop), so the
 * user can grab anywhere in the section's header — including the
 * existing chevron click area — and drop it on another section to swap
 * positions. While dragging, the source dims (`opacity-50`) and any
 * section the cursor is currently over gets a primary-coloured ring +
 * a top/bottom insertion bar that shows whether the drop will land
 * before or after it.
 *
 * The wrapper does NOT introduce any visual chrome beyond the drag
 * affordances — borders, padding, etc. belong to the section card
 * inside `children`.
 */
export function SortableSection({
  sectionKey,
  onReorder,
  disabled = false,
  children,
}: {
  sectionKey: string;
  onReorder: (from: string, to: string) => void;
  /** Skip drag/drop entirely (e.g. "always-open" sections that the
   *  spec marks as pinned). Renders children straight-through. */
  disabled?: boolean;
  children: React.ReactNode;
}) {
  const [dragging, setDragging] = React.useState(false);
  const [dropPos, setDropPos] = React.useState<"above" | "below" | null>(null);

  if (disabled) {
    return <>{children}</>;
  }

  return (
    <div
      draggable
      data-section-key={sectionKey}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/section-key", sectionKey);
        e.dataTransfer.effectAllowed = "move";
        setDragging(true);
      }}
      onDragEnd={() => {
        setDragging(false);
        setDropPos(null);
      }}
      onDragOver={(e) => {
        // Need preventDefault for drop to fire.
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        const rect = e.currentTarget.getBoundingClientRect();
        const midpoint = rect.top + rect.height / 2;
        setDropPos(e.clientY < midpoint ? "above" : "below");
      }}
      onDragLeave={(e) => {
        // Only clear if leaving the wrapper entirely — child enter/leave
        // events bubble up and would otherwise flicker the indicator.
        const related = e.relatedTarget as Node | null;
        if (!related || !e.currentTarget.contains(related)) {
          setDropPos(null);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        const from = e.dataTransfer.getData("text/section-key");
        if (from && from !== sectionKey) {
          onReorder(from, sectionKey);
        }
        setDropPos(null);
      }}
      className={[
        "relative cursor-grab transition-opacity active:cursor-grabbing",
        dragging ? "opacity-40" : "",
      ].join(" ")}
    >
      {/* Insertion bar — primary-coloured 2px line that appears on the
          edge the drop will land on. Lives above the section content so
          it doesn't shift layout. */}
      {dropPos === "above" && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 -top-1 z-10 h-0.5 rounded-full bg-[var(--color-primary)]"
        />
      )}
      {dropPos === "below" && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 -bottom-1 z-10 h-0.5 rounded-full bg-[var(--color-primary)]"
        />
      )}
      {children}
    </div>
  );
}
