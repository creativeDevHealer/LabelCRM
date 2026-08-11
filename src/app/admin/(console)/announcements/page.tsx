import { requireSuperAdmin } from "@/lib/superadmin/access";
import { listAnnouncements } from "@/lib/superadmin/announcements";
import { loadCustomers } from "@/lib/superadmin/queries";
import { AnnouncementsView } from "@/components/admin/AnnouncementsView";

/** §27 — הודעות מערכת (Announcements). */
export default async function AdminAnnouncementsPage() {
  await requireSuperAdmin();

  const [announcements, customers] = await Promise.all([
    listAnnouncements(),
    loadCustomers(),
  ]);

  // §29 — the "by plan" and "specific workspaces" pickers need real options.
  const plans = [...new Set(customers.map((c) => c.plan).filter(Boolean))].sort();
  const workspaces = customers
    .map((c) => ({ id: c.teamId, name: c.companyName }))
    .sort((a, b) => a.name.localeCompare(b.name, "he"));

  return (
    <AnnouncementsView
      announcements={announcements}
      plans={plans}
      workspaces={workspaces}
    />
  );
}
