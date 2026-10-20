import { requireSuperAdmin } from "@/lib/superadmin/access";
import {
  loadAiUsage,
  loadCustomers,
  loadFeatureUsage,
  loadUsage,
  realCustomers,
} from "@/lib/superadmin/queries";
import { resolveRange } from "@/lib/superadmin/date-range";
import { AnalyticsView } from "@/components/admin/AnalyticsView";
import type { DateRangeKey } from "@/lib/superadmin/types";

/** §17 — ניתוח שימוש (Product Analytics). */
export default async function AdminAnalyticsPage({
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

  const customers = realCustomers(await loadCustomers());
  const usage = await loadUsage(range, customers);
  // The feature table's "% of active workspaces" column needs the same active
  // count the usage block shows, so it is passed in rather than recomputed —
  // two numbers that disagree on the same page would be worse than either.
  const [features, ai] = await Promise.all([
    loadFeatureUsage(range, usage.activeWorkspaces),
    loadAiUsage(range),
  ]);

  return (
    <AnalyticsView range={range} usage={usage} features={features} ai={ai} />
  );
}
