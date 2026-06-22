import * as React from "react";

/**
 * Project-wide skeleton placeholder.
 *
 * Renders a gray pulsing block in place of content while data is being
 * fetched. Use these in lists, table rows, drawer panels — anywhere
 * the user would otherwise see "טוען..." text or an empty area while
 * the server round-trip resolves.
 *
 * Tailwind's built-in `animate-pulse` provides the throbbing effect.
 * The color is `var(--color-bg-soft)` (the same soft-gray surface used
 * across the app for placeholder/disabled backgrounds) so skeletons
 * blend into the design rather than calling attention to themselves.
 *
 * Three shape variants cover almost every use case:
 *   - "text" (default): horizontal pill, height matches a text line
 *   - "rect": rectangular block — pass width/height
 *   - "circle": round avatar/icon placeholder
 *
 * Convenience composites (`SkeletonRow`, `SkeletonCard`,
 * `SkeletonTable`) live at the bottom — use them when a whole list /
 * card / table is loading.
 */
export type SkeletonProps = {
  variant?: "text" | "rect" | "circle";
  /** CSS width: number → px, string → raw. Defaults to "100%". */
  width?: number | string;
  /** CSS height. Defaults: text→12px, rect→32px, circle→24px. */
  height?: number | string;
  className?: string;
};

export function Skeleton({
  variant = "text",
  width,
  height,
  className = "",
}: SkeletonProps) {
  const defaultHeight =
    variant === "text" ? 12 : variant === "rect" ? 32 : 24;
  const radius =
    variant === "circle" ? "rounded-full" : "rounded-[6px]";
  return (
    <span
      aria-hidden="true"
      className={[
        "inline-block animate-pulse bg-[var(--color-bg-soft)]",
        radius,
        className,
      ].join(" ")}
      style={{
        width: width ?? (variant === "circle" ? defaultHeight : "100%"),
        height: height ?? defaultHeight,
      }}
    />
  );
}

/* ---------------------- Composite helpers ---------------------- */

/**
 * One row of skeleton text — useful for stacking a list item with a
 * title line + a smaller subtitle line.
 */
export function SkeletonRow({
  lines = 2,
  className = "",
}: {
  lines?: number;
  className?: string;
}) {
  return (
    <div className={["flex flex-col gap-2", className].join(" ")}>
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton
          key={i}
          // First line at full width, the rest progressively shorter so
          // multi-line blocks look natural (not a perfect rectangle).
          width={i === 0 ? "100%" : `${100 - i * 18}%`}
          height={i === 0 ? 14 : 10}
        />
      ))}
    </div>
  );
}

/**
 * Card-shaped placeholder: avatar circle + 2 lines of text.
 * Drop into contact lists, task lists, opportunity lists, etc.
 */
export function SkeletonCard({
  className = "",
  withAvatar = true,
}: {
  className?: string;
  withAvatar?: boolean;
}) {
  return (
    <div
      className={[
        "flex items-center gap-3 rounded-2xl bg-white p-4 ring-1 ring-[var(--color-border-soft)]",
        className,
      ].join(" ")}
    >
      {withAvatar && <Skeleton variant="circle" width={40} height={40} />}
      <div className="min-w-0 flex-1">
        <SkeletonRow lines={2} />
      </div>
    </div>
  );
}

/**
 * Table-shaped placeholder: N rows of cells matching a typical data
 * table. Pass `rows` and `cols` to match the parent table layout.
 */
