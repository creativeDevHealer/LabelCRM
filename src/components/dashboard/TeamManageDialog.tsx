"use client";

import * as React from "react";
import { ButtonSpinner } from "@/components/ui/Spinner";
import { Dropdown } from "@/components/ui/Dropdown";
import { SpinnerIcon } from "@/components/icons";
import {
  createInvitationAction,
  leaveTeamAction,
  listTeamRoleOptionsAction,
  listTeamRosterAction,
  removeTeamMemberAction,
  renameTeamAction,
  revokeInvitationAction,
  setMemberRoleAction,
} from "@/app/dashboard/teams/actions";

/* ===========================================================================
 * TeamManageDialog — one-stop management surface for the CURRENT team,
 * opened from the header's TeamSwitcher dropdown.
 *
 * Owner view: rename the team, change member roles, remove members,
 * review + revoke pending invitations, and send new ones.
 * Member view: read-only roster plus a danger "leave team" action.
 *
 * All mutations go through the server actions in
 * `src/app/dashboard/teams/actions.ts` — ownership is enforced
 * server-side (RLS), the `isOwner` prop only shapes the UI.
 * ========================================================================= */

type Member = {
  membershipId: string;
  userId: string;
  fullName: string;
  email: string;
  avatarUrl: string;
  roleId: string | null;
  joinedAt: string;
  isOwner: boolean;
};

type Invitation = { id: string; email: string; roleName: string };

type RoleOption = { id: string; name: string };

