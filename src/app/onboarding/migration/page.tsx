import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { MigrationStepClient } from "./MigrationStepClient";

export default async function MigrationStepPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) redirect("/login");
  return <MigrationStepClient userId={userId} />;
}
