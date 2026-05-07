import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export default async function DashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Belt + suspenders: middleware already protects this, but a server-side
  // check guarantees we never render with a missing user.
  if (!user) redirect("/login");

  return (
    <div className="min-h-screen bg-[#f8f9fc] px-10 py-12" dir="rtl">
      <div className="mx-auto max-w-3xl rounded-[20px] border border-[var(--color-border-soft)] bg-white p-8 shadow-[0_1px_2px_rgba(15,17,21,0.04)]">
        <h1 className="text-[28px] font-bold tracking-tight text-[var(--color-fg)]">
          ברוך הבא ל-Label
        </h1>
        <p className="mt-2 text-[15px] text-[var(--color-fg-muted)]">
          התחברת בתור{" "}
          <span dir="ltr" className="font-medium text-[var(--color-fg)]">
            {user.email}
          </span>
          .
        </p>

        <form action="/auth/signout" method="post" className="mt-8">
          <button
            type="submit"
            className="h-[44px] rounded-[12px] bg-[var(--color-fg)] px-5 text-[14px] font-medium text-white hover:opacity-90"
          >
            התנתקות
          </button>
        </form>
      </div>
    </div>
  );
}
