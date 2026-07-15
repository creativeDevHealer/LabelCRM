"use client";

import * as React from "react";
import {
  createApiKeyAction,
  revokeApiKeyAction,
} from "@/app/dashboard/settings/actions";
import {
  ACTIVITY_STATUS_LABEL,
  type ActivityLogEntry,
  type ApiKey,
} from "@/lib/db/settings-types";
import { ButtonSpinner } from "@/components/ui/Spinner";

/**
 * Security tab. Two stacked cards:
 *   1. API key panel — generate / reveal / copy / revoke.
 *   2. Activity log — read-only table fed by the auth pipeline. Until
 *      that pipeline lands, the table renders an empty state.
 */
export function SecurityTab({
  initialApiKeys,
  initialActivity,
}: {
  initialApiKeys: ApiKey[];
  initialActivity: ActivityLogEntry[];
}) {
  const [apiKeys, setApiKeys] = React.useState<ApiKey[]>(initialApiKeys);
  /** Plaintext of the just-generated key — shown once, only in memory. */
  const [revealed, setRevealed] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [copyOk, setCopyOk] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [activity] = React.useState<ActivityLogEntry[]>(initialActivity);
  const [activityQuery, setActivityQuery] = React.useState("");

  const filteredActivity = React.useMemo(() => {
    const q = activityQuery.trim().toLowerCase();
    if (!q) return activity;
    return activity.filter((a) =>
      [a.actorName, a.actorEmail, a.ipAddress]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [activity, activityQuery]);

  const handleCreate = async () => {
    setBusy(true);
    setError(null);
    const res = await createApiKeyAction();
    setBusy(false);
    if (res.error || !res.data) {
      setError(res.error ?? "יצירה נכשלה");
      return;
    }
    setApiKeys((p) => [res.data!, ...p]);
    setRevealed(res.data.secret);
  };

  const handleRevoke = async (id: string) => {
    setBusy(true);
    const res = await revokeApiKeyAction(id);
    setBusy(false);
    if (!res.error) setApiKeys((p) => p.filter((k) => k.id !== id));
  };

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopyOk(true);
      setTimeout(() => setCopyOk(false), 1800);
    } catch {
      /* clipboard blocked in some browsers — silent failure is fine */
    }
  };

  // Latest active key (or null) — the design shows ONE row in the
  // primary panel, with an "צור מפתח חדש" button to mint a fresh one.
  const latest = apiKeys[0] ?? null;
  const displayValue = revealed ?? latest?.preview ?? "";

  return (
    <div className="space-y-6 p-4 sm:p-8">
      <header className="border-b border-[var(--color-border-soft)] pb-4 text-right">
        <h2 className="text-[20px] font-bold text-[var(--color-fg)]">
          אבטחה והרשאות
        </h2>
      </header>

      {/* API key card */}
      <div className="rounded-2xl bg-[var(--color-bg-soft)]/50 p-4 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-[var(--color-primary-strong)] shadow-[0_2px_8px_rgba(15,17,21,0.06)]">
            <KeyGlyph />
          </span>
          <div className="min-w-0 flex-1 text-right">
            <h3 className="text-[15px] font-bold text-[var(--color-fg)]">
              מפתח API
            </h3>
            <p className="mt-1 text-[12.5px] text-[var(--color-fg-muted)]">
              סנכרון והתממשקות עם מערכות אחרות
            </p>
          </div>
        </div>

        <div className="mt-5">
          <p className="mb-2 text-right text-[12.5px] font-medium text-[var(--color-fg-muted)]">
            מפתח API אישי
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCreate()}
              disabled={busy}
              aria-busy={busy || undefined}
              className="relative inline-flex h-10 shrink-0 items-center rounded-xl bg-white px-4 text-[13px] font-semibold text-[var(--color-primary-strong)] ring-1 ring-[var(--color-border-soft)] transition-colors hover:bg-[var(--color-primary-bg)] disabled:opacity-50"
            >
              <span className={busy ? "invisible" : ""}>צור מפתח חדש</span>
              <ButtonSpinner loading={busy} />
            </button>
            <button
              type="button"
              onClick={() => displayValue && void copy(displayValue)}
              disabled={!displayValue}
              aria-label="העתק"
              title={copyOk ? "הועתק" : "העתק"}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white text-[var(--color-fg-muted)] ring-1 ring-[var(--color-border-soft)] transition-colors hover:text-[var(--color-fg)] disabled:opacity-50"
            >
              {copyOk ? <CheckGlyph /> : <CopyGlyph />}
            </button>
            <div
              dir="ltr"
              className="flex h-10 min-w-[180px] flex-1 items-center overflow-x-auto rounded-xl bg-white px-3 text-[13px] font-mono text-[var(--color-fg)] ring-1 ring-[var(--color-border-soft)]"
            >
              {displayValue || "—"}
            </div>
          </div>
          <p className="mt-2 text-right text-[12px] text-[var(--color-fg-muted)]">
            הערה: יש לשמור את קוד הסודי שמור ומאובטח
          </p>
          <div className="mt-4 rounded-xl bg-white px-4 py-3 text-right ring-1 ring-[var(--color-border-soft)]">
            <p className="text-[12.5px] font-semibold text-[var(--color-fg)]">
              REST API
            </p>
            <p className="mt-1 text-[12px] text-[var(--color-fg-muted)]">
              שלחו{" "}
              <span dir="ltr" className="font-mono">
                Authorization: Bearer &lt;מפתח&gt;
              </span>{" "}
              לנקודות הקצה הבאות (דורש מנוי פעיל כשהתשלום מופעל):
            </p>
            <ul dir="ltr" className="mt-2 space-y-1 font-mono text-[11.5px] text-[var(--color-fg)]">
              <li>GET /api/v1/contacts</li>
              <li>POST /api/v1/contacts</li>
              <li>GET /api/v1/tasks</li>
              <li>POST /api/v1/tasks</li>
            </ul>
          </div>
        </div>

        <p className="mt-3 rounded-xl bg-[#FFE0E2] px-4 py-2 text-right text-[12.5px] font-medium text-[#FF2056]">
          מפתח ה API נותן גישה למערכת שלך ולמידע שלך ב Label, חשוב מאוד שלמור עליו היטב ולהעביר רק לגורם שאתה סומך עליו
        </p>

        {error && (
          <p className="mt-2 text-right text-[12.5px] font-medium text-[#FF2056]">
            {error}
          </p>
        )}

        {/* Revoke previous keys list (collapsed by default if only one exists) */}
        {apiKeys.length > 1 && (
          <div className="mt-4 space-y-2 border-t border-[var(--color-border-soft)] pt-4">
            <p className="text-right text-[12.5px] font-medium text-[var(--color-fg-muted)]">
              מפתחות נוספים
            </p>
            {apiKeys.slice(1).map((k) => (
              <div
                key={k.id}
                className="flex items-center justify-between gap-3 rounded-xl bg-white px-3 py-2 ring-1 ring-[var(--color-border-soft)]"
              >
                <button
                  type="button"
                  onClick={() => void handleRevoke(k.id)}
                  className="text-[12px] font-semibold text-[#FF2056] hover:underline"
                >
                  בטל מפתח
                </button>
                <span dir="ltr" className="font-mono text-[12px]">
                  {k.preview}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Activity log card */}
      <div className="rounded-2xl bg-[var(--color-bg-soft)]/50 p-4 sm:p-6">
        {/* Header row — title block on the RTL start (visual right) and
            the search input on the RTL end (visual left). Reading the
            row right-to-left:
              [screen icon] [title + description] … [search 280px]
            Matches the design exactly, with the search living inline
            next to the header instead of taking a full second row. */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-1 items-start gap-3 text-right">
            {/* DOM order: icon FIRST → sits at the visual right edge
                (RTL start); title block SECOND → sits to the icon's
                left. Result reading right-to-left: [icon] [title]. */}
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-[var(--color-primary-strong)] shadow-[0_2px_8px_rgba(15,17,21,0.06)]">
              <ScreenGlyph />
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="text-[15px] font-bold text-[var(--color-fg)]">
                יומן פעילות
              </h3>
              <p className="mt-1 text-[12.5px] text-[var(--color-fg-muted)]">
                מעקב אחר כניסות ויציאות של כלל המשתמשים במערכת
              </p>
            </div>
          </div>

          <label className="flex h-10 w-full items-center gap-2 rounded-xl bg-white px-3 ring-1 ring-[var(--color-border-soft)] sm:w-[280px] sm:shrink-0">
            <SearchGlyph />
            <input
              value={activityQuery}
              onChange={(e) => setActivityQuery(e.target.value)}
              placeholder="חיפוש לפי שם, IP או אימייל..."
              className="min-w-0 flex-1 bg-transparent text-right text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)]"
            />
          </label>
        </div>

        <div className="mt-4 overflow-x-auto rounded-2xl bg-white ring-1 ring-[var(--color-border-soft)]">
          <table className="w-full min-w-[560px] border-collapse text-right text-[13px]">
            <thead className="bg-[var(--color-bg-soft)]/40 text-[var(--color-fg-muted)]">
              <tr>
                <th className="px-4 py-3 font-semibold">משתמש</th>
                <th className="px-4 py-3 font-semibold">תאריך ושעה</th>
                <th className="px-4 py-3 font-semibold">כתובת IP</th>
                <th className="px-4 py-3 font-semibold">מכשיר</th>
                <th className="px-4 py-3 font-semibold">דפדפן</th>
                <th className="px-4 py-3 font-semibold">סטטוס</th>
              </tr>
            </thead>
            <tbody>
              {filteredActivity.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-10 text-center text-[var(--color-fg-muted)]"
                  >
                    {activity.length === 0
                      ? "אין רישומי פעילות עדיין"
                      : "לא נמצאו תוצאות"}
                  </td>
                </tr>
              ) : (
                filteredActivity.map((a) => (
                  <tr
                    key={a.id}
                    className="border-t border-[var(--color-border-soft)]"
                  >
                    <td className="px-4 py-3">
                      <div className="font-semibold">
                        {a.actorName || "—"}
                      </div>
                      <div dir="ltr" className="text-[12px] text-[var(--color-fg-muted)] text-right">
                        {a.actorEmail}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[var(--color-fg-muted)]">
                      {fmtDate(a.createdAt)}
                    </td>
                    <td dir="ltr" className="px-4 py-3 text-right">
                      <span className="inline-flex items-center rounded-full bg-[var(--color-bg-soft)] px-2 py-1 font-mono text-[12px]">
                        {a.ipAddress || "—"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[var(--color-fg-muted)]">
                      {a.device || "—"}
                    </td>
                    <td className="px-4 py-3 text-[var(--color-fg-muted)]">
                      {a.browser || "—"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={a.status} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function StatusBadge({
  status,
}: {
  status: ActivityLogEntry["status"];
}) {
  const palette =
    status === "success"
      ? "bg-[#DEF56A] text-[#3C5400]"
      : status === "failure"
        ? "bg-[#FFE0E2] text-[#FF2056]"
        : "bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)]";
  return (
    <span
      className={[
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-semibold",
        palette,
      ].join(" ")}
    >
      {status === "success" && <CheckTinyGlyph />}
      {status === "failure" && <WarnTinyGlyph />}
      <span>{ACTIVITY_STATUS_LABEL[status]}</span>
    </span>
  );
}

function fmtDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yy}  ${hh}:${mi}`;
}

/* ---------- glyphs ---------- */

function KeyGlyph() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="8" cy="15" r="4" />
      <path d="M21 2 11 12M16 7l4 4" />
    </svg>
  );
}

function CopyGlyph() {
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
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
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
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function CheckTinyGlyph() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" strokeWidth="2" />
      <path d="m8.5 12.5 2.5 2.5 4.5-5.5" strokeWidth="2.4" />
    </svg>
  );
}

function WarnTinyGlyph() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 9v4M12 17h.01" />
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
    </svg>
  );
}

function ScreenGlyph() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2" y="3" width="20" height="14" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </svg>
  );
}

function SearchGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="text-[var(--color-fg-subtle)]"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}
