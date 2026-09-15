"use client";

import * as React from "react";
import Link from "next/link";

/** Lee §9 — "מאיפה מגיעים הלידים שלך?" chooser. Two tiles that deep-link
 *  into the integrations page (?open= preselects the integration there).
 *  Same dialog chrome as InviteMemberDialog.
 *
 *  Shared by the contacts screen and the dashboard's lead-source widget
 *  (Spec 8 §5.2). */
export function LeadSourceConnectDialog({ onClose }: { onClose: () => void }) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const options = [
    {
      href: "/dashboard/integrations?open=facebook-lead-forms",
      title: "טופסי לידים של פייסבוק",
      desc: "קליטת לידים אוטומטית מקמפיינים בפייסבוק",
    },
    {
      href: "/dashboard/integrations?open=lead-webhooks",
      title: "דפי נחיתה (Webhook חכם)",
      desc: "חיבור כל דף נחיתה בעזרת Webhook עם זיהוי שדות AI",
    },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex w-full max-w-[480px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
          <h2 className="text-[17px] font-bold text-[var(--color-fg)]">
            מאיפה מגיעים הלידים שלך?
          </h2>
        </div>

        <div className="flex flex-col gap-3 px-6 py-5">
          {options.map((opt) => (
            <Link
              key={opt.href}
              href={opt.href}
              className="block rounded-2xl p-4 text-right ring-1 ring-[var(--color-border-soft)] transition-shadow hover:ring-[var(--color-primary)]"
            >
              <div className="text-[14px] font-bold text-[var(--color-fg)]">
                {opt.title}
              </div>
              <p className="mt-1 text-[12px] text-[var(--color-fg-muted)]">
                {opt.desc}
              </p>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