export function TeamManageDialog({
  teamId,
  teamName,
  isOwner,
  onClose,
  onChanged,
}: {
  teamId: string;
  teamName: string;
  isOwner: boolean;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [loading, setLoading] = React.useState(true);
  const [members, setMembers] = React.useState<Member[]>([]);
  const [invitations, setInvitations] = React.useState<Invitation[]>([]);
  const [roles, setRoles] = React.useState<RoleOption[]>([]);
  // Shared error line for roster mutations (role change / remove / revoke).
  const [error, setError] = React.useState<string | null>(null);

  // Rename section
  const [name, setName] = React.useState(teamName);
  const [renaming, setRenaming] = React.useState(false);
  const [renameError, setRenameError] = React.useState<string | null>(null);
  const [renameFlash, setRenameFlash] = React.useState<string | null>(null);

  // Per-row busy markers
  const [rowBusy, setRowBusy] = React.useState<string | null>(null); // userId
  const [confirmRemoveId, setConfirmRemoveId] = React.useState<string | null>(null);
  const [revokingId, setRevokingId] = React.useState<string | null>(null);

  // Invite form
  const [inviteEmail, setInviteEmail] = React.useState("");
  const [inviteRoleId, setInviteRoleId] = React.useState("");
  const [inviting, setInviting] = React.useState(false);
  const [inviteError, setInviteError] = React.useState<string | null>(null);
  const [inviteFlash, setInviteFlash] = React.useState<string | null>(null);

  // Leave team
  const [leaving, setLeaving] = React.useState(false);
  const [leaveError, setLeaveError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Roster + role options in one shot on mount.
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [roster, roleRes] = await Promise.all([
        listTeamRosterAction(teamId),
        listTeamRoleOptionsAction(teamId),
      ]);
      if (cancelled) return;
      setMembers(roster.members);
      setInvitations(roster.invitations);
      setRoles(roleRes.roles);
      setInviteRoleId(roleRes.roles[0]?.id ?? "");
      if (roster.error) setError(roster.error);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [teamId]);

  async function saveRename() {
    const value = name.trim();
    if (!value) {
      setRenameError("יש להזין שם צוות");
      return;
    }
    setRenaming(true);
    setRenameError(null);
    setRenameFlash(null);
    const res = await renameTeamAction({ teamId, name: value });
    setRenaming(false);
    if (res.error) {
      setRenameError(res.error);
      return;
    }
    setRenameFlash("שם הצוות נשמר");
    onChanged?.();
  }

  async function changeRole(userId: string, roleId: string) {
    setRowBusy(userId);
    setError(null);
    const res = await setMemberRoleAction({ teamId, userId, roleId });
    setRowBusy(null);
    if (res.error) {
      setError(res.error);
      return;
    }
    setMembers((prev) =>
      prev.map((m) => (m.userId === userId ? { ...m, roleId } : m)),
    );
    onChanged?.();
  }

  async function removeMember(userId: string) {
    // First click arms the confirmation; second click removes.
    if (confirmRemoveId !== userId) {
      setConfirmRemoveId(userId);
      return;
    }
    setRowBusy(userId);
    setError(null);
    const res = await removeTeamMemberAction({ teamId, userId });
    setRowBusy(null);
    setConfirmRemoveId(null);
    if (res.error) {
      setError(res.error);
      return;
    }
    setMembers((prev) => prev.filter((m) => m.userId !== userId));
    onChanged?.();
  }

  async function revoke(id: string) {
    setRevokingId(id);
    setError(null);
    const res = await revokeInvitationAction(id);
    setRevokingId(null);
    if (res.error) {
      setError(res.error);
      return;
    }
    setInvitations((prev) => prev.filter((i) => i.id !== id));
    onChanged?.();
  }

  async function sendInvite() {
    setInviteError(null);
    setInviteFlash(null);
    const value = inviteEmail.trim();
    if (!value) {
      setInviteError("יש להזין כתובת אימייל");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setInviteError("כתובת האימייל אינה תקינה");
      return;
    }
    setInviting(true);
    const res = await createInvitationAction({
      teamId,
      email: value,
      roleId: inviteRoleId || null,
    });
    setInviting(false);
    if (res.invitation) {
      setInvitations((prev) => [res.invitation!, ...prev]);
      setInviteEmail("");
      // Created, but email delivery may have failed — surface as a note.
      if (res.error) setInviteFlash(res.error);
      else setInviteFlash("ההזמנה נשלחה");
      onChanged?.();
      return;
    }
    setInviteError(res.error ?? "שליחת ההזמנה נכשלה");
  }

  async function leave() {
    setLeaving(true);
    setLeaveError(null);
    const res = await leaveTeamAction(teamId);
    if (res.error) {
      setLeaving(false);
      setLeaveError(res.error);
      return;
    }
    // Team scope changed — hard reload so every page refetches.
    window.location.reload();
  }

  const busy = renaming || inviting || leaving || rowBusy !== null || revokingId !== null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex w-full max-w-[540px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        {/* Source order is [title, close] so that under dir="rtl" the title
            lands at the RTL start (right) and the close button at the RTL end
            (left) — matching every other dialog in the app. Reversed here, the
            close button was rendering where the title belongs. */}
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-4 py-4 sm:px-6">
          <h2 className="text-[17px] font-bold text-[var(--color-fg)]">ניהול צוות</h2>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="סגור"
            className="grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)] disabled:opacity-50"
          >
            <XGlyph />
          </button>
        </div>

        <div className="max-h-[70vh] space-y-6 overflow-y-auto px-4 py-5 sm:px-6">
          {/* ------------------------------------------------ Rename (owner) */}
          {isOwner && (
            <section>
              <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-[var(--color-fg-subtle)]">
                שם הצוות
              </h3>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="min-w-0 flex-1 rounded-xl border border-[var(--color-border-soft)] bg-white px-3 py-2 text-[14px] text-[var(--color-fg)] outline-none transition-colors focus:border-[var(--color-primary)]"
                />
                <button
                  type="button"
                  onClick={saveRename}
                  disabled={renaming || name.trim() === teamName}
                  className="relative shrink-0 rounded-full bg-[var(--color-primary)] px-4 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className={renaming ? "invisible" : ""}>שמירה</span>
                  <ButtonSpinner loading={renaming} />
                </button>
              </div>
              {renameError && (
                <p className="mt-2 text-[12px] font-medium text-red-600">{renameError}</p>
              )}
              {renameFlash && (
                <p className="mt-2 text-[12px] font-medium text-[var(--color-primary-strong)]">
                  {renameFlash}
                </p>
              )}
            </section>
          )}

          {/* ------------------------------------------------------- Members */}
          <section>
            <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-[var(--color-fg-subtle)]">
              חברי הצוות
            </h3>
            {loading ? (
              <div className="flex items-center justify-center py-6 text-[var(--color-fg-muted)]">
                <SpinnerIcon size={18} />
              </div>
            ) : members.length === 0 ? (
              <p className="py-2 text-[13px] text-[var(--color-fg-muted)]">אין חברים להצגה.</p>
            ) : (
              <ul className="space-y-1">
                {members.map((m) => {
                  // Name first, email second, placeholder only as a last
                  // resort. A roster of identical "משתמש" rows is unusable —
                  // you can't tell who to promote or remove.
                  const name = m.fullName.trim();
                  const email = m.email.trim();
                  const displayName = name || email || "משתמש ללא שם";
                  // Only a secondary line when it adds something the title
                  // doesn't already say.
                  const secondary = name && email ? email : "";
                  const isRowBusy = rowBusy === m.userId;
                  return (
                    <li
                      key={m.membershipId}
                      className="flex items-center gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-[var(--color-bg-soft)]"
                    >
                      {m.avatarUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={m.avatarUrl}
                          alt=""
                          className="h-8 w-8 shrink-0 rounded-full object-cover"
                        />
                      ) : (
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--color-primary-bg)] text-[12px] font-bold text-[var(--color-primary-strong)]">
                          {initials(displayName)}
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold text-[var(--color-fg)]">
                          {displayName}
                        </span>
                        {secondary && (
                          <span
                            dir="ltr"
                            className="block truncate text-right text-[11px] text-[var(--color-fg-muted)]"
                          >
                            {secondary}
                          </span>
                        )}
                      </span>
                      {m.isOwner ? (
                        <span className="shrink-0 rounded-full bg-[var(--color-primary-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--color-primary-strong)]">
                          בעלים
                        </span>
                      ) : isOwner ? (
                        <span className="flex shrink-0 items-center gap-2">
                          {isRowBusy ? (
                            <SpinnerIcon size={14} />
                          ) : (
                            <>
                              <Dropdown
                                size="sm"
                                ariaLabel="תפקיד"
                                value={m.roleId ?? ""}
                                onChange={(v) => void changeRole(m.userId, v)}
                                options={roles.map((r) => ({ value: r.id, label: r.name }))}
                                placeholder="בחר תפקיד"
                              />
                              <button
                                type="button"
                                onClick={() => void removeMember(m.userId)}
                                className={[
                                  "rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors",
                                  confirmRemoveId === m.userId
                                    ? "bg-red-600 text-white hover:bg-red-700"
                                    : "text-red-600 hover:bg-[#FFE0E2]",
                                ].join(" ")}
                              >
                                {confirmRemoveId === m.userId ? "לאשר הסרה?" : "הסרה"}
                              </button>
                            </>
                          )}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
            {error && (
              <p className="mt-2 rounded-lg bg-[#FFE0E2] px-3 py-2 text-[12px] font-medium text-red-700">
                {error}
              </p>
            )}
          </section>

          {/* -------------------------------------- Invitations (owner only) */}
          {isOwner && !loading && (
            <section>
              <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-[var(--color-fg-subtle)]">
                הזמנות ממתינות
              </h3>
              {invitations.length === 0 ? (
                <p className="py-1 text-[13px] text-[var(--color-fg-muted)]">
                  אין הזמנות ממתינות.
                </p>
              ) : (
                <ul className="space-y-1">
                  {invitations.map((inv) => (
                    <li
                      key={inv.id}
                      className="flex items-center gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-[var(--color-bg-soft)]"
                    >
                      <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--color-fg)]" dir="ltr">
                        {inv.email}
                      </span>
                      <span className="shrink-0 text-[11px] text-[var(--color-fg-muted)]">
                        {inv.roleName}
                      </span>
                      <button
                        type="button"
                        onClick={() => void revoke(inv.id)}
                        disabled={revokingId === inv.id}
                        className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold text-red-600 transition-colors hover:bg-[#FFE0E2] disabled:opacity-50"
                      >
                        {revokingId === inv.id ? <SpinnerIcon size={12} /> : "ביטול הזמנה"}
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  dir="ltr"
                  placeholder="user@example.com"
                  className="min-w-[160px] flex-1 rounded-xl border border-[var(--color-border-soft)] bg-white px-3 py-2 text-[13px] text-[var(--color-fg)] outline-none transition-colors focus:border-[var(--color-primary)]"
                />
                {roles.length > 0 && (
                  <Dropdown
                    size="sm"
                    ariaLabel="תפקיד להזמנה"
                    value={inviteRoleId}
                    onChange={(v) => setInviteRoleId(v)}
                    options={roles.map((r) => ({ value: r.id, label: r.name }))}
                    placeholder="בחר תפקיד"
                  />
                )}
                <button
                  type="button"
                  onClick={() => void sendInvite()}
                  disabled={inviting}
                  className="relative shrink-0 rounded-full bg-[var(--color-primary)] px-4 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:cursor-not-allowed disabled:opacity-70"
                >
                  <span className={inviting ? "invisible" : ""}>שליחת הזמנה</span>
                  <ButtonSpinner loading={inviting} />
                </button>
              </div>
              {inviteError && (
                <p className="mt-2 text-[12px] font-medium text-red-600">{inviteError}</p>
              )}
              {inviteFlash && (
                <p className="mt-2 text-[12px] font-medium text-[var(--color-primary-strong)]">
                  {inviteFlash}
                </p>
              )}
            </section>
          )}

          {/* --------------------------------------- Leave team (member only) */}
          {!isOwner && (
            <section className="border-t border-[var(--color-border-soft)] pt-4">
              <button
                type="button"
                onClick={() => void leave()}
                disabled={leaving}
                className="relative rounded-full border border-red-200 bg-white px-4 py-2 text-[13px] font-semibold text-red-600 transition-colors hover:bg-[#FFE0E2] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span className={leaving ? "invisible" : ""}>עזיבת הצוות</span>
                <ButtonSpinner loading={leaving} />
              </button>
              {leaveError && (
                <p className="mt-2 text-[12px] font-medium text-red-600">{leaveError}</p>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

/** First letters of up to two name parts — avatar fallback. */
function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return parts
    .slice(0, 2)
    .map((p) => p[0])
    .join("");
}

function XGlyph() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}
