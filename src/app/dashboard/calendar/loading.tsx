import { Skeleton } from "@/components/ui/Skeleton";

/**
 * Calendar page Suspense fallback. Renders a sidebar placeholder +
 * a 6×7 month-grid of date-cell placeholders so the layout doesn't
 * shift when the real events arrive.
 */
export default function Loading() {
  return (
    <div className="flex h-full min-h-0" dir="rtl">
      {/* Right rail */}
      <aside className="w-[320px] shrink-0 border-l border-[var(--color-border-soft)] p-5">
        <Skeleton variant="rect" height={220} className="mb-4" />
        <Skeleton width="60%" className="mb-3" />
        <div className="flex flex-col gap-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} height={28} />
          ))}
        </div>
      </aside>
      {/* Grid */}
      <main className="flex-1 p-6">
        <div className="mb-4 flex items-center justify-between">
          <Skeleton width={180} height={20} />
          <Skeleton width={120} height={32} />
        </div>
        <div className="grid grid-cols-7 gap-px overflow-hidden rounded-2xl bg-[var(--color-border-soft)] ring-1 ring-[var(--color-border-soft)]">
          {Array.from({ length: 42 }).map((_, i) => (
            <div
              key={i}
              className="flex h-[88px] flex-col gap-2 bg-white p-2"
            >
              <Skeleton width="20%" height={10} />
              <Skeleton width="80%" height={10} />
              <Skeleton width="50%" height={10} />
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
