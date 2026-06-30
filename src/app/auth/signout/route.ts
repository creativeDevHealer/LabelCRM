import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { recordActivity } from "@/lib/activity-log";

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  // Capture claims BEFORE signOut so we can write the activity row
  // against the right user — once signOut runs, auth.uid() is null.
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  const email = (claims?.claims?.email as string | undefined) ?? "";
  const meta = (claims?.claims?.user_metadata as
    | { full_name?: string; name?: string }
    | undefined) ?? {};
  const name = meta.full_name ?? meta.name ?? "";

  if (userId) {
    // Best-effort audit trail for signout. Recorded while we still
    // have a session so RLS lets the insert through.
    await recordActivity({
      status: "success",
      userId,
      actorEmail: email,
      actorName: name,
    });
  }

  await supabase.auth.signOut();
  const { origin } = new URL(request.url);
  return NextResponse.redirect(`${origin}/login`, { status: 303 });
}
