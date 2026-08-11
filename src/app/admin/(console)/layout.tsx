import { requireSuperAdmin } from "@/lib/superadmin/access";
import { AdminShell } from "@/components/admin/AdminShell";

/**
 * §3 — the server-side access boundary for every console page.
 *
 * `requireSuperAdmin()` runs before any child renders, so an individual page
 * cannot leak data by forgetting its own check: a non-whitelisted user is
 * redirected to /dashboard and a whitelisted one without a verified §4 session
 * goes to /admin/verify.
 */
export default async function ConsoleLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const ctx = await requireSuperAdmin();
  return <AdminShell adminEmail={ctx.email}>{children}</AdminShell>;
}
