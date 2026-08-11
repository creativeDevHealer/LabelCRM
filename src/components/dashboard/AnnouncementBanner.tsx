"use client";

import * as React from "react";
import { dismissAnnouncementAction } from "@/app/dashboard/announcement-actions";
import type { ActiveAnnouncement } from "@/lib/superadmin/announcements";

/**
 * §30 — the customer-facing announcement banner.
 *
 * Sits at the top of the dashboard, inside the scroll container so it scrolls
 * away rather than permanently eating vertical space.
 *
 * Dismissal is optimistic: the row disappears immediately and the write happens
 * in the background. If that write fails the banner reappears on the next page
 * load, which is a far better failure mode than a ✕ that visibly does nothing.
 */
export function AnnouncementBanner({
  announcement,
}: {
  announcement: ActiveAnnouncement;
}) {
  const [hidden, setHidden] = React.useState(false);
  if (hidden) return null;

  const dismiss = () => {
    setHidden(true);
    void dismissAnnouncementAction(announcement.id);
  };

  return (
    <div
      role="status"
      className="mx-4 mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-[var(--color-primary-bg)] px-4 py-2.5 text-[13px] text-[var(--color-fg)] lg:mx-6"
    >
      <p className="min-w-0 flex-1">{announcement.message}</p>

      {announcement.ctaText && announcement.ctaUrl && (
        <a
          href={announcement.ctaUrl}
          target="_blank"
          // Announcement URLs are entered by Label staff, but the link opens in
          // a new tab, so `noopener` is still the right default.
          rel="noopener noreferrer"
          className="rounded-lg bg-white px-3 py-1.5 text-[12px] font-medium text-[var(--color-primary-accessible)] transition-colors hover:bg-[var(--color-bg-soft)]"
        >
          {announcement.ctaText}
        </a>
      )}

      {announcement.allowDismiss && (
        <button
          type="button"
          onClick={dismiss}
          aria-label="סגירת ההודעה"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[var(--color-fg-muted)] transition-colors hover:bg-white/70"
        >
          ✕
        </button>
      )}
    </div>
  );
}
