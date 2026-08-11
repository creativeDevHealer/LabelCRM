"use server";

/** §30 — persist a customer's banner dismissal. */

import { createClient } from "@/lib/supabase/server";
import { dismissAnnouncement } from "@/lib/superadmin/announcements";

export async function dismissAnnouncementAction(
  announcementId: string,
): Promise<{ error?: string }> {
  // The user id comes from the session, never from the client: otherwise
  // anyone could mark an announcement dismissed on someone else's behalf.
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) return { error: "not signed in" };
  return dismissAnnouncement(announcementId, userId);
}
