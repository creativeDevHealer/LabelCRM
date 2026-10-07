import type { Metadata } from "next";
import {
  TUTORIAL_TOPICS,
  TUTORIAL_VIDEOS,
} from "@/lib/help/tutorial-videos";
import { TutorialPlayer } from "@/components/help/TutorialVideo";

export const metadata: Metadata = { title: "ספריית תוכן" };

/**
 * "ספריית תוכן" — every tutorial video, embedded and grouped by topic
 * (client video-library brief, 2026-10-08). Reached from the sidebar's Help
 * menu. The list is `lib/help/tutorial-videos.ts`, the same one the
 * integration windows' "סרטון הדרכה" buttons read.
 */
export default function ContentLibraryPage() {
  return (
    <div dir="rtl" className="px-4 pb-12 pt-8 sm:px-8">
      <div className="text-right">
        <h1 className="text-[24px] font-bold text-[var(--color-fg)]">
          ספריית תוכן
        </h1>
        <p className="mt-1 text-[14px] text-[var(--color-fg-muted)]">
          סרטוני הדרכה קצרים לחיבור הכלים שלכם ולעבודה עם Label.
        </p>
      </div>

      {TUTORIAL_TOPICS.map((topic) => {
        const videos = TUTORIAL_VIDEOS.filter((v) => v.topic === topic.id);
        if (videos.length === 0) return null;
        return (
          <section key={topic.id} className="mt-8">
            <h2 className="text-right text-[17px] font-bold text-[var(--color-fg)]">
              {topic.title}
            </h2>
            <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-2">
              {videos.map((video) => (
                <article
                  key={video.id}
                  className="rounded-3xl border border-[var(--color-border-soft)] bg-white p-4 shadow-[0_1px_2px_rgba(15,17,21,0.04)]"
                >
                  <TutorialPlayer video={video} />
                  <h3 className="mt-3 text-right text-[15px] font-bold text-[var(--color-fg)]">
                    {video.title}
                  </h3>
                  <p className="mt-0.5 text-right text-[13px] text-[var(--color-fg-muted)]">
                    {video.description}
                  </p>
                </article>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
