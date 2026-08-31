"use client";

import * as React from "react";
import { createTeamAction } from "@/app/dashboard/teams/actions";
import { ButtonSpinner } from "@/components/ui/Spinner";

/**
 * Create a new team / company — QA 31/08 §9, §10, §11.
 *
 * §10 is the reason this dialog says as much as it does. "Each team should
 * effectively represent a separate company and a separate CRM environment" is
 * not what most people expect a "new team" button to do — the usual meaning is
 * a second group of people inside the same data. Creating a company here starts
 * an EMPTY CRM: no contacts, no tasks, no integrations, its own settings, and
 * per §11 its own subscription.
 *
 * That last point is the one worth spending a sentence of the user's attention
 * on. Discovering a second charge after the fact is the kind of surprise that
 * turns into a support ticket and a refund, so the price consequence is stated
 * before the button, not after it.
 *
 * On success the caller reloads: switching companies changes every
 * team-scoped query on the page, and the server action has already moved the
 * cookie and revalidated the layout.
 */
export function CreateTeamDialog({
  /** Owned-team count and cap, so the copy can be specific about what is left. */
  owned,
  max,
  onClose,
  onCreated,
}: {
  owned: number;
  max: number;
  onClose: () => void;
  onCreated: (teamId: string) => void;
}) {
  const [name, setName] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const atCap = owned >= max;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || atCap) return;
    const clean = name.trim();
    if (!clean) {
      setError("יש להזין שם לחברה");
      return;
    }
    setBusy(true);
    setError(null);
    const res = await createTeamAction(clean);
    if (res.error || !res.teamId) {
      setError(res.error ?? "יצירת החברה נכשלה");
      setBusy(false);
      return;
    }
    onCreated(res.teamId);
  }

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[200] grid place-items-center bg-black/40 p-4"
      onClick={() => !busy && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-team-title"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card w-full max-w-[440px] rounded-3xl bg-white p-6 shadow-[0_24px_70px_rgba(15,17,21,0.28)]"
      >
        <h2
          id="create-team-title"
          className="text-[19px] font-bold text-[var(--color-fg)]"
        >
          חברה חדשה
        </h2>
        <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--color-fg-muted)]">
          כל חברה היא סביבת CRM נפרדת לגמרי — אנשי קשר, משימות, משתמשים,
          הגדרות ואינטגרציות משלה. אפשר לעבור בין החברות בכל רגע.
        </p>

        <form onSubmit={submit} className="mt-5 flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold text-[var(--color-fg)]">
              שם החברה
            </span>
            <input
              ref={inputRef}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              disabled={busy || atCap}
              placeholder="לדוגמה: לייבל בע״מ"
              className="h-12 rounded-2xl border border-[var(--color-border)] px-4 text-[14px] text-[var(--color-fg)] outline-none transition-colors focus:border-[var(--color-primary)] disabled:opacity-60"
            />
          </label>

          {/* §11 — "if the user creates another team/company, that second team
              should require its own subscription". Said up front, because a
              surprise second charge is a support ticket. */}
          <p className="rounded-2xl bg-[var(--color-primary-bg)] px-4 py-3 text-[12.5px] leading-relaxed text-[var(--color-fg)]">
            לחברה החדשה נדרש מנוי נפרד. החיוב של החברה הנוכחית לא משתנה.
          </p>

          {atCap ? (
            <p
              role="alert"
              className="rounded-2xl bg-[#FFF1F0] px-4 py-3 text-[12.5px] font-medium text-[#B3261E]"
            >
              {`הגעתם למספר המרבי של ${max} חברות.`}
            </p>
          ) : (
            <p className="text-[12px] text-[var(--color-fg-subtle)]">
              {`נוצרו ${owned} מתוך ${max} חברות.`}
            </p>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-2xl bg-[#FFF1F0] px-4 py-3 text-[12.5px] font-medium text-[#B3261E]"
            >
              {error}
            </p>
          )}

          <div className="mt-1 flex flex-col gap-2 sm:flex-row-reverse">
            <button
              type="submit"
              disabled={busy || atCap}
              className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl bg-[var(--color-primary)] px-6 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:opacity-60"
            >
              <ButtonSpinner loading={busy} />
              {busy ? "יוצר…" : "יצירת חברה"}
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="inline-flex h-11 items-center justify-center rounded-2xl border border-[var(--color-border)] px-6 text-[14px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:opacity-60 sm:flex-1"
            >
              ביטול
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
