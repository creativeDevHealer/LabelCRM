import { requireSuperAdmin } from "@/lib/superadmin/access";
import { ComingSoon } from "@/components/admin/ComingSoon";

/** §36 — תמיכה. Support is currently managed in Monday. */
export default async function AdminSupportPage() {
  await requireSuperAdmin();
  return (
    <ComingSoon
      title="תמיכה"
      note="נכון להיום התמיכה מנוהלת ב-Monday. אין צורך לבנות מערכת תמיכה בשלב זה."
    />
  );
}
