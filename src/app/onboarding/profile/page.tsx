import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ProfileStepClient } from "./ProfileStepClient";

export default async function ProfileStepPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) redirect("/login");
  return <ProfileStepClient userId={userId} />;
}
