"use client";

import * as React from "react";
import { ButtonSpinner } from "@/components/ui/Spinner";

/* ===========================================================================
 * Square avatar crop dialog.
 *
 * The codebase has no image processing library — adding `react-easy-crop`
 * or similar would conflict with the project's minimal-dependency
 * footprint (only ~10 runtime deps). So this is a hand-rolled
 * canvas-based cropper: pan with pointer drag, zoom with the slider /
 * wheel, output a JPEG `Blob` at a fixed square resolution.
 *
 * Used wherever the user uploads a profile picture (own profile,
 * team-member dialog, etc.). The host component handles the actual
 * upload after `onCrop(blob)` fires — this dialog just produces the
 * cropped bytes.
 *
 * Output is always a single still frame: `drawImage` copies whatever the
 * browser has decoded at that instant, so an animated source is flattened —
 * and not even to the frame the user was looking at. Hosts therefore filter
 * animated formats before opening this dialog (see lib/avatar-image.ts); if
 * animated avatars are ever wanted, this canvas path is what has to change.
 * ========================================================================= */

const VIEWPORT_PX = 280;
const OUTPUT_PX = 512;
const MAX_ZOOM = 3;

export function AvatarCropDialog({
  open,
  src,
  onCancel,
  onCrop,
  saving = false,
  title = "חיתוך תמונה",
  saveLabel = "שמירה",
}: {
  open: boolean;
  /** Blob URL (from `URL.createObjectURL`) of the file the user picked.
   *  `null` while no file is queued. */
  src: string | null;
  onCancel: () => void;
  /** Called with the cropped image bytes when the user clicks save.
   *  The host runs the actual upload and then closes the dialog. */
  onCrop: (blob: Blob) => void;
  /** When the host is mid-upload, set this to `true` so the save
   *  button shows a spinner and the cancel button locks. */
  saving?: boolean;
  title?: string;
  saveLabel?: string;
}) {
  const imgRef = React.useRef<HTMLImageElement>(null);
  const [naturalSize, setNaturalSize] =
    React.useState<{ w: number; h: number } | null>(null);
  const [userScale, setUserScale] = React.useState(1);
  const [pos, setPos] = React.useState({ x: 0, y: 0 });
  const dragRef = React.useRef<{
    startX: number;
    startY: number;
    basePosX: number;
    basePosY: number;
  } | null>(null);

  // `baseScale` is whatever multiplier makes the image's SHORTER side
  // exactly fill the viewport. At userScale=1 the image fills the
  // viewport edge-to-edge along its shorter axis; the longer axis
  // extends past the viewport and the user pans to choose what
  // shows. At userScale=3 (MAX_ZOOM) the image is 3× larger.
  const baseScale = naturalSize
    ? VIEWPORT_PX / Math.min(naturalSize.w, naturalSize.h)
    : 1;
  const finalScale = baseScale * userScale;
  const displayedW = naturalSize ? naturalSize.w * finalScale : 0;
  const displayedH = naturalSize ? naturalSize.h * finalScale : 0;

  // Reset state every time a new image is opened so the crop
  // dialog doesn't carry over the previous picture's pan/zoom.
  React.useEffect(() => {
    if (!open) return;
    setNaturalSize(null);
    setUserScale(1);
    setPos({ x: 0, y: 0 });
  }, [open, src]);

  // Re-center the image as soon as its natural size arrives. Without
  // this the image briefly renders at (0,0) before the load handler
  // moves it, producing a visible flicker.
  React.useEffect(() => {
    if (!naturalSize) return;
    setPos({
      x: (VIEWPORT_PX - naturalSize.w * baseScale) / 2,
      y: (VIEWPORT_PX - naturalSize.h * baseScale) / 2,
    });
  }, [naturalSize, baseScale]);

  // Clamp pan so the image always covers the viewport (no transparent
  // gaps at the edges). After zooming we re-clamp; otherwise the
  // image could end up scrolled off-edge once the slider drops.
  const clamp = React.useCallback(
    (p: { x: number; y: number }) => ({
      x: Math.min(0, Math.max(VIEWPORT_PX - displayedW, p.x)),
      y: Math.min(0, Math.max(VIEWPORT_PX - displayedH, p.y)),
    }),
    [displayedW, displayedH],
  );

  React.useEffect(() => {
    setPos((prev) => clamp(prev));
  }, [userScale, clamp]);

  function onImgLoad() {
    const img = imgRef.current;
    if (!img) return;
    setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!naturalSize || saving) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      basePosX: pos.x,
      basePosY: pos.y,
    };
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setPos(
      clamp({
        x: dragRef.current.basePosX + dx,
        y: dragRef.current.basePosY + dy,
      }),
    );
  }

  function onPointerUp() {
    dragRef.current = null;
  }

  function onWheel(e: React.WheelEvent<HTMLDivElement>) {
    // Wheel-zoom: scrolling down zooms out, up zooms in. Matches the
    // direction users expect from photo viewers / map UIs.
    if (saving) return;
    const next = Math.min(
      MAX_ZOOM,
      Math.max(1, userScale - e.deltaY * 0.002),
    );
    setUserScale(next);
  }

  async function handleSave() {
    const img = imgRef.current;
    if (!img || !naturalSize) return;
    // Map the viewport back to natural-image coordinates: what we
    // see at (0..VIEWPORT_PX) in screen space corresponds to
    // (-pos.x .. -pos.x+VIEWPORT_PX) in displayed space, which in
    // turn maps back to natural coords by dividing by finalScale.
    const sx = -pos.x / finalScale;
    const sy = -pos.y / finalScale;
    const sw = VIEWPORT_PX / finalScale;
    const sh = VIEWPORT_PX / finalScale;

    const canvas = document.createElement("canvas");
    canvas.width = OUTPUT_PX;
    canvas.height = OUTPUT_PX;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, OUTPUT_PX, OUTPUT_PX);

    // JPEG at quality 0.9 — for a 512×512 avatar this typically
    // produces 30-80 KB which is small enough that storage cost
    // never matters and large enough to look crisp on retina.
    canvas.toBlob(
      (blob) => {
        if (blob) onCrop(blob);
      },
      "image/jpeg",
      0.9,
    );
  }

  if (!open || !src) return null;

  return (
    <div
      // Spec 8 §22 — safe-area floors (home indicator / status bar).
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]"
      dir="rtl"
      onClick={(e) => {
        // Backdrop click cancels — but only if the user hits the
        // outer backdrop, not the dialog body, and only when we're
        // not mid-upload (locking the close keeps the spinner
        // anchored to a stable host).
        if (e.target === e.currentTarget && !saving) onCancel();
      }}
    >
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-[0_12px_40px_rgba(15,17,21,0.18)]">
        <h2 className="mb-1 text-center text-[16px] font-bold text-[var(--color-fg)]">
          {title}
        </h2>
        <p className="mb-4 text-center text-[12px] text-[var(--color-fg-muted)]">
          גרור למיקום • החלק לזום
        </p>

        <div
          className="relative mx-auto touch-none select-none overflow-hidden rounded-2xl border border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]"
          style={{ width: VIEWPORT_PX, height: VIEWPORT_PX }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={onWheel}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            ref={imgRef}
            src={src}
            alt=""
            onLoad={onImgLoad}
            draggable={false}
            style={{
              position: "absolute",
              left: pos.x,
              top: pos.y,
              width: displayedW || "auto",
              height: displayedH || "auto",
              maxWidth: "none",
              maxHeight: "none",
              cursor: dragRef.current ? "grabbing" : "grab",
              userSelect: "none",
            }}
          />
        </div>

        <div className="mt-4 flex items-center gap-3 px-1">
          <span className="text-[12px] font-semibold text-[var(--color-fg-muted)]">
            זום
          </span>
          <input
            type="range"
            min={1}
            max={MAX_ZOOM}
            step={0.01}
            value={userScale}
            disabled={saving || !naturalSize}
            onChange={(e) => setUserScale(parseFloat(e.target.value))}
            className="flex-1 accent-[var(--color-primary)]"
          />
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="rounded-full border border-[var(--color-border-soft)] bg-white px-4 py-2 text-[13px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            ביטול
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || !naturalSize}
            className="relative rounded-full bg-[var(--color-primary)] px-5 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:cursor-not-allowed disabled:opacity-70"
          >
            <span className={saving ? "invisible" : ""}>{saveLabel}</span>
            <ButtonSpinner loading={saving} size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
