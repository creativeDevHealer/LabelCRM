import { Suspense } from "react";
import { requireSuperAdmin } from "@/lib/superadmin/access";
import {
  loadCustomers,
  loadDashboardMetrics,
  loadFunnel,
  loadGrowthSeries,
  loadJourney,
  loadRevenue,
  loadUsage,
  realCustomers,
} from "@/lib/superadmin/queries";
import { defaultGrouping, resolveRange } from "@/lib/superadmin/date-range";
import { AdminDashboard } from "@/components/admin/AdminDashboard";
import { SkeletonRows } from "@/components/admin/AdminUi";
import type { DateRangeKey, Grouping } from "@/lib/superadmin/types";

/**
 * §8 — the SaaS overview.
 *
 * The date range and chart grouping live in the URL rather than in component
 * state: a range is exactly the kind of thing an admin wants to send to a
 * colleague, and it survives the §45 refresh without a client-side store.
 */
export default async function AdminDashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSuperAdmin();
  const params = await searchParams;

  const one = (k: string) => {
    const v = params[k];
    return Array.isArray(v) ? v[0] : v;
  };

  const range = resolveRange(
    (one("range") as DateRangeKey) ?? "last30",
    one("from"),
    one("to"),
  );
  const grouping = (one("group") as Grouping) ?? defaultGrouping(range);

  return (
    <Suspense fallback={<SkeletonRows rows={8} />}>
      <DashboardData range={range} grouping={grouping} />
    </Suspense>
  );
}

async function DashboardData({
  range,
  grouping,
}: {
  range: ReturnType<typeof resolveRange>;
  grouping: Grouping;
}) {
  // `loadCustomers` is the expensive one and three of the others need its
  // result, so it runs first and is then shared rather than re-queried.
  // Test workspaces stay out of every number and the health table.
  const customers = realCustomers(await loadCustomers());
  const [metrics, growth, funnel, revenue, usage, journey] = await Promise.all([
    loadDashboardMetrics(range, customers),
    loadGrowthSeries(range, grouping),
    loadFunnel(range),
    loadRevenue(range, customers),
    loadUsage(range, customers),
    loadJourney(range),
  ]);

  return (
    <AdminDashboard
      range={range}
      grouping={grouping}
      metrics={metrics}
      growth={growth}
      funnel={funnel}
      journey={journey}
      revenue={revenue}
      usage={usage}
      customers={customers}
      generatedAt={new Date().toISOString()}
    />
  );
}
