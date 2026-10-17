import type { Metadata } from "next";
import { getCurrentProfile } from "@/lib/db/profile";
import { buildHelpUrl } from "@/lib/support/help-link";

export const metadata: Metadata = { title: "ספריית תוכן" };

/**
 * "ספריית תוכן" — the Label Academy (client, 2026-10-18), reached from the
 * sidebar's Help menu.
 *
 * The academy is the client's own self-contained page, served unchanged from
 * `public/academy/index.html` and framed here, so a new version from them is a
 * file swap rather than a re-port. Only two edits were made to their file: the
 * fonts point at our `/fonts` copies (their links were build-hashed
 * `/_next/static` URLs that break on every deploy), and "דברו איתנו" reads
 * its target from `?help=`.
 *
 * Query params it understands:
 *   - `location_id` — keys the "watched" progress it keeps in localStorage,
 *     so two people sharing a browser do not share progress.
 *   - `help` — the support form, pre-filled like the sidebar's Help link.
 *
 * The integration windows' "סרטון הדרכה" buttons still read
 * `lib/help/tutorial-videos.ts`; that list is independent of this page.
 */
export default async function ContentLibraryPage() {
  const profile = await getCurrentProfile();
  const params = new URLSearchParams({
    location_id: profile?.id ?? "default",
    help: buildHelpUrl(profile?.phone ?? "", profile?.email ?? ""),
  });

  return (
    <iframe
      src={`/academy/index.html?${params.toString()}`}
      title="ספריית תוכן"
      // fullscreen for the YouTube player inside the academy's modal.
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      allowFullScreen
      className="block h-full w-full border-0"
    />
  );
}
