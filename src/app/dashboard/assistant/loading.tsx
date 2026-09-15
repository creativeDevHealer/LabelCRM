import { Skeleton, SkeletonCard } from "@/components/ui/Skeleton";

/**
 * Suspense fallback for /dashboard/assistant (Spec 8 §21). Same frame as
 * AssistantView: the chat column (empty-state hero with the orb, greeting and
 * quick-action pills, then the composer) at the RTL start, and the side rail
 * with the two cards — meetings, urgent tasks — which stacks below the chat
 * under xl (side by side from sm, one column on a phone).
 */
export default function Loading() {
  return (
    <div
      dir="rtl"
      aria-busy="true"
      className="flex h-full flex-col gap-4 overflow-y-auto bg-[var(--color-bg-soft)]/40 p-4 sm:p-6 xl:flex-row xl:gap-6 xl:overflow-visible"
    >
      <span role="status" className="sr-only">
        טוען את העוזר…
      </span>

      {/* Chat column */}
      <section className="flex min-h-[60vh] min-w-0 flex-1 flex-col gap-4 xl:min-h-0">
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center rounded-3xl bg-white px-4 py-8 sm:px-6 sm:py-10">
          <Skeleton variant="circle" width={128} height={128} />
          <Skeleton width={260} height={26} className="mt-6 max-w-full" />
          <Skeleton width={220} height={26} className="mt-2 max-w-full" />
          <Skeleton width={420} height={12} className="mt-4 max-w-full" />
          <div className="mt-8 flex flex-wrap items-center justify-center gap-2.5">
            {[132, 118, 150, 124].map((w, i) => (
              <Skeleton key={i} variant="circle" width={w} height={36} />
            ))}
          </div>
        </div>
        {/* Composer */}
        <div className="rounded-3xl bg-white px-4 py-3 shadow-[0_4px_16px_rgba(15,17,21,0.06)] sm:px-5 sm:py-4">
          <Skeleton width="55%" height={14} />
          <div className="mt-3 flex items-center justify-between gap-2">
            <Skeleton variant="circle" width={96} height={28} />
            <Skeleton variant="circle" width={120} height={40} />
          </div>
        </div>
      </section>

      {/* Side rail */}
      <aside className="flex min-h-0 w-full shrink-0 flex-col gap-4 sm:grid sm:grid-cols-2 xl:flex xl:h-full xl:w-[320px] xl:flex-col">
        {[0, 1].map((card) => (
          <div
            key={card}
            className="flex max-h-[320px] min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-[var(--color-border-soft)] bg-white p-5 xl:max-h-none"
          >
            <div className="flex items-center justify-between">
              <Skeleton width={120} height={16} />
              <Skeleton width={64} height={12} />
            </div>
            <div className="mt-4 flex flex-col gap-2.5">
              {Array.from({ length: 3 }).map((_, i) => (
                <SkeletonCard key={i} withAvatar={false} />
              ))}
            </div>
          </div>
        ))}
      </aside>
    </div>
  );
}
