"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import {
  SETTINGS_TABS,
  type ActivityLogEntry,
  type ApiKey,
  type SettingsTabId,
  type SystemSettings,
} from "@/lib/db/settings-types";
import { GeneralTab } from "@/components/dashboard/settings/GeneralTab";
import { SecurityTab } from "@/components/dashboard/settings/SecurityTab";
import { BillingTab } from "@/components/dashboard/settings/BillingTab";
import {
  RecycleBinTab,
  TrashGlyph,
} from "@/components/dashboard/settings/RecycleBinTab";

/**
 * Top-level shell for /dashboard/settings.
 * Layout, reading right-to-left in RTL:
 *   - Title on the visual right ("הגדרות מערכת")
 *   - Tab rail just below it (4 pills, gear / bell / shield / card icons)
 *   - Tab content on the visual left, in a single rounded card
 */
export function SettingsView({
  initialSettings,
  initialApiKeys,
  initialActivity,
}: {
  initialSettings: SystemSettings;
  initialApiKeys: ApiKey[];
  initialActivity: ActivityLogEntry[];
}) {
  const [activeTab, setActiveTab] = React.useState<SettingsTabId>("general");

  // Deep-link support: /dashboard/settings?tab=billing (used by the
  // Tranzila return redirect and the sidebar/onboarding upgrade CTAs).
  // Reacts to query changes, not just mount, so clicking an upgrade CTA
  // while already on the settings page still switches tabs.
  const searchParams = useSearchParams();
  React.useEffect(() => {
    const tab = searchParams.get("tab");
    if (tab && SETTINGS_TABS.some((t) => t.id === tab)) {
      setActiveTab(tab as SettingsTabId);
    }
  }, [searchParams]);

  return (
    <div className="flex h-full flex-col bg-white" dir="rtl">
      <div className="px-4 pb-4 pt-8 sm:px-8">
        <h1 className="text-right text-[24px] font-bold text-[var(--color-fg)]">
          הגדרות מערכת
        </h1>
      </div>

      <div className="flex flex-1 flex-col gap-4 overflow-hidden px-4 pb-8 lg:flex-row lg:gap-6 lg:px-8">
        {/* Tab rail — RTL start (visual right) per the design. */}
        <aside className="w-full shrink-0 lg:w-[280px]">
          <nav className="flex gap-2 overflow-x-auto lg:flex-col lg:space-y-2 lg:gap-0">
            {SETTINGS_TABS.map((t) => {
              const active = t.id === activeTab;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={[
                    // DOM order: [label, icon]. In RTL flex with
                    // `justify-start`, the group clusters at the RTL
                    // start (visual right), so the label sits flush on
                    // the right edge with the icon immediately to its
                    // left — same right-aligned rhythm as the rest of
                    // the page.
                    "flex w-auto shrink-0 items-center justify-start gap-2.5 whitespace-nowrap rounded-2xl px-4 py-2.5 text-right text-[14px] font-semibold transition-colors lg:w-full lg:px-5 lg:py-3",
                    active
                      ? "bg-[var(--color-primary)] text-white shadow-[0_4px_16px_rgba(92,77,255,0.22)]"
                      : "bg-white text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]",
                  ].join(" ")}
                >
                  {/* DOM order swap: icon FIRST so it lands at the
                      visual right (RTL start), label SECOND so it sits
                      to the icon's left. */}
                  <TabIcon tab={t.id} active={active} />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Tab body — single rounded card, RTL end (visual left). */}
        <section className="scrollbar-modern min-w-0 flex-1 overflow-y-auto rounded-3xl border border-[var(--color-border-soft)] bg-white">
          {activeTab === "general" && (
            <GeneralTab initial={initialSettings} />
          )}
          {activeTab === "security" && (
            <SecurityTab
              initialApiKeys={initialApiKeys}
              initialActivity={initialActivity}
            />
          )}
          {activeTab === "billing" && <BillingTab />}
          {activeTab === "recycle-bin" && <RecycleBinTab />}
        </section>
      </div>
    </div>
  );
}

function TabIcon({ tab, active }: { tab: SettingsTabId; active: boolean }) {
  const color = active ? "currentColor" : "var(--color-fg-subtle)";
  const props = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: color,
    strokeWidth: "1.8",
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (tab) {
    case "general":
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
    case "security":
      return (
        <svg {...props}>
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        </svg>
      );
    case "billing":
      return (
        <svg {...props}>
          <rect x="2" y="5" width="20" height="14" rx="2" />
          <path d="M2 10h20" />
        </svg>
      );
    case "recycle-bin":
      return (
        <span style={{ color }} className="inline-flex">
          <TrashGlyph size={18} />
        </span>
      );
  }
}
