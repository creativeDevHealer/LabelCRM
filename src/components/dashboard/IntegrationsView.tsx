"use client";

import * as React from "react";
import {
  INTEGRATION_CATEGORIES,
  type CategoryIconKind,
  type Integration,
  type IntegrationCategory,
} from "@/lib/db/integrations-catalog";
import { IntegrationDetailDialog } from "@/components/dashboard/IntegrationDetailDialog";
import { Toast, Toaster, useToast } from "@/components/ui/Toast";
import { BrandIcon } from "@/components/dashboard/IntegrationBrandIcons";

/**
 * /dashboard/integrations — catalog of available integrations as cards
 * filtered by category. Clicking a non-coming-soon card opens the
 * IntegrationDetailDialog where the user configures and connects.
 *
 * Layout, reading right-to-left:
 *   - Title + subtitle in the page header (RTL start)
 *   - Filter pills row (active pill = black fill, matches the design)
 *   - 3-column grid of integration cards
 */
export function IntegrationsView({
  initial,
}: {
  initial: Integration[];
}) {
  const [items, setItems] = React.useState<Integration[]>(initial);
  const [filter, setFilter] = React.useState<IntegrationCategory | "all">(
    "all",
  );
  const [active, setActive] = React.useState<Integration | null>(null);
  // Unified toast — see src/components/ui/Toast.tsx. Auto-dismiss
  // timing lives inside the hook.
  const { toast, showToast, dismissToast } = useToast();

  // Pick up redirect params from OAuth callbacks. Both Facebook
  // (`?fb=connected|error`) and Google Calendar (`?gcal=connected|error`)
  // bounce here after the user finishes their consent flow. `?open=<id>`
  // deep-links straight into an integration's detail dialog (used by
  // the contacts page's "connect a lead source" links).
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const fb = params.get("fb");
    const gcal = params.get("gcal");
    const open = params.get("open");
    if (open) {
      const match = initial.find((i) => i.id === open && !i.comingSoon);
      if (match) setActive(match);
    }
    if (fb === "connected") {
      showToast({ message: "חיבור Facebook הושלם", variant: "success" });
    } else if (fb === "error") {
      const reason = params.get("reason") ?? "";
      showToast({
        message: `חיבור Facebook נכשל${reason ? `: ${reason}` : ""}`,
        variant: "error",
      });
    } else if (gcal === "connected") {
      showToast({
        message: "חיבור Google Calendar הושלם",
        variant: "success",
      });
    } else if (gcal === "error") {
      const reason = params.get("reason") ?? "";
      showToast({
        message: `חיבור Google Calendar נכשל${reason ? `: ${reason}` : ""}`,
        variant: "error",
      });
    }
    if (fb || gcal || open) {
      const url = new URL(window.location.href);
      ["fb", "gcal", "reason", "open"].forEach((k) =>
        url.searchParams.delete(k),
      );
      window.history.replaceState({}, "", url.toString());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const visible = React.useMemo(
    () =>
      filter === "all"
        ? items
        : items.filter((i) => i.category === filter),
    [items, filter],
  );

  // Lee §3 — the grid is split into "available now" / "coming soon"
  // sections. The category filter applies within each; an empty
  // section is hidden entirely.
  const availableNow = React.useMemo(
    () => visible.filter((i) => !i.comingSoon),
    [visible],
  );
  const comingSoon = React.useMemo(
    () => visible.filter((i) => i.comingSoon),
    [visible],
  );

  // After a successful connect/disconnect, replace the integration in
  // local state so the card re-renders immediately without needing a
  // full router refresh.
  const handleConnectionChange = (next: Integration) => {
    setItems((prev) => prev.map((i) => (i.id === next.id ? next : i)));
    setActive(next);
  };

  return (
    <div className="flex h-full flex-col bg-white" dir="rtl">
      {/* OAuth-callback toast — unified component. */}
      <Toaster>
        {toast && <Toast {...toast} onDismiss={dismissToast} />}
      </Toaster>
      <div className="px-4 pb-4 pt-8 text-right sm:px-8">
        <h1 className="text-[24px] font-bold text-[var(--color-fg)]">
          אינטגרציות ופלאגינים
        </h1>
        <p className="mt-1 text-[14px] text-[var(--color-fg-muted)]">
          הרחיבו את יכולות המערכת בעזרת חיבור לשירותים חיצוניים שאתה כבר אוהב
        </p>
      </div>

      {/* Filter pills — `justify-start` in RTL flex clusters them at the
          RTL start (visual RIGHT). DOM[0] = "הכל" sits flush against
          the right edge, the rest of the pills flow leftward in order.
          Each pill is `icon + label` reading right-to-left. */}
      <div className="flex flex-wrap items-center justify-start gap-2.5 border-t border-[var(--color-border-soft)] px-4 py-5 sm:px-8">
        {INTEGRATION_CATEGORIES.map((c) => {
          const active = c.id === filter;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => setFilter(c.id)}
              className={[
                "inline-flex h-9 items-center gap-2 rounded-full px-5 text-[13px] font-semibold transition-colors",
                active
                  ? "bg-[#0F1115] text-white"
                  : "border border-[var(--color-border)] bg-white text-[var(--color-fg)] hover:bg-[var(--color-bg-soft)]",
              ].join(" ")}
            >
              {/* DOM order: icon first (visual right edge of pill),
                  label second (to its left), so the pill reads
                  right-to-left as: [icon] [label]. */}
              <CategoryGlyph kind={c.icon} />
              <span>{c.label}</span>
            </button>
          );
        })}
      </div>

      {/* Cards — two sections: available now, then coming soon (Lee §3) */}
      <div className="scrollbar-modern flex-1 overflow-y-auto px-4 pb-10 sm:px-8">
        {availableNow.length > 0 && (
          <section>
            <SectionHeading>זמינות עכשיו</SectionHeading>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {availableNow.map((i) => (
                <IntegrationCard
                  key={i.id}
                  integration={i}
                  onClick={() => setActive(i)}
                />
              ))}
            </div>
          </section>
        )}

        {comingSoon.length > 0 && (
          <section className={availableNow.length > 0 ? "mt-9" : ""}>
            <SectionHeading>בקרוב</SectionHeading>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {comingSoon.map((i) => (
                <IntegrationCard
                  key={i.id}
                  integration={i}
                  onClick={() => undefined}
                />
              ))}
            </div>
          </section>
        )}

        {visible.length === 0 && (
          <div className="py-12 text-center text-[14px] text-[var(--color-fg-muted)]">
            אין אינטגרציות בקטגוריה זו
          </div>
        )}
      </div>

      {active && (
        <IntegrationDetailDialog
          integration={active}
          onClose={() => setActive(null)}
          onConnectionChange={handleConnectionChange}
        />
      )}
    </div>
  );
}

