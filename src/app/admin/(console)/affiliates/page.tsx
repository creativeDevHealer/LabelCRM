import { requireSuperAdmin } from "@/lib/superadmin/access";
import { ComingSoon } from "@/components/admin/ComingSoon";

/** §36 — שותפים. The affiliate programme is not active yet. */
export default async function AdminAffiliatesPage() {
  await requireSuperAdmin();
  return (
    <ComingSoon
      title="שותפים"
      note="תוכנית השותפים אינה פעילה עדיין. אין צורך לבנות מערכת שותפים בשלב זה."
    />
  );
}
