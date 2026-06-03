"use client";

import * as React from "react";
import { CheckIcon, XIcon } from "@/components/icons";
import { submitSignatureAction } from "@/app/dashboard/documents/actions";
import type { CrmDocument } from "@/lib/db/document-types";

type Props = {
  document: CrmDocument;
  pdfUrl: string | null;
};

/**
 * Public-facing signing page. Renders the source PDF inside an iframe, draws
 * the signature box at the same fractional coordinates the sender placed it,
 * and opens a signature-pad modal on click. Submitted PNG is persisted via
 * server action (RLS allows updates while signed_at is null).
 */
export function SignClient({ document: doc, pdfUrl }: Props) {
  const [padOpen, setPadOpen] = React.useState(false);
  const [signed, setSigned] = React.useState(!!doc.signedAt);
  const [signatureData, setSignatureData] = React.useState<string | null>(
    doc.signatureData,
  );
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Compare against "now" once at mount so the render itself stays pure.
  const [expired] = React.useState(
    () =>
      doc.expiresAt != null &&
      new Date(doc.expiresAt).getTime() < Date.now(),
  );

  const submit = async (dataUrl: string) => {
    setSubmitting(true);
    setError(null);
    const res = await submitSignatureAction(doc.signToken!, dataUrl);
    setSubmitting(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    setSignatureData(dataUrl);
    setSigned(true);
    setPadOpen(false);
  };

  return (
    <div
      dir="rtl"
      className="flex min-h-dvh flex-col bg-[var(--color-bg-soft)]"
    >
      <header className="border-b border-[var(--color-border-soft)] bg-white px-6 py-4">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/assets/logo.svg" alt="Label" height={28} className="h-7" />
          <div className="text-right">
            <h1 className="text-[16px] font-bold text-[var(--color-fg)]">
              {doc.title || "מסמך לחתימה"}
            </h1>
            <p className="text-[12px] text-[var(--color-fg-muted)]">
              #{doc.docNumber}
              {doc.recipientName && (
                <> · עבור {doc.recipientName}</>
              )}
            </p>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-6 py-6">
        {signed && (
          <div className="flex items-center justify-center gap-3 rounded-2xl bg-[#D1FADF]/40 px-4 py-3 text-[14px] font-semibold text-[#027A48]">
            <CheckIcon size={18} />
            המסמך נחתם בהצלחה. תודה!
          </div>
        )}
        {expired && !signed && (
          <div className="flex items-center justify-center gap-3 rounded-2xl bg-[#FFE4EC] px-4 py-3 text-[14px] font-semibold text-[#C81E4E]">
            <XIcon size={18} />
            תוקף הקישור פג. אנא פנו לשולח לקבלת קישור חדש.
          </div>
        )}
        {doc.notes && (
          <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white p-4 text-[13px] text-[var(--color-fg)]">
            <p className="mb-1 font-semibold">הערות השולח</p>
            <p className="whitespace-pre-wrap text-[var(--color-fg-muted)]">
              {doc.notes}
            </p>
          </div>
        )}

        <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white p-4">
          <div
            className="relative mx-auto overflow-hidden rounded-xl border border-[var(--color-border)] bg-white"
            style={{
              aspectRatio: "210 / 297",
              maxWidth: 720,
            }}
          >
            {pdfUrl ? (
              <iframe
                src={`${pdfUrl}#toolbar=0&navpanes=0&scrollbar=0&zoom=page-fit`}
                title="מסמך לחתימה"
                className="absolute inset-0 h-full w-full"
              />
            ) : (
              <div className="absolute inset-0 grid place-items-center text-[13px] text-[var(--color-fg-muted)]">
                אין קובץ PDF
              </div>
            )}
            {doc.signatureBox && (
              <button
                type="button"
                onClick={() => !signed && !expired && setPadOpen(true)}
                disabled={signed || expired}
                className={[
                  "absolute rounded-md border-2 transition-colors",
                  signed
                    ? "border-transparent"
                    : expired
                      ? "cursor-not-allowed border-dashed border-[var(--color-fg-subtle)] bg-white/40"
                      : "cursor-pointer border-dashed border-[var(--color-primary)] bg-[var(--color-primary-bg)]/70 hover:bg-[var(--color-primary-bg)]",
                ].join(" ")}
                style={{
                  left: `${doc.signatureBox.x * 100}%`,
                  top: `${doc.signatureBox.y * 100}%`,
                  width: `${doc.signatureBox.w * 100}%`,
                  height: `${doc.signatureBox.h * 100}%`,
                }}
              >
                {signatureData ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={signatureData}
                    alt="חתימה"
                    className="h-full w-full object-contain p-1"
                  />
                ) : (
                  <span className="text-center text-[11px] font-semibold leading-tight text-[var(--color-primary-strong)]">
                    לחצו כאן
                    <br />
                    לחתימה
                  </span>
                )}
              </button>
            )}
          </div>
        </div>

        {!signed && !expired && (
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setPadOpen(true)}
              className="inline-flex h-12 items-center gap-2 rounded-2xl bg-[var(--color-primary)] px-6 text-[15px] font-semibold text-white shadow-[0px_1px_2px_rgba(55,93,251,0.08),inset_0px_-2px_2px_rgba(0,0,0,0.16)] transition-opacity hover:opacity-90"
            >
              חתימה דיגיטלית
            </button>
          </div>
        )}

        {error && (
          <p className="text-center text-[13px] font-medium text-[#FF2056]">
            {error}
          </p>
        )}
      </main>

      {padOpen && (
        <SignaturePadDialog
          submitting={submitting}
          onCancel={() => setPadOpen(false)}
          onSubmit={submit}
        />
      )}
    </div>
  );
}

