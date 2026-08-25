"use client";

import * as React from "react";
import { getEntitlementsSnapshotAction } from "@/app/dashboard/settings/billing-actions";
import type { EntitlementsSnapshot } from "@/lib/entitlements/snapshot";
import { METRIC_LABELS } from "@/lib/entitlements/messages";
import {
  FAIR_USE_FOOTNOTE,
  UNLIMITED_LABEL,
} from "@/lib/db/settings-types";
import { Skeleton } from "@/components/ui/Skeleton";

/**
 * Usage against the plan's quotas — Dev Corrections §7, §8.
 *
 * §8's list of what the system must know ends with "current usage", and the
 * only reason to know it and not show it is to surprise people. A customer at
 * 940 of 1,000 contacts should find that out here, not by being refused
 * mid-import.
 *
 * §7's "Important" note governs every label: the user sees אנשי קשר, משימות,
 * פרויקטים, מסמכים, תפוצות — never the English terms — which is why the
 * labels come from `METRIC_LABELS` rather than being written inline.
 */
export function PlanUsageCard() {
  const [snapshot, setSnapshot] = React.useState<EntitlementsSnapshot | null>(
    null,
  );
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const s = await getEntitlementsSnapshotAction();
        if (!cancelled) setSnapshot(s);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <div className="rounded-2xl bg-[var(--color-bg-soft)]/50 p-4 sm:p-6">
        <Skeleton width="100%" height={140} />
      </div>
    );
  }

  // Nothing to report when quotas are not being enforced on this deploy —
  // showing "0 / 1,000" for limits that do not bite would be misinformation.
  if (!snapshot || !snapshot.enforced) return null;

  const rows = snapshot.metrics;
  const anyUnlimited = rows.some((r) => r.limit === null || r.isFairUse);

  return (
    <div className="rounded-2xl bg-[var(--color-bg-soft)]/50 p-4 text-right sm:p-6">
      <h3 className="mb-1 text-[14px] font-bold text-[var(--color-fg)]">
        השימוש שלך בחבילה
      </h3>
      <p className="mb-4 text-[12px] text-[var(--color-fg-muted)]">
        מכסות חודשיות מתאפסות בתחילת כל תקופת חיוב.
      </p>

      <div className="flex flex-col gap-3.5">
        {rows.map((row) => {
          const label = METRIC_LABELS[row.metric];

          // A metric the plan does not include at all is not "0 of 0" — it is
          // a feature that is absent, and a zeroed progress bar reads as
          // "you have used none of your allowance".
          if (row.locked) {
            return (
              <div
                key={row.metric}
                className="flex items-center justify-between gap-4 text-[13px]"
              >
                <span className="text-[var(--color-fg-muted)]">{label}</span>
                <span className="font-medium text-[var(--color-fg-subtle)]">
                  לא כלול בחבילה
                </span>
              </div>
            );
          }

          // "ללא הגבלה" — including the fair-use case, which the customer was
          // sold as unlimited and should keep seeing as unlimited. The
          // internal ceiling is a backstop, not a published number.
          if (row.limit === null || row.isFairUse) {
            return (
              <div
                key={row.metric}
                className="flex items-center justify-between gap-4 text-[13px]"
              >
                <span className="text-[var(--color-fg-muted)]">{label}</span>
                <span className="font-semibold text-[var(--color-fg)]">
                  {UNLIMITED_LABEL}
                </span>
              </div>
            );
          }

          const ratio = row.ratio ?? 0;
          // Amber from 80%, red at the limit — the point is to warn before the
          // wall, not to colour it in afterwards.
          const tone =
            ratio >= 1
              ? "bg-[#B3261E]"
              : ratio >= 0.8
                ? "bg-[#D97706]"
                : "bg-[var(--color-primary)]";

          return (
            <div key={row.metric} className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-4 text-[13px]">
                <span className="text-[var(--color-fg-muted)]">{label}</span>
                <span className="font-semibold text-[var(--color-fg)]">
                  <bdi>
                    {row.used.toLocaleString("he-IL")} /{" "}
                    {row.limit.toLocaleString("he-IL")}
                  </bdi>
                </span>
              </div>
              <div
                className="h-1.5 overflow-hidden rounded-full bg-[var(--color-border-soft)]"
                role="progressbar"
                aria-label={label}
                aria-valuenow={row.used}
                aria-valuemin={0}
                aria-valuemax={row.limit}
              >
                <div
                  className={`h-full rounded-full transition-[width] ${tone}`}
                  style={{ width: `${Math.round(ratio * 100)}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* §6 — the asterisk on any "ללא הגבלה" above needs its footnote. */}
      {anyUnlimited && (
        <p className="mt-4 text-[11px] leading-relaxed text-[var(--color-fg-subtle)]">
          {FAIR_USE_FOOTNOTE}
        </p>
      )}
    </div>
  );
}
