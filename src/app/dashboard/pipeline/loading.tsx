import {
  Skeleton,
  SkeletonCard,
  SkeletonPageChrome,
} from "@/components/ui/Skeleton";

/**
 * Pipeline page Suspense fallback. Matches the real view's
 * header→tabs→toolbar chrome plus the kanban layout (column header
 * + card placeholders inside each column).
 */
export default function Loading() {
  return (
    <div className="flex h-full flex-col bg-white" dir="rtl">
      <SkeletonPageChrome toolbarPills={5} />
      <div className="flex-1 overflow-x-auto px-6 pb-8 pt-2">
        <div className="flex gap-4">
          {Array.from({ length: 4 }).map((_, col) => (
            <div
              key={col}
              className="flex w-[280px] shrink-0 flex-col gap-3 rounded-2xl bg-[var(--color-bg-soft)]/40 p-3"
            >
              <div className="flex items-center gap-2 px-1">
                <Skeleton variant="circle" width={10} height={10} />
                <Skeleton width={80} height={12} />
                <span className="ms-auto">
                  <Skeleton width={20} height={10} />
                </span>
              </div>
              {Array.from({ length: 3 }).map((_, c) => (
                <SkeletonCard key={c} withAvatar={false} />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
