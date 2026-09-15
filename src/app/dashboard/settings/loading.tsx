import { Skeleton } from "@/components/ui/Skeleton";

/**
 * Suspense fallback for /dashboard/settings (Spec 8 §21). Mirrors
 * SettingsView: the title, then the tab rail — a horizontal strip on a phone,
 * a 280px column from lg — beside the rounded tab-body card, here drawn as
 * the General tab's form (logo row + field grid) since that is the default
 * tab.
 */
export default function Loading() {
  return (
    <div className="flex h-full flex-col bg-white" dir="rtl" aria-busy="true">
      <span role="status" className="sr-only">
        טוען הגדרות…
      </span>
      <div className="px-4 pb-4 pt-8 sm:px-8">
        <Skeleton width={170} height={26} />
      </div>

      <div className="flex flex-1 flex-col gap-4 overflow-hidden px-4 pb-8 lg:flex-row lg:gap-6 lg:px-8">
        {/* Tab rail */}
        <aside className="w-full shrink-0 lg:w-[280px]">
          <div className="flex gap-2 overflow-hidden lg:flex-col lg:gap-2">
            {[112, 96, 104].map((w, i) => (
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
          <div className="flex items-center gap-4">
            <Skeleton variant="rect" width={72} height={72} />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton width="30%" height={14} />
              <Skeleton width="45%" height={11} />
            </div>
          </div>
          <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-2">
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
