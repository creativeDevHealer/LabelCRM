import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/db/profile";

const OCCUPATION_LABELS: Record<string, string> = {
  lawyer: "עו׳ד",
  "business-consultant": "יועץ עסקי",
  "web-builder": "בונה אתרים",
  other: "אחר",
};

const MAIN_GOAL_LABELS: Record<string, string> = {
  automation: "חיסכון בזמן ואוטומציה",
  organize: "לעשות סדר בבלאגן",
  retention: "שימור וחידוש לקוחות",
};

const LEAD_SOURCE_LABELS: Record<string, string> = {
  "word-of-mouth": "פה לאוזן / המלצות",
  "organic-social": "סושיאל ארגוני",
  "paid-campaigns": "קמפיינים ממומנים",
  outbound: "פניות יזומות",
};

export default async function DashboardPage() {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;
  if (!claims?.sub) redirect("/login");

  const userMetadata = claims.user_metadata as
    | { onboarding_completed?: boolean }
    | undefined;
  // Routing check uses user_metadata to stay in sync with the proxy (which
  // also reads from there). The `profiles` row is the data source — its
  // own `onboarding_completed` column is informational, not the routing key.
  if (userMetadata?.onboarding_completed !== true) {
    redirect("/onboarding");
  }

  const userEmail = (claims.email as string | undefined) ?? "";
  const profile = await getCurrentProfile();

  const occupationLabel =
    profile?.occupation === "other"
      ? profile.occupation_other
      : (profile?.occupation && OCCUPATION_LABELS[profile.occupation]) ?? null;

  return (
    <div className="min-h-screen bg-[#f8f9fc] px-10 py-12" dir="rtl">
      <div className="mx-auto max-w-3xl rounded-[20px] border border-[var(--color-border-soft)] bg-white p-8 shadow-[0_1px_2px_rgba(15,17,21,0.04)]">
        <h1 className="text-[28px] font-bold tracking-tight text-[var(--color-fg)]">
          ברוך הבא ל-Label, {profile?.full_name ?? userEmail}
        </h1>
        <p className="mt-2 text-[15px] text-[var(--color-fg-muted)]">
          התחברת בתור{" "}
          <span dir="ltr" className="font-medium text-[var(--color-fg)]">
            {userEmail}
          </span>
          .
        </p>

        <dl className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="שם העסק / חברה" value={profile?.company_name} />
          <Field label="תחום עיסוק" value={occupationLabel} />
          <Field
            label="כמות לקוחות"
            value={
              profile?.client_volume === "200+" ? "+200" : profile?.client_volume
            }
          />
          <Field
            label="מטרה מרכזית"
            value={
              profile?.main_goal ? MAIN_GOAL_LABELS[profile.main_goal] : null
            }
          />
          <Field
            label="מקורות לידים"
            value={
              profile?.lead_sources && profile.lead_sources.length > 0
                ? profile.lead_sources
                    .map((s) => LEAD_SOURCE_LABELS[s] ?? s)
                    .join(", ")
                : null
            }
            full
          />
        </dl>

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

function Field({
  label,
  value,
  full,
}: {
  label: string;
  value: string | null | undefined;
  full?: boolean;
}) {
  return (
    <div
      className={[
        "rounded-xl border border-[var(--color-border-soft)] bg-[var(--color-bg-soft)] p-4",
        full ? "sm:col-span-2" : "",
      ].join(" ")}
    >
      <dt className="text-[12px] font-medium text-[var(--color-fg-muted)]">
        {label}
      </dt>
      <dd className="mt-1 text-[15px] text-[var(--color-fg)]">
        {value || "—"}
      </dd>
    </div>
  );
}
