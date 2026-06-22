"use client";

import * as React from "react";
import { XIcon, SpinnerIcon } from "@/components/icons";
import { unlockDocumentAction } from "@/app/dashboard/documents/actions";
import type { CrmDocument } from "@/lib/db/document-types";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { SignClient } from "./SignClient";

/**
 * Password gate for the public sign page. Renders only the document
 * identity (title, doc number, recipient) and a password input. Submitting
 * calls `unlockDocumentAction`; on success we swap in the full SignClient
 * with the unlocked document + freshly-signed PDF URL the server returned,
 * staying on the same route so the recipient doesn't lose their place if
 * they reload.
 */
export function SignGate({
  token,
  doc,
}: {
  token: string;
  doc: Pick<
    CrmDocument,
    "title" | "docNumber" | "recipientName" | "signToken"
  >;
}) {
  const [password, setPassword] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [unlocked, setUnlocked] = React.useState<{
    doc: CrmDocument;
    pdfUrl: string | null;
  } | null>(null);

  if (unlocked) {
    return <SignClient document={unlocked.doc} pdfUrl={unlocked.pdfUrl} />;
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError("יש להזין סיסמה");
      return;
    }
    setSubmitting(true);
    setError(null);
    const res = await unlockDocumentAction(token, password);
    setSubmitting(false);
    if (res.error || !res.doc) {
      setError(res.error ?? "פתיחת המסמך נכשלה");
      return;
    }
    setUnlocked({ doc: res.doc, pdfUrl: res.pdfUrl ?? null });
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
              {doc.recipientName && <> · עבור {doc.recipientName}</>}
            </p>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-stretch justify-center px-6 py-10">
        <form
          onSubmit={submit}
          className="flex flex-col gap-5 rounded-2xl border border-[var(--color-border-soft)] bg-white p-6 shadow-[0_12px_32px_rgba(15,17,21,0.08)]"
        >
          <div className="flex flex-col items-center gap-3 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="11" width="18" height="11" rx="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            </span>
            <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
              המסמך מוגן בסיסמה
            </h2>
            <p className="text-[13px] text-[var(--color-fg-muted)]">
              הזינו את הסיסמה שקיבלתם מהשולח כדי להמשיך לחתימה.
            </p>
          </div>
          <PasswordInput
            label="סיסמה"
            autoFocus
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            dir="ltr"
          />
          {error && (
            <p className="flex items-center justify-end gap-2 text-[13px] font-medium text-[#FF2056]">
              <XIcon size={14} />
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={submitting || !password}
            aria-busy={submitting || undefined}
            className="relative inline-flex h-12 items-center justify-center rounded-2xl bg-[var(--color-primary)] text-[15px] font-semibold text-white shadow-[0px_1px_2px_rgba(55,93,251,0.08),inset_0px_-2px_2px_rgba(0,0,0,0.16)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className={submitting ? "invisible" : ""}>פתח את המסמך</span>
            {submitting && (
              <span
                aria-hidden="true"
                className="absolute inset-0 grid place-items-center"
              >
                <SpinnerIcon size={20} />
              </span>
            )}
          </button>
        </form>
      </main>
    </div>
  );
}
