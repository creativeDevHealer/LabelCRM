"use client";

import * as React from "react";
import {
  TUTORIAL_TOPICS,
  TUTORIAL_VIDEOS,
  type TutorialTopic,
} from "@/lib/help/tutorial-videos";
import { TutorialPlayer } from "@/components/help/TutorialVideo";
import { CategoryGlyph } from "@/components/dashboard/IntegrationsView";

type Filter = TutorialTopic | "all";

/**
 * "ספריית תוכן" body — topic pills styled exactly like the integrations
 * screen's category filter, then the videos. "הכל" keeps the per-topic
 * headings; a single topic shows just its videos.
 */
export function ContentLibraryView() {
  const [filter, setFilter] = React.useState<Filter>("all");

  const pills: { id: Filter; label: string }[] = [
    { id: "all", label: "הכל" },
    ...TUTORIAL_TOPICS.filter((t) =>
      TUTORIAL_VIDEOS.some((v) => v.topic === t.id),
    ).map((t) => ({ id: t.id, label: t.title })),
  ];

  const topics =
    filter === "all"
      ? TUTORIAL_TOPICS
      : TUTORIAL_TOPICS.filter((t) => t.id === filter);

  return (
    <>
      <div className="flex flex-wrap items-center justify-start gap-2.5 border-t border-[var(--color-border-soft)] px-4 py-5 sm:px-8">
        {pills.map((p) => {
          const active = p.id === filter;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setFilter(p.id)}
              aria-pressed={active}
              className={[
                "inline-flex h-9 items-center gap-2 rounded-full px-5 text-[13px] font-semibold transition-colors",
                active
                  ? "bg-[#0F1115] text-white"
                  : "border border-[var(--color-border)] bg-white text-[var(--color-fg)] hover:bg-[var(--color-bg-soft)]",
              ].join(" ")}
            >
              <TopicGlyph topic={p.id} />
              <span>{p.label}</span>
            </button>
          );
        })}
      </div>

      <div className="px-4 pb-12 sm:px-8">
        {topics.map((topic, i) => {
          const videos = TUTORIAL_VIDEOS.filter((v) => v.topic === topic.id);
          if (videos.length === 0) return null;
          return (
            <section key={topic.id} className={i === 0 ? "mt-2" : "mt-8"}>
              {filter === "all" && (
                <h2 className="mb-4 text-right text-[17px] font-bold text-[var(--color-fg)]">
                  {topic.title}
                </h2>
              )}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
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
    </>
  );
}

function TopicGlyph({ topic }: { topic: Filter }) {
  if (topic === "all") return <CategoryGlyph kind="all" />;
  if (topic === "communication") return <CategoryGlyph kind="chat" />;
  if (topic === "calendar") return <CategoryGlyph kind="calendar" />;
  // Leads — a funnel; the integrations set has no leads icon.
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 4h18l-7 8.5V19l-4 1.5v-8L3 4z" />
    </svg>
  );
}