/** Section separator heading — label at the RTL start with a soft rule
 *  filling the remaining row width. */
function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-center gap-3">
      <h2 className="shrink-0 text-[15px] font-bold text-[var(--color-fg)]">
        {children}
      </h2>
      <span
        aria-hidden="true"
        className="h-px flex-1 bg-[var(--color-border-soft)]"
      />
    </div>
  );
}

/* ===========================================================================
 * Single card
 * ========================================================================= */

function IntegrationCard({
  integration,
  onClick,
}: {
  integration: Integration;
  onClick: () => void;
}) {
  // Card layout matches the design exactly, RTL reading right-to-left:
  //
  //   [icon]                       [status pill]
  //   ─────────────────────────────────────────
  //   Title (right-aligned, big)
  //   Description (right-aligned)
  //   ─────────────────────────────────────────
  //   [           CTA button (full width)          ]
  //
  // DOM order for the top row uses `justify-between` with [icon, pill]
  // — DOM[0] (icon) lands at the RTL start (visual right), DOM[1]
  // (pill) at the RTL end (visual left).
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={integration.comingSoon}
      className={[
        "group flex flex-col items-stretch gap-4 rounded-2xl border border-[var(--color-border-soft)] bg-white p-6 text-right transition-shadow",
        integration.comingSoon
          ? "cursor-not-allowed opacity-95"
          : "hover:shadow-[0_8px_24px_rgba(15,17,21,0.08)]",
      ].join(" ")}
    >
      <div className="flex items-start justify-between gap-3">
        <span
          className="grid h-12 w-12 shrink-0 place-items-center rounded-full"
          style={{
            backgroundColor: integration.iconBg,
            color: integration.iconFg ?? "#FFFFFF",
          }}
        >
          <BrandIcon id={integration.id} fallback={integration.iconText} />
        </span>
        <StatusPill
          state={integration.state}
          comingSoon={integration.comingSoon}
        />
      </div>

      <div>
        <h3 className="text-[18px] font-bold text-[var(--color-fg)]">
          {integration.name}
        </h3>
        {/* English brand under the Hebrew title (Lee §2) — small muted
            LTR line, right-aligned so it hugs the RTL title above. */}
        {integration.brandName && (
          <p
            dir="ltr"
            className="mt-0.5 text-right text-[11.5px] text-[var(--color-fg-muted)]"
          >
            {integration.brandName}
          </p>
        )}
        <p className="mt-2 text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
          {integration.description}
        </p>
      </div>

      {/* CTA pill at the bottom — full row width to match the design.
          Hidden for coming-soon integrations since they're non-
          interactive. */}
      {!integration.comingSoon && (
        <span className="mt-auto inline-flex h-10 w-full items-center justify-center rounded-full bg-[var(--color-bg-soft)] px-5 text-[13px] font-semibold text-[var(--color-fg)] group-hover:bg-[var(--color-border-soft)]">
          {ctaLabelFor(integration)}
        </span>
      )}
    </button>
  );
}

