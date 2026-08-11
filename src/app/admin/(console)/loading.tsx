import { SkeletonRows } from "@/components/admin/AdminUi";

/** §44 — the console's loading state, using the same skeleton language as the
 *  rest of the admin UI. */
export default function AdminLoading() {
  return (
    <div className="space-y-4">
      <div className="h-7 w-40 animate-pulse rounded-lg bg-[var(--color-bg-soft)]" />
      <SkeletonRows rows={10} />
    </div>
  );
}
