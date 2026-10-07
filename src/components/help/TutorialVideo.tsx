"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import {
  tutorialEmbedUrl,
  type TutorialVideo,
} from "@/lib/help/tutorial-videos";

/** The YouTube player for a tutorial, 16:9 and full width. */
export function TutorialPlayer({
  video,
  autoplay = false,
}: {
  video: TutorialVideo;
  autoplay?: boolean;
}) {
  return (
    <div className="relative w-full overflow-hidden rounded-2xl bg-black pt-[56.25%]">
      <iframe
        src={`${tutorialEmbedUrl(video)}${autoplay ? "&autoplay=1" : ""}`}
        title={video.title}
        loading="lazy"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
        className="absolute inset-0 h-full w-full border-0"
      />
    </div>
  );
}

/**
 * "סרטון הדרכה" — opens the tutorial in a popup above whatever opened it
 * (usually an integration window, itself a dialog).
 */
export function TutorialVideoButton({
  video,
  className = "",
}: {
  video: TutorialVideo;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={[
          "inline-flex h-9 shrink-0 items-center gap-2 rounded-full border border-[var(--color-primary)]/40 bg-[var(--color-primary-bg)] px-3.5 text-[13px] font-semibold text-[var(--color-primary-accessible)] transition-colors hover:bg-[var(--color-primary)]/20",
          className,
        ].join(" ")}
      >
        <PlayGlyph />
        <span>סרטון הדרכה</span>
      </button>
      {open && (
        <TutorialVideoDialog video={video} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

export function TutorialVideoDialog({
  video,
  onClose,
}: {
  video: TutorialVideo;
  onClose: () => void;
}) {
  // Capture phase on window, so Escape closes only the video and never
  // reaches the integration window's own Escape handler underneath.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={video.title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[210] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        className="dialog-anim-card w-full max-w-[880px] rounded-3xl bg-white p-4 shadow-[0_20px_60px_rgba(15,17,21,0.35)] sm:p-6"
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div className="min-w-0 text-right">
            <h2 className="text-[17px] font-bold text-[var(--color-fg)]">
              {video.title}
            </h2>
            <p className="mt-0.5 text-[13px] text-[var(--color-fg-muted)]">
              {video.description}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגירת הסרטון"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <TutorialPlayer video={video} autoplay />
      </div>
    </div>,
    document.body,
  );
}

export function PlayGlyph({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.6-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14z" />
    </svg>
  );
}