export function SkeletonTable({
  rows = 6,
  cols = 5,
  className = "",
}: {
  rows?: number;
  cols?: number;
  className?: string;
}) {
  return (
    <div
      className={[
        "w-full overflow-hidden rounded-2xl bg-white ring-1 ring-[var(--color-border-soft)]",
        className,
      ].join(" ")}
    >
      {Array.from({ length: rows }).map((_, r) => (
        <div
          key={r}
          className={[
            "flex items-center gap-3 px-4 py-3",
            r > 0 ? "border-t border-[var(--color-border-soft)]" : "",
          ].join(" ")}
        >
          {Array.from({ length: cols }).map((_, c) => (
            <div key={c} className="flex-1 min-w-0">
              <Skeleton
                width={`${60 + ((r + c) % 4) * 10}%`}
                height={c === 0 ? 14 : 10}
              />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * Header + filter + toolbar chrome shared by every list page
 * (Contacts / Tasks / Documents / Users / Pipeline). Without this,
 * the loading state looks empty above the table and the layout
 * jumps when the real page hydrates.
 *
 * Slots:
 *   - title block (h1 + subtitle placeholders, RTL start)
 *   - "new" button block (LTR end of the header row)
 *   - tabs strip (skipped when `withTabs={false}` — e.g. Users)
 *   - search input
 *   - toolbar row with filter/sort/group/columns pills
 */
export function SkeletonPageChrome({
  withTabs = true,
  toolbarPills = 4,
}: {
  withTabs?: boolean;
  toolbarPills?: number;
}) {
  return (
    <div dir="rtl">
      {/* Header band — title + subtitle on the right (RTL start),
          black "+ New" pill on the left. */}
      <div className="flex items-start justify-between gap-4 px-8 pb-6 pt-8">
        <div className="text-right">
          <Skeleton width={180} height={24} className="mb-2" />
          <Skeleton width={260} height={12} />
        </div>
        <Skeleton variant="rect" width={140} height={40} />
      </div>
      <div className="border-t border-[var(--color-border-soft)]" />

      {withTabs && (
        <>
          <div className="flex items-center justify-between gap-3 px-8 py-4">
            {/* Tabs strip (RTL start) */}
            <div className="inline-flex items-center gap-2 rounded-full bg-[var(--color-bg-soft)] p-1">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} variant="rect" width={72} height={28} />
              ))}
            </div>
            {/* Search input (LTR end) */}
            <Skeleton variant="rect" width={280} height={36} />
          </div>
          <div className="border-t border-[var(--color-border-soft)]" />
        </>
      )}

      {/* Toolbar row — filter / sort / group / hide-columns / etc. */}
      <div className="flex items-center gap-2 px-8 py-4">
        {Array.from({ length: toolbarPills }).map((_, i) => (
          <Skeleton key={i} variant="rect" width={110} height={32} />
        ))}
        {!withTabs && (
          /* Users page has no tabs — search lives on the toolbar row. */
          <div className="ms-auto">
            <Skeleton variant="rect" width={280} height={32} />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Vertical list of activity rows — each row has a small avatar
 * placeholder + two text lines. Used in drawers (contacts /
 * pipeline items / documents / tasks) while the activity log
 * fetches from the server.
 */
export function SkeletonActivityList({
  rows = 4,
  className = "",
}: {
  rows?: number;
  className?: string;
}) {
  return (
    <div className={["flex flex-col gap-3", className].join(" ")}>
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="flex items-start gap-3 rounded-xl bg-white p-3 ring-1 ring-[var(--color-border-soft)]"
        >
          <Skeleton variant="circle" width={28} height={28} />
          <div className="min-w-0 flex-1">
            <Skeleton width="35%" height={11} className="mb-2" />
            <Skeleton width={`${75 - (i % 3) * 10}%`} height={10} />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Vertical list of EntityCard-shaped placeholders — used by drawers
 * inside data-dependent sections (Tasks / Processes / Documents /
 * Meetings on a contact drawer; Attachments on a pipeline-item
 * drawer). Matches the same row shape `EntityCard` uses: title line
 * + small meta pills below.
 */
export function SkeletonEntityList({
  rows = 2,
  className = "",
}: {
  rows?: number;
  className?: string;
}) {
  return (
    <div className={["flex flex-col gap-2", className].join(" ")}>
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="rounded-xl border border-[var(--color-border-soft)] bg-white p-3"
        >
          <Skeleton width="60%" height={12} className="mb-2" />
          <div className="flex items-center gap-2">
            <Skeleton variant="rect" width={64} height={20} />
            <Skeleton variant="rect" width={48} height={20} />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Complete drawer-body skeleton — header card + quick-action row +
 * N section card placeholders + an activity-card placeholder.
 *
 * Drop this in as the ENTIRE body of any drawer (Contacts / Pipeline
 * items / Documents / Tasks) while the open-time fetch is in flight.
 * Mirrors the actual drawer's top-to-bottom structure so the layout
 * doesn't jump when real content replaces it.
 *
 * Knobs:
 *   - `sections` — how many section cards to render. Different
 *     drawers have different counts (Contacts has 5+, Tasks has 1).
 *   - `quickActions` — how many quick-action buttons in the row at
 *     the top. Pass 0 to hide the row entirely (e.g. drawers with
 *     no quick-actions block).
 *   - `withActivity` — when false, omit the activity card at the
 *     bottom (e.g. drawers where the activity log lives elsewhere).
 *   - `withHeader` — when false, omit the header card. Use when the
 *     parent renders its own header above this fallback (e.g. the
 *     PipelineItemDrawer / DocumentDrawerPanel header with editable
 *     title + close button — that header should remain interactive
 *     during loading so the user can still close the drawer).
 */
export function SkeletonDrawerBody({
  sections = 3,
  quickActions = 3,
  withActivity = true,
  withHeader = true,
  className = "",
}: {
  sections?: number;
  quickActions?: number;
  withActivity?: boolean;
  withHeader?: boolean;
  className?: string;
}) {
  return (
    <div className={["flex flex-col gap-4", className].join(" ")}>
      {withHeader && (
        /* Header card — avatar + name + meta line */
        <div className="flex items-center gap-3 rounded-2xl bg-white p-4 ring-1 ring-[var(--color-border-soft)]">
          <Skeleton variant="circle" width={48} height={48} />
          <div className="min-w-0 flex-1">
            <Skeleton width="50%" height={16} className="mb-2" />
            <Skeleton width="35%" height={10} />
          </div>
        </div>
      )}

      {quickActions > 0 && (
        /* Quick-action button row — placeholders mirror the real
           buttons' chrome (white card + soft border, ~icon circle
           on top, label line below). Without the white card, the
           gray Skeleton blocks blend into the body's gray
           background and look like an empty gap. */
        <div className={`grid gap-3 ${
          quickActions === 4 ? "grid-cols-4" : "grid-cols-3"
        }`}>
          {Array.from({ length: quickActions }).map((_, i) => (
            <div
              key={i}
              className="flex flex-col items-center gap-2 rounded-2xl border border-[var(--color-border-soft)] bg-white py-4"
            >
              <Skeleton variant="circle" width={36} height={36} />
              <Skeleton width="50%" height={10} />
            </div>
          ))}
        </div>
      )}

      {/* Section cards */}
      {Array.from({ length: sections }).map((_, i) => (
        <div
          key={i}
          className="rounded-2xl bg-white p-4 ring-1 ring-[var(--color-border-soft)]"
        >
          <Skeleton width="30%" height={12} className="mb-3" />
          <SkeletonEntityList rows={2} />
        </div>
      ))}

      {withActivity && (
        /* Activity card */
        <div className="rounded-2xl bg-white p-4 ring-1 ring-[var(--color-border-soft)]">
          <Skeleton width="35%" height={12} className="mb-3" />
          <SkeletonActivityList rows={3} />
        </div>
      )}
    </div>
  );
}
