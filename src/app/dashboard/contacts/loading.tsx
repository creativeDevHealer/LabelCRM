import {
  SkeletonPageChrome,
  SkeletonTable,
} from "@/components/ui/Skeleton";

/**
 * Suspense fallback for /dashboard/contacts. Matches the real view's
 * layout (header → tabs → toolbar → table) so the page doesn't jump
 * on hydration.
 */
export default function Loading() {
  return (
    <div className="flex h-full flex-col bg-white" dir="rtl">
      <SkeletonPageChrome />
      <div className="flex-1 overflow-y-auto px-8 pb-8">
        <SkeletonTable rows={10} cols={6} />
      </div>
    </div>
  );
}
