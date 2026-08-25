"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  LIMIT_CTA,
  LIMIT_DESCRIPTION,
  LIMIT_TITLE,
} from "@/lib/entitlements/messages";
import {
  LIMIT_EVENT,
  type LimitEventDetail,
} from "@/lib/entitlements/limit-signal";

/**
 * The §9 upgrade dialog — Dev Corrections §9.
 *
 *   Title       הגעת למגבלת החבילה שלך
 *   Description כדי להמשיך ולהוסיף נתונים, ניתן לשדרג את המסלול שלך.
 *   CTA         שדרוג מסלול
 *
 * §9 also allows the message to name the specific limit ("הגעת למגבלה של 1,000
 * אנשי קשר בחבילת בסיסי."). That sentence arrives on the event and renders
 * between the title and the description — the specific reason first, the
 * generic instruction after it.
 *
 * Mounted once in the dashboard shell and driven by a DOM event rather than by
 * props, because the limit can be hit from any view; see `limit-signal.ts`.
 */
export function UpgradeLimitDialog() {
  const router = useRouter();
  const [detail, setDetail] = React.useState<string | null>(null);
  const closeRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    const onLimit = (e: Event) => {
      const custom = e as CustomEvent<LimitEventDetail>;
      setDetail(custom.detail?.detail ?? "");
    };
    window.addEventListener(LIMIT_EVENT, onLimit);
    return () => window.removeEventListener(LIMIT_EVENT, onLimit);
  }, []);

  React.useEffect(() => {
    if (detail === null) return;
    // Focus lands on "later" rather than on the upgrade CTA: the user arrives
    // here mid-task, and a stray Enter should not navigate them away from work
    // they were in the middle of.
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDetail(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [detail]);

  if (detail === null) return null;

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label={LIMIT_TITLE}
      className="dialog-anim-backdrop fixed inset-0 z-[240] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) setDetail(null);
      }}
    >
      <div className="dialog-anim-card w-full max-w-[440px] overflow-hidden rounded-3xl bg-white p-6 shadow-[0_20px_60px_rgba(15,17,21,0.3)]">
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 20V10" />
              <path d="m6 14 6-6 6 6" />
              <path d="M5 4h14" />
            </svg>
          </span>

          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-semibold text-[var(--color-fg)]">
              {LIMIT_TITLE}
            </h2>
            {detail ? (
              <p className="mt-1.5 text-[14px] font-medium leading-relaxed text-[var(--color-fg)]">
                {detail}
              </p>
            ) : null}
            <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
              {LIMIT_DESCRIPTION}
            </p>
          </div>
        </div>

        <div className="mt-6 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setDetail(null);
              router.push("/dashboard/settings?tab=billing");
            }}
            className="inline-flex h-11 flex-1 items-center justify-center rounded-full bg-[var(--color-primary)] px-5 text-[14px] font-semibold text-white outline-none transition-colors hover:bg-[var(--color-primary-strong)] focus-visible:ring-2 focus-visible:ring-[var(--color-primary-soft)] focus-visible:ring-offset-2"
          >
            {LIMIT_CTA}
          </button>
          <button
            ref={closeRef}
            type="button"
            onClick={() => setDetail(null)}
            className="inline-flex h-11 items-center justify-center rounded-full border border-[var(--color-border)] bg-white px-5 text-[14px] font-semibold text-[var(--color-fg)] outline-none transition-colors hover:bg-[var(--color-bg-soft)] focus-visible:ring-2 focus-visible:ring-[var(--color-primary-soft)] focus-visible:ring-offset-2"
          >
            לא עכשיו
          </button>
        </div>
      </div>
    </div>
  );
}
