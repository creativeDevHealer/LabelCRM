import { Skeleton } from "@/components/ui/Skeleton";

/**
 * Suspense fallback for /dashboard/profile (Spec 8 §21). Mirrors ProfileView:
 * the title, then the right column — the avatar preview card above the tab
 * rail (a horizontal strip on a phone, a 300px column from lg) — beside the
 * rounded tab-body card, drawn as the default personal-details form.
 */
export default function Loading() {
  return (
    <div className="flex h-full flex-col bg-white" dir="rtl" aria-busy="true">
      <span role="status" className="sr-only">
        טוען פרופיל…
      </span>
      <div className="px-4 pb-4 pt-8 sm:px-8">
        <Skeleton width={150} height={26} />
      </div>

      <div className="flex flex-1 flex-col gap-4 overflow-hidden px-4 pb-8 lg:flex-row lg:gap-6 lg:px-8">
        <aside className="flex w-full shrink-0 flex-col gap-4 lg:w-[300px]">
          {/* Preview card — avatar tile, upload link, name, role */}
          <div className="flex flex-col items-center rounded-3xl border border-[var(--color-border-soft)] bg-white p-6">
            <Skeleton variant="rect" width={80} height={80} />
            <Skeleton width={72} height={10} className="mt-2" />
            <Skeleton width={120} height={16} className="mt-3" />
            <Skeleton width={90} height={11} className="mt-2" />
          </div>
          {/* Tab rail */}
          <div className="flex gap-2 overflow-hidden lg:flex-col lg:gap-2">
            {[120, 84, 128, 128].map((w, i) => (
              <div
                key={i}
                className="flex shrink-0 items-center gap-2.5 rounded-2xl bg-[var(--color-bg-soft)]/60 px-4 py-2.5 lg:w-full lg:px-5 lg:py-3"
              >
                <Skeleton variant="circle" width={18} height={18} />
                <Skeleton width={w - 40} height={12} />
              </div>
            ))}
          </div>
        </aside>

        {/* Tab body */}
        <section className="min-w-0 flex-1 overflow-hidden rounded-3xl border border-[var(--color-border-soft)] bg-white p-5 sm:p-8">
          <Skeleton width="25%" height={16} />
          <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex flex-col gap-2">
                <Skeleton width="35%" height={11} />
                <Skeleton variant="rect" height={44} className="block" />
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
