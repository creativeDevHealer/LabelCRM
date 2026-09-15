"use client";

import * as React from "react";
import { XIcon } from "@/components/icons";
import { usePrefersReducedMotion } from "@/components/walkthrough/hooks";
import {
  WELCOME_COPY,
  parseWelcomeVideo,
  type WelcomeVideo,
} from "@/lib/walkthrough/welcome";

/**
 * First-login welcome popup — Spec 8 §2.
 *
 * Opened by WalkthroughHost (which owns the when: first login only, before
 * the initial tour, never over the checkout celebration). This component is
 * only the what: title, a 16:9 video area, and a CTA that plays the video in
 * place — no navigation, no new tab.
 *
 * Phones get a full-width sheet docked to the bottom (CTA in thumb reach);
 * sm+ a centred card. Visual language follows BillingSuccessDialog.
 */

/** Decorative dots over the header gradient. Static positions (no random
 *  values during render). */
const DOTS: Array<{ top: string; right: string; size: number; opacity: number }> = [
  { top: "14%", right: "10%", size: 4, opacity: 0.9 },
  { top: "34%", right: "22%", size: 3, opacity: 0.6 },
  { top: "10%", right: "44%", size: 3, opacity: 0.7 },
  { top: "28%", right: "62%", size: 4, opacity: 0.5 },
  { top: "12%", right: "80%", size: 3, opacity: 0.8 },
  { top: "56%", right: "88%", size: 4, opacity: 0.6 },
  { top: "62%", right: "52%", size: 2, opacity: 0.8 },
];

