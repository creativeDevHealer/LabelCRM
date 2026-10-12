import type { Metadata } from "next";
import { ContentLibraryView } from "@/components/help/ContentLibraryView";

export const metadata: Metadata = { title: "ספריית תוכן" };

/**
 * "ספריית תוכן" — every tutorial video, embedded and filterable by topic
 * (client video-library brief, 2026-10-08). Reached from the sidebar's Help
 * menu. The list is `lib/help/tutorial-videos.ts`, the same one the
 * integration windows' "סרטון הדרכה" buttons read.
 */
export default function ContentLibraryPage() {
  return (
    <div dir="rtl" className="bg-white">
      <div className="px-4 pb-4 pt-8 text-right sm:px-8">
        <h1 className="text-[24px] font-bold text-[var(--color-fg)]">
          ספריית תוכן
        </h1>
        <p className="mt-1 text-[14px] text-[var(--color-fg-muted)]">
          סרטוני הדרכה קצרים לחיבור הכלים שלכם ולעבודה עם Label.
        </p>
      </div>
      <ContentLibraryView />
    </div>
  );
}
