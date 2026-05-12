import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export default async function Home() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) redirect("/login");
  const onboarded =
    (claims.user_metadata as { onboarding_completed?: boolean } | undefined)
      ?.onboarding_completed === true;
  redirect(onboarded ? "/dashboard" : "/onboarding");
}
