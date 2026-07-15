"use client";

import * as React from "react";
import Link from "next/link";
import type { DashboardUpcomingMeeting } from "@/lib/db/dashboard";

/* ===========================================================================
 * DashboardMeetingModal — spec 14.2. Read-only review modal opened when
 * a row in the dashboard's "פגישות קרובות" widget is clicked, instead of
 * navigating to the calendar. Shows the meeting's title, time range,
 * location, participants / linked entity, and — when Google provisioned
 * a Meet room — a clickable "הצטרפות ל-Google Meet" button.
 *
 * Dialog chrome mirrors InviteMemberDialog (dialog-anim-backdrop /
 * dialog-anim-card, dir="rtl", ✕ close, Escape closes).
 * ========================================================================= */

const DAYS_HE = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

function timeOf(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** "יום שלישי, 14 ביולי 2026 · 10:00–11:00" (or the day label only for
 *  all-day events). Falls back to the start time alone when the end
 *  timestamp is missing/invalid. */
function formatMeetingRange(m: DashboardUpcomingMeeting): string {
  const start = new Date(m.startsAt);
  if (Number.isNaN(start.getTime())) return "";
  const day = `יום ${DAYS_HE[start.getDay()]}, ${start.toLocaleDateString(
    "he-IL",
    { day: "numeric", month: "long", year: "numeric" },
  )}`;
  if (m.allDay) return `${day} · כל היום`;
  const end = new Date(m.endsAt);
  const range = Number.isNaN(end.getTime())
    ? timeOf(m.startsAt)
    : `${timeOf(m.startsAt)}–${timeOf(m.endsAt)}`;
  return `${day} · ${range}`;
}

export function DashboardMeetingModal({
  meeting,
  onClose,
}: {
  meeting: DashboardUpcomingMeeting;
  onClose: () => void;
}) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="פרטי פגישה"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex max-h-[92dvh] w-full max-w-[480px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
          >
            <XGlyph />
          </button>
          <h2 className="text-[17px] font-bold text-[var(--color-fg)]">
            פרטי פגישה
          </h2>
        </div>

        <div className="space-y-4 overflow-y-auto px-4 py-5 sm:px-6">
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#FCE7F3] text-[#9D174D]"
            >
              <CalGlyph />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[16px] font-bold leading-snug text-[var(--color-fg)]">
                {meeting.title}
              </p>
              <p className="mt-1 text-[13px] text-[var(--color-fg-muted)]">
                {formatMeetingRange(meeting)}
              </p>
            </div>
          </div>

          <dl className="space-y-2.5">
            {meeting.location.trim() && (
              <MetaRow label="מיקום">
                <span className="text-[var(--color-fg)]">
                  {meeting.location}
                </span>
              </MetaRow>
            )}
            {meeting.participants.length > 0 && (
              <MetaRow label="משתתפים">
                <span className="flex flex-wrap gap-1.5">
                  {meeting.participants.map((p) => (
                    <span
                      key={p}
                      className="inline-flex items-center rounded-full bg-[var(--color-bg-soft)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--color-fg)]"
                    >
                      {p}
                    </span>
                  ))}
                </span>
              </MetaRow>
            )}
            {meeting.linkedEntity.trim() && (
              <MetaRow label="מקושר ל">
                <span className="text-[var(--color-fg)]">
                  {meeting.linkedEntity}
                </span>
              </MetaRow>
            )}
          </dl>

          {meeting.meetLink && (
            <a
              href={meeting.meetLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center gap-2 rounded-full bg-[var(--color-primary)] px-5 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)]"
            >
              <VideoGlyph />
              <span>הצטרפות ל-Google Meet</span>
            </a>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)] px-6 py-4">
          <Link
            href="/dashboard/calendar"
            className="text-[12.5px] font-semibold text-[var(--color-primary-strong)] hover:underline"
          >
            פתיחה ביומן ←
          </Link>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-[var(--color-border-soft)] bg-white px-4 py-2 text-[13px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-white"
          >
            סגירה
          </button>
        </div>
      </div>
    </div>
  );
}

function MetaRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline gap-2 text-[13px]">
      <dt className="w-[76px] shrink-0 font-semibold text-[var(--color-fg-muted)]">
        {label}
      </dt>
      <dd className="min-w-0 flex-1">{children}</dd>
    </div>
  );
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

function CalGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  );
}

function VideoGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m22 8-6 4 6 4V8Z" />
      <rect x="2" y="6" width="14" height="12" rx="2" />
    </svg>
  );
}
