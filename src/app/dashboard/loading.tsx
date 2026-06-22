import { Skeleton, SkeletonCard } from "@/components/ui/Skeleton";

/**
 * Dashboard home Suspense fallback. Mirrors the real view's centered
 * max-w container, greeting row, KPI strip (full-width tile), and 2-col
 * widget grid.
 */
export default function Loading() {
  return (
    <div className="mx-auto max-w-[1280px] px-6 pt-8" dir="rtl">
      {/* Greeting row */}
      <div className="mb-6 flex items-start justify-between gap-4">
        <div className="text-right">
          <Skeleton width={220} height={24} className="mb-2" />
          <Skeleton width={280} height={12} />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton variant="rect" width={170} height={36} />
          <Skeleton variant="rect" width={140} height={36} />
        </div>
      </div>

      {/* Widget grid — KPI strip spans both columns, then 2-col widgets */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* KPI tile (full-width on lg) */}
        <div className="rounded-2xl bg-white p-5 ring-1 ring-[var(--color-border-soft)] lg:col-span-2">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i}>
                <Skeleton width="60%" height={11} className="mb-3" />
                <Skeleton width="80%" height={28} className="mb-2" />
                <Skeleton width="40%" height={10} />
              </div>
            ))}
          </div>
        </div>
        {/* Two 2-col widgets in remaining slots */}
        {Array.from({ length: 4 }).map((_, w) => (
          <div
            key={w}
            className="rounded-2xl bg-white p-5 ring-1 ring-[var(--color-border-soft)]"
          >
            <Skeleton width="40%" height={14} className="mb-4" />
            <div className="flex flex-col gap-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <SkeletonCard key={i} withAvatar={false} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