export function WelcomeDialog({
  videoUrl,
  onClose,
}: {
  /** `NEXT_PUBLIC_WELCOME_VIDEO_URL`; null in the QA preview before the
   *  video exists, which shows a placeholder frame. */
  videoUrl: string | null;
  onClose: () => void;
}) {
  const video = React.useMemo(() => parseWelcomeVideo(videoUrl), [videoUrl]);
  const [playing, setPlaying] = React.useState(false);
  const ctaRef = React.useRef<HTMLButtonElement>(null);
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const titleId = React.useId();
  const bodyId = React.useId();

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  React.useEffect(() => {
    ctaRef.current?.focus({ preventScroll: true });
  }, []);

  const play = () => {
    setPlaying(true);
    // A direct file is already mounted, so it can start inside this tap —
    // iOS only allows unmuted playback from within the gesture itself.
    void videoRef.current?.play().catch(() => {});
  };

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      className="dialog-anim-backdrop fixed inset-0 z-[250] flex items-end justify-center bg-black/40 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="dialog-anim-card scrollbar-modern relative max-h-[100dvh] w-full overflow-y-auto rounded-t-3xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.3)] sm:max-w-[520px] sm:rounded-3xl"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <Confetti />

        <div className="relative bg-gradient-to-bl from-[#c9ccf5] via-[#dfe1f8] to-[#eeeffc] px-6 pb-6 pt-7 sm:px-7">
          {DOTS.map((d, i) => (
            <span
              key={i}
              aria-hidden="true"
              className="absolute rounded-full bg-white"
              style={{
                top: d.top,
                right: d.right,
                width: d.size,
                height: d.size,
                opacity: d.opacity,
              }}
            />
          ))}
          <button
            type="button"
            onClick={onClose}
            aria-label={WELCOME_COPY.close}
            className="absolute left-3 top-3 z-20 grid h-10 w-10 place-items-center rounded-full text-[var(--color-fg)] transition-colors hover:bg-white/60"
          >
            <XIcon size={18} />
          </button>
          <h2
            id={titleId}
            className="relative pe-10 text-[24px] font-extrabold leading-tight text-[var(--color-fg)] sm:text-[26px]"
          >
            {WELCOME_COPY.title}
          </h2>
          <p
            id={bodyId}
            className="relative mt-2 text-[14.5px] leading-relaxed text-[var(--color-fg-muted)]"
          >
            {WELCOME_COPY.body}
          </p>
        </div>

        <div className="px-6 pt-5 sm:px-7">
          <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-[#0f1115]">
            <VideoArea
              video={video}
              playing={playing}
              videoRef={videoRef}
              onPlay={play}
            />
          </div>
        </div>

        <div className="px-6 pb-6 pt-5 sm:px-7 sm:pb-7">
          {playing ? (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-[52px] w-full items-center justify-center rounded-2xl border border-[var(--color-border)] bg-white text-[15px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              {WELCOME_COPY.close}
            </button>
          ) : (
            <button
              ref={ctaRef}
              type="button"
              onClick={play}
              className="inline-flex h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[var(--color-primary)] text-[15px] font-semibold text-white transition-opacity hover:opacity-90"
            >
              <PlayGlyph size={14} />
              <span>{WELCOME_COPY.cta}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function VideoArea({
  video,
  playing,
  videoRef,
  onPlay,
}: {
  video: WelcomeVideo | null;
  playing: boolean;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  onPlay: () => void;
}) {
  return (
    <>
      {/* A file is mounted up front (metadata only) so play() can run inside
          the CTA's tap; an embed only mounts once asked for, so an unwatched
          popup never loads a third-party player. */}
      {video?.kind === "file" && (
        <video
          ref={videoRef}
          src={video.src}
          preload="metadata"
          playsInline
          controls={playing}
          className="absolute inset-0 h-full w-full bg-black object-contain"
        />
      )}
      {playing && video?.kind === "embed" && (
        <iframe
          src={video.src}
          title={WELCOME_COPY.title}
          allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
          allowFullScreen
          className="absolute inset-0 h-full w-full border-0"
        />
      )}
      {playing && !video && (
        <div className="absolute inset-0 grid place-items-center px-6 text-center text-[14px] font-medium text-white/80">
          {WELCOME_COPY.placeholder}
        </div>
      )}
      {!playing && (
        // Poster. Mouse/touch convenience only — the CTA below is the
        // keyboard / screen-reader control for the same action.
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={onPlay}
          className="group absolute inset-0 grid place-items-center bg-gradient-to-br from-[#2b2f5c] via-[#1c1f3a] to-[#0f1115]"
        >
          <span className="grid h-16 w-16 place-items-center rounded-full bg-white/95 text-[var(--color-fg)] shadow-[0_8px_24px_rgba(0,0,0,0.35)] transition-transform group-hover:scale-105 motion-reduce:transition-none">
            <PlayGlyph size={22} />
          </span>
        </button>
      )}
    </>
  );
}

function PlayGlyph({ size }: { size: number }) {
  // Media glyphs are not mirrored in RTL — play points right everywhere.
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
    </svg>
  );
}

const CONFETTI_COLORS = ["#8b9bff", "#f7b733", "#ff7eb3", "#4fd1a5", "#6ec3ff"];
const CONFETTI_MS = 2200;

/**
 * A short confetti burst on open — canvas, no dependency, one burst, then the
 * canvas is cleared and the loop stops. Skipped entirely for
 * prefers-reduced-motion.
 */
function Confetti() {
  const reduced = usePrefersReducedMotion();
  const ref = React.useRef<HTMLCanvasElement>(null);

  React.useEffect(() => {
    if (reduced) return;
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const { width, height } = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.scale(dpr, dpr);

    const pieces = Array.from({ length: 70 }, (_, i) => ({
      x: width / 2 + (Math.random() - 0.5) * width * 0.5,
      y: height * 0.2,
      vx: (Math.random() - 0.5) * 7,
      vy: -(Math.random() * 6 + 3),
      size: Math.random() * 5 + 4,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.3,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
    }));

    const start = performance.now();
    let last = start;
    let raf = 0;
    const frame = (now: number) => {
      // Frame-rate independent: a 120Hz screen must not run it twice as fast.
      const dt = Math.min(2, (now - last) / 16.67);
      last = now;
      const t = now - start;
      ctx.clearRect(0, 0, width, height);
      if (t >= CONFETTI_MS) return;
      ctx.globalAlpha = Math.min(1, (CONFETTI_MS - t) / (CONFETTI_MS * 0.4));
      for (const p of pieces) {
        p.vy += 0.18 * dt;
        p.vx *= Math.pow(0.99, dt);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        ctx.restore();
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [reduced]);

  if (reduced) return null;
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 h-full w-full"
    />
  );
}
