import { createClient } from "@/lib/supabase/server";
import { ANONYMOUS_DRAFT_ID } from "@/lib/onboarding/draft";
import { ProfileStepClient } from "./ProfileStepClient";

export default async function ProfileStepPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  // Dev Corrections 13 — reachable before Sign Up; the draft is keyed
  // anonymously until there is an account.
  const userId = data?.claims?.sub ?? ANONYMOUS_DRAFT_ID;

  // Google sign-ins arrive with the account's name in user_metadata
  // (`full_name`, or `name` on some providers) — pre-fill it rather than make
  // the user type what we already know. Same lookup order as auth/callback.
  const meta = (data?.claims?.user_metadata ?? {}) as {
    full_name?: unknown;
    name?: unknown;
  };
  const suggestedName =
    [meta.full_name, meta.name]
      .find((v): v is string => typeof v === "string" && v.trim() !== "")
      ?.trim() ?? "";

  return (
    <ProfileStepClient
      userId={userId}
      suggestedName={suggestedName}
      signedIn={userId !== ANONYMOUS_DRAFT_ID}
    />
  );
}
