"use client";

import * as React from "react";
import {
  listMyTeamsAction,
  switchTeamAction,
  teamCapacityAction,
} from "@/app/dashboard/teams/actions";
import { SpinnerIcon } from "@/components/icons";
import { TeamManageDialog } from "@/components/dashboard/TeamManageDialog";
import { CreateTeamDialog } from "@/components/dashboard/CreateTeamDialog";

type TeamRow = {
  id: string;
  name: string;
  isOwner: boolean;
  roleName: string;
  logoUrl: string;
};

/* ===========================================================================
 * TeamSwitcher — dropdown chip in the dashboard header that lists every
 * team the signed-in user can switch into, with a check-mark next to the
 * currently-selected team. Mirrors the Vercel / Resend "team selector"
 * pattern.
 *
 * Behavior:
 *   - On mount: fetches the team list lazily (first open) so the header
 *     stays cheap to render.
 *   - Switch: server action sets the cookie + revalidates, then a router
 *     refresh updates the page.
 *   - "חברה חדשה" creates an additional company (QA 31/08 §9). Each one is
 *     a separate CRM with its own data, settings and subscription (§10, §11),
 *     capped at 10 owned companies by a trigger on `teams`. Joining SOMEONE
 *     ELSE'S team still happens by invitation only and is not capped.
 * ========================================================================= */

