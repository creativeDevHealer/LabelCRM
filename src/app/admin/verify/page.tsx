import { redirect } from "next/navigation";
import { checkSuperAdminAccess } from "@/lib/superadmin/access";
import { AdminVerifyForm } from "@/components/admin/AdminVerifyForm";

/**
 * §4 step 3–5 — the two-factor gate.
 *
 * Reachable only by a signed-in, whitelisted admin who has no verified session
 * yet. Everyone else is bounced before the page renders:
 *   · already verified → straight into the console (no second code),
 *   · not whitelisted   → /dashboard, with no hint that /admin exists,
 *   · not signed in     → /login.
 */
export default async function AdminVerifyPage() {
  const check = await checkSuperAdminAccess();
  if (check.ok) redirect("/admin");
  if (check.reason === "unauthenticated") redirect("/login?next=/admin");
  if (check.reason === "forbidden") redirect("/dashboard");

  return (
    <div
      dir="rtl"
      className="grid min-h-dvh place-items-center bg-[var(--color-bg-soft)] p-6"
    >
      <div className="w-full max-w-[420px] rounded-2xl border border-[var(--color-border)] bg-white p-7">
        <p className="text-[13px] font-semibold text-[var(--color-primary-accessible)]">
          Label — Admin Mode
        </p>
        <h1 className="mt-2 text-[20px] font-semibold text-[var(--color-fg)]">
          אימות דו-שלבי
        </h1>
        <p className="mt-2 text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
          הכניסה לאזור הניהול מחייבת קוד אימות חד-פעמי. נשלח קוד לכתובת הדוא״ל
          המאושרת שלך.
        </p>
        <div className="mt-6">
          <AdminVerifyForm email={check.email} />
        </div>
      </div>
    </div>
  );
}
