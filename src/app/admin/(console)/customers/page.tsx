import { requireSuperAdmin } from "@/lib/superadmin/access";
import { loadCustomers } from "@/lib/superadmin/queries";
import { CustomersView } from "@/components/admin/CustomersView";

/**
 * §20 / §21 — the customers table.
 *
 * The full (unfiltered) list is rendered once and filtered in the browser:
 * every filter in §21 is a predicate over columns already present in the row,
 * so a server round trip per checkbox would add latency for nothing. `health`
 * is seeded from the query string so the dashboard's "at risk" link lands on a
 * pre-filtered view.
 */
export default async function AdminCustomersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSuperAdmin();
  const params = await searchParams;
  const health = params.health;

  const customers = await loadCustomers();
  const plans = [...new Set(customers.map((c) => c.plan).filter(Boolean))].sort();

  return (
    <CustomersView
      customers={customers}
      plans={plans}
      initialHealth={typeof health === "string" ? health : undefined}
    />
  );
}
