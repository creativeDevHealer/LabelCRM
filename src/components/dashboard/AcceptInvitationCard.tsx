"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { acceptInvitationAction } from "@/app/dashboard/teams/actions";
import { ButtonSpinner } from "@/components/ui/Spinner";

/* ===========================================================================
 * Accept invitation — client component rendered by the
 * /dashboard/invitations/[token] page. The page validates the
 * invitation's state server-side; this card just shows the team /
 * inviter context + an accept button. On accept, the action joins the
 * team and switches the user into it; we then router-refresh to the
 * dashboard so they land inside the just-joined team.
 * ========================================================================= */

export function AcceptInvitationCard({
  token,
  teamName,
  email,
  roleName,
}: {
  token: string;
  teamName: string;
  email: string;
  roleName: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function onAccept() {
    setError(null);
    setBusy(true);
    const res = await acceptInvitationAction(token);
    if (res.error) {
      setError(res.error);
      setBusy(false);
      return;
    }
    // Server action set the current-team cookie and revalidated. Hard
    // navigation ensures the layout re-renders with the new team in
    // the header.
    window.location.href = "/dashboard";
  }

  return (
    <div className="w-full rounded-3xl border border-[var(--color-border-soft)] bg-white p-8 text-center shadow-[0_4px_24px_rgba(15,17,21,0.06)]">
      <div className="mx-auto mb-5 grid h-14 w-14 place-items-center rounded-2xl bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]">
        <TeamGlyph />
      </div>
      <h1 className="mb-2 text-[20px] font-bold text-[var(--color-fg)]">
        הוזמנת לצוות
      </h1>
      <p className="mb-1 text-[15px] font-semibold text-[var(--color-fg)]">
        {teamName}
      </p>
      <p className="text-[13px] text-[var(--color-fg-muted)]">
        ההזמנה נשלחה אל <span dir="ltr">{email}</span>
        {roleName ? ` · ${roleName}` : ""}
      </p>

      {error && (
        <p className="mt-5 rounded-lg bg-[#FFE0E2] px-3 py-2 text-[12px] font-medium text-[var(--color-fg)]">
          {error}
        </p>
      )}

      <button
        type="button"
        onClick={onAccept}
        disabled={busy}
        className="relative mt-7 w-full rounded-full bg-[var(--color-primary)] px-6 py-3 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:cursor-not-allowed disabled:opacity-70"
      >
        <span className={busy ? "invisible" : ""}>הצטרפות לצוות</span>
        <ButtonSpinner loading={busy} />
      </button>

      <button
        type="button"
        onClick={() => router.push("/dashboard")}
        disabled={busy}
        className="mt-3 w-full rounded-full border border-[var(--color-border-soft)] bg-white px-6 py-3 text-[13px] font-semibold text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:cursor-not-allowed disabled:opacity-50"
      >
        לא עכשיו
      </button>
    </div>
  );
}

function TeamGlyph() {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M17 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2" />
      <circle cx="10" cy="7" r="4" />
      <path d="M21 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M17 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}
