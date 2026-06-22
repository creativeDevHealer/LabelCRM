import * as React from "react";
import { SpinnerIcon } from "@/components/icons";

/**
 * ButtonSpinner — drop-in overlay for any `<button>` that has its own
 * styling. Centers a spinner over the button's content. Use alongside
 * an `<span className={loading ? "invisible" : ""}>` wrapper around
 * the children so the button keeps its width while loading.
 *
 *   <button
 *     className="relative h-11 ..."
 *     disabled={submitting}
 *     aria-busy={submitting || undefined}
 *   >
 *     <span className={submitting ? "invisible" : ""}>שמור</span>
 *     <ButtonSpinner loading={submitting} />
 *   </button>
 *
 * Returns null when `loading === false` so it's safe to render
 * unconditionally inside the JSX.
 */
export function ButtonSpinner({
  loading,
  size = 18,
}: {
  loading: boolean;
  size?: number;
}) {
  if (!loading) return null;
  return (
    <span
      aria-hidden="true"
      className="absolute inset-0 grid place-items-center"
    >
      <SpinnerIcon size={size} />
    </span>
  );
}

/**
 * Standalone spinner — for cases where you need an inline loading
 * indicator OUTSIDE a button (e.g. a row-level inline-edit cell that's
 * saving, a sidebar widget that's refreshing, a panel placeholder).
 *
 * For button-level loading, prefer `<Button loading>` from
 * `@/components/ui/Button` — it manages position and disabled state
 * for you.
 *
 * For block-level loading where the user expects to see content soon
 * (table rows, card lists), prefer `<Skeleton>` / `<SkeletonRow>` /
 * `<SkeletonCard>` / `<SkeletonTable>` instead — placeholder shapes
 * communicate the upcoming layout, a spinner doesn't.
 */
export function Spinner({
  size = 18,
  className = "",
  label = "טוען",
}: {
  size?: number;
  className?: string;
  /** Accessibility label announced by screen readers. */
  label?: string;
}) {
  return (
    <span
      role="status"
      aria-label={label}
      className={["inline-flex items-center justify-center", className].join(
        " ",
      )}
    >
      <SpinnerIcon size={size} />
    </span>
  );
}
