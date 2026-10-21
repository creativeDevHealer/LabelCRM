import { createClient } from "@/lib/supabase/server";
import { ANONYMOUS_DRAFT_ID } from "@/lib/onboarding/draft";
import { ActivityStepClient } from "./ActivityStepClient";

export default async function ActivityStepPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  // Dev Corrections 13 — the last question before Sign Up.
  const userId = data?.claims?.sub;
  return (
    <ActivityStepClient
      userId={userId ?? ANONYMOUS_DRAFT_ID}
      signedIn={Boolean(userId)}
    />
  );
}
