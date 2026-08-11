import { notFound } from "next/navigation";
import { requireSuperAdmin } from "@/lib/superadmin/access";
import { loadCustomerDetail } from "@/lib/superadmin/customer-detail";
import { CustomerDetailView } from "@/components/admin/CustomerDetailView";

/** §22 — the Super Admin customer page. */
export default async function AdminCustomerPage({
  params,
}: {
  params: Promise<{ teamId: string }>;
}) {
  await requireSuperAdmin();
  const { teamId } = await params;
  const detail = await loadCustomerDetail(teamId);
  if (!detail) notFound();

  return <CustomerDetailView detail={detail} />;
}
