import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import LandingPage from "@/components/landing/LandingPage";
import { FunnelBeacon } from "@/components/tracking/FunnelBeacon";

export default async function Home() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;

  // Signed-in visitors are punted straight to the app; logged-out visitors
  // get the public marketing landing page.
  if (claims?.sub) {
    const onboarded =
      (claims.user_metadata as { onboarding_completed?: boolean } | undefined)
        ?.onboarding_completed === true;
    redirect(onboarded ? "/dashboard" : "/onboarding");
  }

  return (
    <>
      <FunnelBeacon event="landing_page_viewed" />
      <LandingPage />
    </>
  );
}
