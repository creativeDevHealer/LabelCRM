import * as React from "react";
import { Sidebar } from "@/components/dashboard/Sidebar";
import { Header } from "@/components/dashboard/Header";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/db/profile";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Auth is already enforced by middleware before /dashboard renders, so we
  // can trust that claims.sub exists here. Fall back to empty string just in
  // case — Sidebar will then skip localStorage persistence.
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub ?? "";
  const email = (data?.claims?.email as string | undefined) ?? "";
  const profile = await getCurrentProfile();

  // Name fallback chain: profiles.full_name (set during onboarding) →
  // OAuth metadata (Google etc. store the display name here) → email.
  const userMeta =
    (data?.claims?.user_metadata as
      | { full_name?: string; name?: string }
      | undefined) ?? {};
  const fullName =
    profile?.full_name?.trim() ||
    userMeta.full_name?.trim() ||
    userMeta.name?.trim() ||
    email;

  return (
    <div
      dir="rtl"
      className="flex h-dvh overflow-hidden bg-[var(--color-bg-soft)]"
    >
      <Sidebar userId={userId} />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Header fullName={fullName} />
        <main className="scrollbar-modern flex-1 overflow-y-auto bg-white">
          {children}
        </main>
      </div>
    </div>
  );
}