function ctaLabelFor(i: Integration): string {
  if (i.state === "connected") return "מחובר · נהל הגדרות";
  if (i.state === "waiting") return "השלם הגדרות";
  return "חבר עכשיו";
}

/** Filter-pill icon. Stroke uses `currentColor` so the icon inherits
 *  the pill's foreground tone (white when active, dark when not). */
export function CategoryGlyph({ kind }: { kind: CategoryIconKind }) {
  const p = {
    width: 14,
    height: 14,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "1.8",
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (kind) {
    case "all":
      // Sparkle — "everything"
      return (
        <svg {...p}>
          <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" />
        </svg>
      );
    case "chat":
      // Speech bubble — chats & comms
      return (
        <svg {...p}>
          <path d="M21 12c0 4-4 7-9 7-1.5 0-2.9-.2-4.1-.6L3 20l1.6-3.4C3.6 15.4 3 13.7 3 12c0-4 4-7 9-7s9 3 9 7z" />
        </svg>
      );
    case "calendar":
      // Calendar grid — calendar & meetings
      return (
        <svg {...p}>
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M3 10h18M8 3v4M16 3v4" />
        </svg>
      );
    case "bolt":
      // Lightning bolt — integration / automation
      return (
        <svg {...p}>
          <path d="M13 2 3 14h7l-1 8 10-12h-7l1-8z" />
        </svg>
      );
    case "receipt":
      // Receipt — accounting / bookkeeping
      return (
        <svg {...p}>
          <path d="M6 2h12v20l-3-2-3 2-3-2-3 2z" />
          <path d="M9 8h6M9 12h6M9 16h3" />
        </svg>
      );
    case "phone":
      // Phone receiver — switchboards & telephony
      return (
        <svg {...p}>
          <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3-8.7A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.4 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.9.6 2.8.7a2 2 0 0 1 1.7 2z" />
        </svg>
      );
  }
}

function StatusPill({
  state,
  comingSoon,
}: {
  state: Integration["state"];
  comingSoon?: boolean;
}) {
  if (comingSoon) {
    return (
      <span className="inline-flex items-center rounded-full bg-[#FFF4C8] px-2.5 py-1 text-[11px] font-semibold text-[#8A6500]">
        בקרוב!
      </span>
    );
  }
  switch (state) {
    case "connected":
      return (
        <span className="inline-flex items-center rounded-full bg-[#DEF56A] px-2.5 py-1 text-[11px] font-semibold text-[#3C5400]">
          מחובר
        </span>
      );
    case "waiting":
      return (
        <span className="inline-flex items-center rounded-full bg-[#FFE0E2] px-2.5 py-1 text-[11px] font-semibold text-[#9F1239]">
          המתנה לחיבור
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center rounded-full bg-[var(--color-bg-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--color-fg-muted)]">
          לא מחובר
        </span>
      );
  }
}
