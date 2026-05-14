import * as React from "react";
import { Sidebar } from "@/components/dashboard/Sidebar";
import { createClient } from "@/lib/supabase/server";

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

  return (
    <div
      dir="rtl"
      className="flex h-dvh overflow-hidden bg-[var(--color-bg-soft)]"
    >
      <Sidebar userId={userId} />
      <main className="scrollbar-modern flex-1 overflow-y-auto">
        {children}
      </main>
    </div>
  );
}