/**
 * Modal signature pad. Draws on a 600x200 canvas with pointer events, then
 * exports the result as a PNG data URL.
 */
function SignaturePadDialog({
  submitting,
  onCancel,
  onSubmit,
}: {
  submitting: boolean;
  onCancel: () => void;
  onSubmit: (dataUrl: string) => void;
}) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const [hasInk, setHasInk] = React.useState(false);
  const drawing = React.useRef(false);
  const last = React.useRef<{ x: number; y: number } | null>(null);

  React.useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = "#0F1115";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = 2.4;
  }, []);

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current!;
    const rect = c.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * c.width,
      y: ((e.clientY - rect.top) / rect.height) * c.height,
    };
  };

  const start = (e: React.PointerEvent<HTMLCanvasElement>) => {
    drawing.current = true;
    last.current = pos(e);
    (e.target as Element).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const c = canvasRef.current!;
    const ctx = c.getContext("2d")!;
    const p = pos(e);
    if (last.current) {
      ctx.beginPath();
      ctx.moveTo(last.current.x, last.current.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
    last.current = p;
    setHasInk(true);
  };
  const end = () => {
    drawing.current = false;
    last.current = null;
  };

  const clear = () => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    setHasInk(false);
  };

  const confirm = () => {
    const c = canvasRef.current;
    if (!c) return;
    onSubmit(c.toDataURL("image/png"));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="dialog-anim-backdrop fixed inset-0 z-[90] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        className="dialog-anim-card w-full max-w-[640px] overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-5 py-4">
          <button
            type="button"
            onClick={onCancel}
            aria-label="סגור"
            className="grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            <XIcon size={18} />
          </button>
          <h3 className="text-[16px] font-bold text-[var(--color-fg)]">
            חתימה דיגיטלית
          </h3>
        </div>

        <div className="p-5">
          <p className="mb-3 text-right text-[12px] text-[var(--color-fg-muted)]">
            חתום כאן באמצעות העכבר או המגע. החתימה תוטבע במסמך במיקום שנקבע.
          </p>
          <canvas
            ref={canvasRef}
            width={600}
            height={200}
            onPointerDown={start}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            className="block w-full touch-none rounded-xl border border-[var(--color-border)] bg-white"
            style={{ aspectRatio: "3 / 1" }}
          />
        </div>

        <div className="flex items-center justify-between border-t border-[var(--color-border-soft)] px-5 py-4">
          <button
            type="button"
            onClick={confirm}
            disabled={!hasInk || submitting}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-[var(--color-fg)] px-5 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {submitting ? "שולח…" : "אישור חתימה"}
          </button>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={clear}
              disabled={submitting}
              className="text-[13px] font-medium text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)] disabled:opacity-50"
            >
              נקה חתימה
            </button>
            <button
              type="button"
              onClick={onCancel}
              disabled={submitting}
              className="text-[13px] font-medium text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)] disabled:opacity-50"
            >
              ביטול
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
