import { requireSuperAdmin } from "@/lib/superadmin/access";
import { listAuditAdmins, listAuditEntries } from "@/lib/superadmin/audit";
import { listLoginAttempts } from "@/lib/superadmin/two-factor";
import { AuditView } from "@/components/admin/AuditView";

/**
 * §34 יומן פעילות (Audit Log) + §5 admin login history.
 *
 * Both live on one page: they answer the same investigative question ("who did
 * what, and when"), and splitting them across two nav items would mean
 * cross-referencing timestamps by hand.
 *
 * Filters are applied server-side because the log is append-only and unbounded
 * — the client filtering used on the customers table would mean shipping every
 * entry to the browser.
 */
export default async function AdminAuditPage({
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

  const filters = {
    adminEmail: one("admin") || undefined,
    action: one("action") || undefined,
    from: one("from") || undefined,
    to: one("to") || undefined,
  };

  const [entries, admins, logins] = await Promise.all([
    listAuditEntries(filters),
    listAuditAdmins(),
    listLoginAttempts(),
  ]);

  return (
    <AuditView
      entries={entries}
      logins={logins}
      admins={admins}
      filters={filters}
    />
  );
}
