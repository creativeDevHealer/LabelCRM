"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { InviteMemberDialog } from "@/components/dashboard/InviteMemberDialog";
import { revokeInvitationAction } from "@/app/dashboard/teams/actions";
import { ButtonSpinner } from "@/components/ui/Spinner";
import { useConfirm } from "@/components/ui/ConfirmDialog";

/* ===========================================================================
 * Team management card — sits at the top of /dashboard/users.
 *
 * Shows: the current team's name + "you are the admin" caption + the
 * "+ הזמנת חבר/ה" CTA + a pending-invitations list (when any exist).
 *
 * The active-members list lives in the legacy UsersView table below,
 * not here — keeping one source of truth for the directory view
 * instead of two parallel lists. Phase 2 will collapse the legacy
 * table into the new schema entirely.
 * ========================================================================= */

type Invitation = {
  id: string;
  email: string;
  roleName: string;
  createdAt: string;
  expiresAt: string;
};

export function TeamManagementCard({
  teamId,
  teamName,
  isOwner,
  invitations,
  roles,
}: {
  teamId: string;
  teamName: string;
  isOwner: boolean;
  invitations: Invitation[];
  roles: Array<{ id: string; name: string }>;
}) {
  const router = useRouter();
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [inviteOpen, setInviteOpen] = React.useState(false);
  const [revoking, setRevoking] = React.useState<string | null>(null);
  // Replaces window.alert() for the failure path — an OS-chrome alert reading
  // "www.uselabel.io says" is as out of place as the confirm was.
  const [error, setError] = React.useState<string | null>(null);

  async function handleRevoke(id: string, email: string) {
    const ok = await confirm({
      title: "לבטל את ההזמנה?",
      body: (
        <>
          ההזמנה ל-
          <span className="font-semibold text-[var(--color-fg)]" translate="no">
            {email}
          </span>{" "}
          תבוטל והקישור שנשלח יפסיק לעבוד.
        </>
      ),
      confirmLabel: "ביטול ההזמנה",
      cancelLabel: "השארה",
      tone: "danger",
    });
    if (!ok) return;
    setRevoking(id);
    const res = await revokeInvitationAction(id);
    setRevoking(null);
    if (res.error) {
      setError(res.error);
      return;
    }
    router.refresh();
  }

  return (
    <section className="space-y-4 px-8 pt-6">
      {confirmDialog}
      {error && (
        <p
          role="alert"
          className="rounded-xl bg-[#FFE9E7] px-4 py-2.5 text-[13px] text-[#B3261E]"
        >
          {error}
        </p>
      )}
      <header className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-bold text-[var(--color-fg)]">
            ניהול הצוות
          </h1>
          <p className="mt-1 text-[13px] text-[var(--color-fg-muted)]">
            צוות: <strong>{teamName}</strong>
            {isOwner ? " · אתה המנהל" : ""}
          </p>
        </div>
        {isOwner && (
          <button
            type="button"
            onClick={() => setInviteOpen(true)}
            className="inline-flex items-center gap-2 rounded-full bg-[var(--color-fg)] px-4 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-black"
          >
            <PlusGlyph />
            הזמנת חבר/ה
          </button>
        )}
      </header>

      {/* Pending invitations card — only shows up when an invite has
          actually been sent. Confirmed members live in the legacy
          UsersView table below this card to keep one unified list. */}
      {invitations.length > 0 && (
        <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white">
          <div className="border-b border-[var(--color-border-soft)] px-5 py-3">
            <h2 className="text-[14px] font-bold text-[var(--color-fg)]">
              הזמנות בהמתנה{" "}
              <span className="text-[var(--color-fg-muted)]">
                ({invitations.length})
              </span>
            </h2>
          </div>
          <ul className="divide-y divide-[var(--color-border-soft)]">
            {invitations.map((inv) => (
              <li
                key={inv.id}
                className="flex items-center justify-between gap-3 px-5 py-3"
              >
                <div className="min-w-0">
                  <p
                    className="truncate text-[14px] font-semibold text-[var(--color-fg)]"
                    dir="ltr"
                  >
                    {inv.email}
                  </p>
                  <p className="text-[12px] text-[var(--color-fg-muted)]">
                    {inv.roleName ? `${inv.roleName} · ` : ""}
                    נשלחה <span dir="ltr">{fmtDate(inv.createdAt)}</span>
                    {" · "}
                    תפוג <span dir="ltr">{fmtDate(inv.expiresAt)}</span>
                  </p>
                </div>
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => handleRevoke(inv.id, inv.email)}
                    disabled={revoking === inv.id}
                    className="relative rounded-full border border-[var(--color-border-soft)] bg-white px-3 py-1.5 text-[12px] font-semibold text-[var(--color-fg-muted)] transition-colors hover:border-[#FF2056] hover:bg-[#FFE0E2] hover:text-[#FF2056] disabled:opacity-50"
                  >
                    <span className={revoking === inv.id ? "invisible" : ""}>
                      ביטול
                    </span>
                    <ButtonSpinner loading={revoking === inv.id} size={14} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {inviteOpen && (
        <InviteMemberDialog
          teamId={teamId}
          roles={roles}
          onClose={() => setInviteOpen(false)}
          onInvited={() => router.refresh()}
        />
      )}
    </section>
  );
}

function fmtDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString("he-IL", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  } catch {
    return iso;
  }
}

function PlusGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