export function TeamSwitcher({
  initialTeamName,
}: {
  initialTeamName: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);
  const [teams, setTeams] = React.useState<TeamRow[]>([]);
  const [currentTeamId, setCurrentTeamId] = React.useState<string | null>(null);
  const [switching, setSwitching] = React.useState<string | null>(null);
  const [managing, setManaging] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  /** §9 cap, fetched alongside the list so the entry can show "3/10". */
  const [capacity, setCapacity] = React.useState<{
    owned: number;
    max: number;
  } | null>(null);
  const wrapperRef = React.useRef<HTMLDivElement>(null);

  // Close on outside-click and ESC. Standard dropdown chrome.
  React.useEffect(() => {
    function onDown(e: MouseEvent) {
      if (!wrapperRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    if (open) {
      document.addEventListener("mousedown", onDown);
      document.addEventListener("keydown", onKey);
      return () => {
        document.removeEventListener("mousedown", onDown);
        document.removeEventListener("keydown", onKey);
      };
    }
  }, [open]);

  // Fetch/refresh the team list. Also reused by the manage dialog's
  // onChanged callback so a rename shows up on the chip immediately.
  const loadTeams = React.useCallback(async () => {
    const [res, cap] = await Promise.all([
      listMyTeamsAction(),
      teamCapacityAction(),
    ]);
    setTeams(res.teams);
    setCurrentTeamId(res.currentTeamId);
    setCapacity(cap);
    setLoaded(true);
  }, []);

  // Lazy-load: fetch only when the dropdown opens for the first time
  // so we don't pay a server round-trip on every page render.
  React.useEffect(() => {
    if (!open || loaded) return;
    void loadTeams();
  }, [open, loaded, loadTeams]);

  async function handleSwitch(teamId: string) {
    if (teamId === currentTeamId) {
      setOpen(false);
      return;
    }
    setSwitching(teamId);
    const res = await switchTeamAction(teamId);
    setSwitching(null);
    if (res.ok) {
      // Full reload — pages cache team-scoped data and the cleanest
      // way to invalidate is a hard refresh. The server action also
      // calls `revalidatePath("/", "layout")` so subsequent SSR is
      // clean.
      window.location.reload();
    }
  }

  // Current name shown on the closed chip — prefer the freshly-loaded
  // list if we have one, else the SSR-rendered name from the layout.
  const currentTeam = teams.find((t) => t.id === currentTeamId) ?? null;
  const currentName = currentTeam?.name ?? initialTeamName;

  return (
    <div className="relative" ref={wrapperRef}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={currentName}
        className="flex h-9 max-w-full items-center gap-2 rounded-full border border-[var(--color-border-soft)] bg-white px-2.5 text-[13px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] sm:px-3"
      >
        <TeamLogo url={currentTeam?.logoUrl ?? ""} name={currentName} size={20} />
        {/* The name is the first thing to give ground as the header narrows —
            the logo and chevron still identify the control, and the full name
            is in the tooltip and the open menu. A fixed 160px cap here is what
            pushed the chip into the search bar on mid-size screens. */}
        <span className="max-w-[72px] truncate sm:max-w-[110px] lg:max-w-[160px]">
          {currentName}
        </span>
        <ChevronGlyph open={open} />
      </button>

      {/* Phones: viewport-pinned under the header (anchoring to the pill
          spills off-screen); ≥sm: the original anchored dropdown. */}
      {open && (
        <div className="fixed left-[max(0.75rem,env(safe-area-inset-left))] right-[max(0.75rem,env(safe-area-inset-right))] top-[calc(88px+env(safe-area-inset-top))] z-40 overflow-hidden rounded-2xl border border-[var(--color-border-soft)] bg-white shadow-[0_12px_40px_rgba(15,17,21,0.18)] sm:absolute sm:inset-x-auto sm:end-0 sm:top-full sm:mt-2 sm:w-72 sm:max-w-[calc(100vw-1.5rem)]">
          <div className="border-b border-[var(--color-border-soft)] px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--color-fg-subtle)]">
            הצוותים שלך
          </div>
          {!loaded ? (
            <div className="flex items-center justify-center py-6 text-[var(--color-fg-muted)]">
              <SpinnerIcon size={18} />
            </div>
          ) : teams.length === 0 ? (
            <p className="px-3 py-4 text-[13px] text-[var(--color-fg-muted)]">
              אין צוותים להצגה.
            </p>
          ) : (
            <ul className="max-h-[320px] overflow-y-auto py-1">
              {teams.map((t) => {
                const isCurrent = t.id === currentTeamId;
                const isSwitching = switching === t.id;
                return (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => handleSwitch(t.id)}
                      disabled={switching !== null}
                      className={[
                        "flex w-full items-center justify-between gap-2 px-3 py-2.5 text-right transition-colors",
                        isCurrent
                          ? "bg-[var(--color-bg-soft)]"
                          : "hover:bg-[var(--color-bg-soft)]",
                        switching && switching !== t.id ? "opacity-50" : "",
                      ].join(" ")}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <TeamLogo url={t.logoUrl} name={t.name} size={28} />
                        <span className="min-w-0 text-right">
                          <span className="block truncate text-[13px] font-semibold text-[var(--color-fg)]">
                            {t.name}
                          </span>
                          <span className="block truncate text-[11px] text-[var(--color-fg-muted)]">
                            {t.isOwner ? "צוות שלי" : t.roleName || "חבר/ה"}
                          </span>
                        </span>
                      </span>
                      {isSwitching ? (
                        <SpinnerIcon size={14} />
                      ) : isCurrent ? (
                        <CheckGlyph />
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {/* §9 — create another company. Above "ניהול צוות" because it acts on
              the LIST (what you are choosing between) rather than on the team
              you happen to be inside. */}
          {loaded && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setCreating(true);
              }}
              disabled={!!capacity && capacity.owned >= capacity.max}
              title={
                capacity && capacity.owned >= capacity.max
                  ? `הגעתם למספר המרבי של ${capacity.max} חברות`
                  : undefined
              }
              className="flex w-full items-center gap-2 border-t border-[var(--color-border-soft)] px-3 py-2.5 text-right text-[13px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]">
                <PlusGlyph />
              </span>
              <span className="flex-1">חברה חדשה</span>
              {capacity && (
                <span className="text-[11px] font-medium text-[var(--color-fg-subtle)]">
                  {capacity.owned}/{capacity.max}
                </span>
              )}
            </button>
          )}

          {/* Manage entry pinned at the bottom — opens the management
              dialog for the CURRENT team. */}
          {loaded && currentTeam && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setManaging(true);
              }}
              className="flex w-full items-center gap-2 border-t border-[var(--color-border-soft)] px-3 py-2.5 text-right text-[13px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)]">
                <GearGlyph />
              </span>
              ניהול צוות
            </button>
          )}
        </div>
      )}

      {creating && capacity && (
        <CreateTeamDialog
          owned={capacity.owned}
          max={capacity.max}
          onClose={() => setCreating(false)}
          // The action already switched the cookie to the new company, so a
          // full reload is what actually puts the user inside it — same
          // reasoning as handleSwitch above.
          onCreated={() => window.location.reload()}
        />
      )}

      {managing && currentTeam && (
        <TeamManageDialog
          teamId={currentTeam.id}
          teamName={currentTeam.name}
          isOwner={currentTeam.isOwner}
          onClose={() => setManaging(false)}
          onChanged={() => void loadTeams()}
        />
      )}
    </div>
  );
}

/** The team's company logo, falling back to the generic team glyph when the
 *  business hasn't uploaded one. Logos are arbitrary user uploads, so the
 *  box is fixed-size with `object-contain` — a wide banner and a square
 *  mark both sit correctly instead of stretching. */
function TeamLogo({
  url,
  name,
  size,
}: {
  url: string;
  name: string;
  size: number;
}) {
  const [failed, setFailed] = React.useState(false);
  // Reset on url change so swapping teams re-attempts a previously-broken src.
  React.useEffect(() => setFailed(false), [url]);

  const box = {
    width: size,
    height: size,
  } as const;

  if (!url || failed) {
    return (
      <span
        style={box}
        className="grid shrink-0 place-items-center rounded-lg bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
      >
        <TeamGlyph small={size <= 20} />
      </span>
    );
  }
  return (
    <img
      src={url}
      alt={name}
      style={box}
      onError={() => setFailed(true)}
      className="shrink-0 rounded-lg border border-[var(--color-border-soft)] bg-white object-contain"
    />
  );
}

function TeamGlyph({ small = false }: { small?: boolean }) {
  const s = small ? 14 : 16;
  return (
    <svg
      width={s}
      height={s}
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

function PlusGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function GearGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function ChevronGlyph({ open }: { open: boolean }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={[
        "shrink-0 text-[var(--color-fg-muted)] transition-transform",
        open ? "rotate-180" : "",
      ].join(" ")}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function CheckGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="text-[var(--color-primary-strong)]"
    >
      <path d="M5 12l5 5L20 7" />
    </svg>
  );
}
