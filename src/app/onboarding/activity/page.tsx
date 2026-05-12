import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ActivityStepClient } from "./ActivityStepClient";

export default async function ActivityStepPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) redirect("/login");
  return <ActivityStepClient userId={userId} />;
}
