import { Skeleton } from "@/components/ui/Skeleton";

/**
 * Suspense fallback for /dashboard/integrations (Spec 8 §21). Mirrors
 * IntegrationsView: title + subtitle, the wrapping row of category pills, and
 * the card grid (1 column on a phone, 2 from sm, 3 from lg) under its section
 * heading. Each card keeps the real card's shape — brand circle and status
 * pill, title, description, full-width CTA — so nothing jumps on hydration.
 */
export default function Loading() {
  return (
    <div className="flex h-full flex-col bg-white" dir="rtl" aria-busy="true">
      <span role="status" className="sr-only">
        טוען אינטגרציות…
      </span>
      <div className="px-4 pb-4 pt-8 text-right sm:px-8">
        <Skeleton width={240} height={26} className="mb-2 max-w-full" />
        <div>
          <Skeleton width={420} height={12} className="max-w-full" />
        </div>
      </div>

      {/* Category pills */}
      <div className="flex flex-wrap items-center justify-start gap-2.5 border-t border-[var(--color-border-soft)] px-4 py-5 sm:px-8">
        {[64, 120, 132, 112, 124, 140].map((w, i) => (
          <Skeleton key={i} variant="circle" width={w} height={36} />
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-hidden px-4 pb-10 sm:px-8">
        <div className="mb-4 flex items-center gap-3">
          <Skeleton width={96} height={15} className="shrink-0" />
          <span
            aria-hidden="true"
            className="h-px flex-1 bg-[var(--color-border-soft)]"
          />
        </div>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="flex flex-col gap-4 rounded-2xl border border-[var(--color-border-soft)] bg-white p-6"
            >
              <div className="flex items-start justify-between gap-3">
                <Skeleton variant="circle" width={48} height={48} />
                <Skeleton variant="circle" width={64} height={22} />
              </div>
              <div className="flex flex-col gap-2">
                <Skeleton width="55%" height={18} />
                <Skeleton width="90%" height={11} className="mt-1" />
                <Skeleton width={`${70 - (i % 3) * 10}%`} height={11} />
              </div>
              <Skeleton variant="circle" width="100%" height={40} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
