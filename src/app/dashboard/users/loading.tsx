import {
  SkeletonPageChrome,
  SkeletonTable,
} from "@/components/ui/Skeleton";

/**
 * Users page has no segmented tabs — search lives directly on the
 * toolbar row instead. `withTabs={false}` collapses to that variant.
 */
export default function Loading() {
  return (
    <div className="flex h-full flex-col bg-white" dir="rtl">
      <SkeletonPageChrome withTabs={false} />
      <div className="flex-1 overflow-y-auto px-8 pb-8">
        <SkeletonTable rows={8} cols={5} />
      </div>
    </div>
  );
}
