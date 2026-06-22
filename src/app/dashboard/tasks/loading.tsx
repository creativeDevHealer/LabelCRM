import {
  SkeletonPageChrome,
  SkeletonTable,
} from "@/components/ui/Skeleton";

export default function Loading() {
  return (
    <div className="flex h-full flex-col bg-white" dir="rtl">
      <SkeletonPageChrome />
      <div className="flex-1 overflow-y-auto px-8 pb-8">
        <SkeletonTable rows={10} cols={7} />
      </div>
    </div>
  );
}
