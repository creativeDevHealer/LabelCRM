import { requireSuperAdmin } from "@/lib/superadmin/access";
import { ComingSoon } from "@/components/admin/ComingSoon";

/** §36 — Feature Flags. Planned, deliberately not built. */
export default async function AdminFeatureFlagsPage() {
  await requireSuperAdmin();
  return (
    <ComingSoon
      title="Feature Flags"
      note="ניהול פיצ׳רים מתוכנן לפיתוח עתידי."
      planned={[
        "הפעלת פיצ׳ר לכל המשתמשים",
        "הפעלת פיצ׳ר לחברות ספציפיות",
        "קבוצת בטא",
        "השקה הדרגתית",
      ]}
    />
  );
}
