import { Skeleton, SkeletonCard } from "@/components/ui/Skeleton";

/**
 * Dashboard home Suspense fallback. Mirrors the real view: the same
 * centered max-w container and gutters, the greeting row (which wraps on
 * phones), the three KPI cards (Spec 8 §21 — it used to draw four), and
 * the 2-col widget grid that stacks below lg.
 */
export default function Loading() {
  return (
    <div
      className="mx-auto max-w-[1280px] px-4 py-6 sm:px-10 sm:py-10"
      dir="rtl"
    >
      {/* Greeting row */}
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div className="text-right">
          <Skeleton width={220} height={28} className="mb-2" />
          <Skeleton width={260} height={12} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Skeleton variant="rect" width={170} height={44} />
          <Skeleton variant="rect" width={150} height={44} />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* KPI strip — three separate cards, full width on lg */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:col-span-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="rounded-2xl bg-white p-5 ring-1 ring-[var(--color-border-soft)]"
            >
              <div className="flex items-center justify-between">
                <Skeleton width={72} height={20} />
                <Skeleton variant="circle" width={40} height={40} />
              </div>
              <div className="mt-6 flex flex-col items-end gap-2">
                <Skeleton width="45%" height={12} />
                <Skeleton width="60%" height={28} />
              </div>
            </div>
          ))}
        </div>
        {/* Half-width widgets */}
        {Array.from({ length: 6 }).map((_, w) => (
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
