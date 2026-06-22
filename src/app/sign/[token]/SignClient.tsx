"use client";

import * as React from "react";
import { CheckIcon, XIcon } from "@/components/icons";
import { ButtonSpinner } from "@/components/ui/Spinner";
import { submitSignatureAction } from "@/app/dashboard/documents/actions";
import {
  documentSignatureFields,
  signatureFieldLabel,
  type CrmDocument,
} from "@/lib/db/document-types";

type Props = {
  document: CrmDocument;
  pdfUrl: string | null;
};

/**
 * Public-facing signing page. Renders the source PDF inside an iframe, draws
 * each signature-field rectangle at the same fractional coordinates the
 * sender placed it, and opens a signature-pad modal on click. A document
 * with N fields requires all N to be filled before submission completes;
 * partial submissions are kept locally so the recipient can fill them in
 * any order, then a single final POST writes the whole bundle.
 */
export function SignClient({ document: doc, pdfUrl }: Props) {
  const fields = React.useMemo(() => documentSignatureFields(doc), [doc]);
  // Local map of fieldId → captured PNG. Empty until the recipient signs;
  // each "Sign" tap fills one entry. Pre-populates from any fields that
  // were persisted as already-signed (resuming a partial sign session).
  const [signatures, setSignatures] = React.useState<Record<string, string>>(
    () =>
      Object.fromEntries(
        fields
          .filter((f) => f.signedData)
          .map((f) => [f.id, f.signedData!]),
      ),
  );
  const [padField, setPadField] = React.useState<string | null>(null);
  const [signed, setSigned] = React.useState(!!doc.signedAt);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Compare against "now" once at mount so the render itself stays pure.
  // expiresAt is stored as text: either "YYYY-MM-DD" (date only) or
  // "YYYY-MM-DDTHH:MM" (date + time). A naive `new Date("YYYY-MM-DD")`
  // parses as UTC midnight, which for any timezone east of UTC is already
  // in the past for most of the local day — so a "today" expiration would
  // wrongly report expired all day. We instead interpret date-only as
  // end-of-day in the user's local timezone.
  const [expired] = React.useState(() => {
    const raw = doc.expiresAt;
    if (!raw) return false;
    if (raw.includes("T")) {
      const ms = new Date(raw).getTime();
      return Number.isFinite(ms) && ms < Date.now();
    }
    const [y, m, d] = raw.split("-").map(Number);
    if (!y || !m || !d) return false;
    return new Date(y, m - 1, d, 23, 59, 59, 999).getTime() < Date.now();
  });

  // Default to the page that holds the first unfilled field, falling back
  // to page 1 when everything is already done.
  const initialPage = React.useMemo(() => {
    const firstUnfilled = fields.find((f) => !signatures[f.id]);
    return firstUnfilled?.page ?? fields[0]?.page ?? 1;
    // We only seed once at mount; subsequent fills don't move the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [currentPage, setCurrentPage] = React.useState<number>(initialPage);

  const allSigned =
    fields.length > 0 && fields.every((f) => signatures[f.id]);
  const filledCount = fields.filter((f) => signatures[f.id]).length;

  const submit = async () => {
    if (!allSigned) {
      setError("יש למלא את כל מקומות החתימה לפני השליחה");
      return;
    }
    setSubmitting(true);
    setError(null);
    const res = await submitSignatureAction(doc.signToken!, signatures);
    setSubmitting(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    setSigned(true);
  };

  const onPadSubmit = (dataUrl: string) => {
    if (!padField) return;
    const signedFieldId = padField;
    setSignatures((prev) => {
      const next = { ...prev, [signedFieldId]: dataUrl };
      // Auto-advance to the page of the next unfilled field. Without this
      // the recipient is stuck staring at the just-signed page wondering
      // where the other signatures live; the page nav buttons are easy to
      // miss when only one is shown at a time.
      const nextUnfilled = fields.find((f) => !next[f.id]);
      if (nextUnfilled && nextUnfilled.page !== currentPage) {
        setCurrentPage(nextUnfilled.page);
      }
      return next;
    });
    setPadField(null);
    setError(null);
  };

  const fieldsOnPage = fields
    .map((f, i) => ({ f, i }))
    .filter(({ f }) => f.page === currentPage);
  const hasMultiPage = fields.some((f) => f.page !== fields[0]?.page);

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
          <div className="flex flex-col items-center justify-center gap-3 rounded-2xl bg-[#D1FADF]/40 px-4 py-4 text-[14px] font-semibold text-[#027A48]">
            <div className="flex items-center justify-center gap-3">
              <CheckIcon size={18} />
              <span>המסמך נחתם בהצלחה. תודה!</span>
            </div>
            <a
              href={`/api/sign/${doc.signToken}/signed-pdf`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-white px-4 text-[13px] font-semibold text-[#027A48] shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition-opacity hover:opacity-90"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <path d="M7 10l5 5 5-5" />
                <path d="M12 15V3" />
              </svg>
              הורד עותק חתום
            </a>
          </div>
        )}
        {expired && !signed && (
          <div className="flex items-center justify-center gap-3 rounded-2xl bg-[#FFE4EC] px-4 py-3 text-[14px] font-semibold text-[#C81E4E]">
            <XIcon size={18} />
            תוקף הקישור פג. אנא פנו לשולח לקבלת קישור חדש.
          </div>
        )}
        {!signed && !expired && fields.length > 1 && (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-[var(--color-border-soft)] bg-white px-4 py-2 text-[13px] text-[var(--color-fg)]">
            <span className="font-semibold" translate="no">
              {filledCount} / {fields.length}
            </span>
            <span>מקומות חתימה מולאו</span>
          </div>
        )}
        {/* Spec 7.3 — "View Document" button. Lets the recipient
            review the PDF in a full browser tab before signing
            anything. Hidden once signed (the dedicated "הורד עותק
            חתום" link replaces it). */}
        {!signed && pdfUrl && (
          <div className="flex justify-center">
            <a
              href={pdfUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-[var(--color-border)] bg-white px-4 text-[13px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              <span>צפייה במסמך</span>
            </a>
          </div>
        )}
        {/* The recipient sees ONLY the customer-facing notes (the same
            text that goes into the email body). `doc.notes` are internal
            team notes and must never reach the recipient. */}
        {doc.emailNotes && (
          <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white p-4 text-[13px] text-[var(--color-fg)]">
            <p className="mb-1 font-semibold">הערות השולח</p>
            <p className="whitespace-pre-wrap text-[var(--color-fg-muted)]">
              {doc.emailNotes}
            </p>
          </div>
        )}

        <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white p-4">
          {/* Page nav — only render if the doc has fields beyond page 1. */}
          {hasMultiPage && (
            <div className="mb-3 flex items-center justify-between gap-2 text-[12px] text-[var(--color-fg-muted)]">
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={currentPage <= 1}
                aria-label="עמוד קודם"
                className="grid h-8 w-8 place-items-center rounded-full transition-colors hover:bg-[var(--color-bg-soft)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="m9 18 6-6-6-6" />
                </svg>
              </button>
              <span className="font-medium" translate="no">
                עמוד <span>{currentPage}</span>
              </span>
              <button
                type="button"
                onClick={() => setCurrentPage((p) => p + 1)}
                aria-label="עמוד הבא"
                className="grid h-8 w-8 place-items-center rounded-full transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="m15 18-6-6 6-6" />
                </svg>
              </button>
            </div>
          )}
          <div
            className="relative mx-auto overflow-hidden rounded-xl border border-[var(--color-border)] bg-white"
            style={{
              aspectRatio: "210 / 297",
              maxWidth: 720,
            }}
          >
            {pdfUrl ? (
              // Single-page locked view (same approach as the drawer +
              // editor): `zoom=page-fit` fits one page,
              // `pointer-events-none` blocks wheel/keyboard scrolling, and
              // `clipPath` hides the rightmost ~20px where Chrome paints
              // the scrollbar on multi-page docs. The signature overlay
              // buttons sit in their own pointer-event layer above the
              // iframe so they stay clickable.
              <iframe
                key={currentPage}
                src={`${pdfUrl}#page=${currentPage}&toolbar=0&navpanes=0&scrollbar=0&statusbar=0&zoom=page-fit`}
                title="מסמך לחתימה"
                className="pointer-events-none absolute inset-0 h-full w-full"
                style={{ clipPath: "inset(0 20px 0 0)" }}
              />
            ) : (
              <div className="absolute inset-0 grid place-items-center text-[13px] text-[var(--color-fg-muted)]">
                אין קובץ PDF
              </div>
            )}
            {fieldsOnPage.map(({ f, i }) => {
              const captured = signatures[f.id];
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() =>
                    !signed && !expired && setPadField(f.id)
                  }
                  disabled={signed || expired}
                  aria-label={`חתום על ${signatureFieldLabel(i)}`}
                  className={[
                    "absolute rounded-md border-2 transition-colors",
                    signed
                      ? "border-transparent"
                      : expired
                        ? "cursor-not-allowed border-dashed border-[var(--color-fg-subtle)] bg-white/40"
                        : captured
                          ? "cursor-pointer border-dashed border-[#12B76A] bg-[#D1FADF]/30 hover:bg-[#D1FADF]/60"
                          : "cursor-pointer border-dashed border-[var(--color-primary)] bg-[var(--color-primary-bg)]/70 hover:bg-[var(--color-primary-bg)]",
                  ].join(" ")}
                  style={{
                    left: `${f.x * 100}%`,
                    top: `${f.y * 100}%`,
                    width: `${f.w * 100}%`,
                    height: `${f.h * 100}%`,
                  }}
                >
                  {captured ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={captured}
                      alt={signatureFieldLabel(i)}
                      className="h-full w-full object-contain p-1"
                    />
                  ) : (
                    <span className="text-center text-[11px] font-semibold leading-tight text-[var(--color-primary-strong)]">
                      {signatureFieldLabel(i)}
                      <br />
                      לחצו לחתימה
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {!signed && !expired && fields.length > 0 && (
          <div className="flex flex-col items-center justify-center gap-3">
            {/* Spec 7.5 — Next Signature button. While fields remain
                unsigned, click jumps to the next unfilled field's page
                and opens the signature pad. Once every field is
                filled the button morphs into "סיום" and submits. */}
            {(() => {
              const nextUnfilled = fields.find((f) => !signatures[f.id]);
              const isDone = allSigned;
              return (
                <button
                  type="button"
                  onClick={() => {
                    if (isDone) {
                      void submit();
                      return;
                    }
                    if (!nextUnfilled) return;
                    if (nextUnfilled.page !== currentPage) {
                      setCurrentPage(nextUnfilled.page);
                    }
                    setPadField(nextUnfilled.id);
                  }}
                  disabled={submitting}
                  aria-busy={submitting || undefined}
                  className="relative inline-flex h-12 items-center gap-2 rounded-2xl bg-[var(--color-primary)] px-6 text-[15px] font-semibold text-white shadow-[0px_1px_2px_rgba(55,93,251,0.08),inset_0px_-2px_2px_rgba(0,0,0,0.16)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className={submitting ? "invisible" : ""}>
                    {isDone
                      ? "סיום"
                      : fields.length > 1
                        ? "החתימה הבאה"
                        : "חתום עכשיו"}
                  </span>
                  <ButtonSpinner loading={submitting} />
                </button>
              );
            })()}
            {!allSigned && (
              <p className="text-center text-[12px] text-[var(--color-fg-muted)]">
                יש למלא את כל מקומות החתימה לפני שליחה.
              </p>
            )}
          </div>
        )}

        {error && (
          <p className="text-center text-[13px] font-medium text-[#FF2056]">
            {error}
          </p>
        )}
      </main>

      {padField !== null && (
        <SignaturePadDialog
          fieldLabel={
            signatureFieldLabel(
              fields.findIndex((f) => f.id === padField),
            )
          }
          onCancel={() => setPadField(null)}
          onSubmit={onPadSubmit}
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
  fieldLabel,
  onCancel,
  onSubmit,
}: {
  fieldLabel: string;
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
            {fieldLabel}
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
            disabled={!hasInk}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-[var(--color-fg)] px-5 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            אישור חתימה
          </button>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={clear}
              className="text-[13px] font-medium text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
            >
              נקה חתימה
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="text-[13px] font-medium text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
            >
              ביטול
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
