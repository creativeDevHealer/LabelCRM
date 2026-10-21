"use client";

import * as React from "react";
import { InfoTip, formatNumber, formatPercent } from "@/components/admin/AdminUi";
import type { FunnelStage, GrowthPoint, JourneyStep } from "@/lib/superadmin/types";

/**
 * §14 growth chart and §13 acquisition funnel.
 *
 * Hand-rolled SVG rather than a charting dependency, matching how the customer
 * dashboard's revenue chart is already built (DashboardView → RevenueChart).
 * That keeps the console's visual language identical to the product's per §1,
 * and avoids adding a ~100KB chart library to a deliberately small dep set.
 *
 * §38 — charts render full-width and stack on mobile; the SVG uses a
 * `viewBox` with `preserveAspectRatio="none"` on the plot area so it scales to
 * the container without the labels distorting.
 */

const SERIES = [
  { key: "newWorkspaces", label: "הרשמות חדשות", color: "var(--color-primary-accessible)" },
  { key: "payingWorkspaces", label: "לקוחות משלמים", color: "var(--color-success)" },
  { key: "cancelledWorkspaces", label: "ביטולים", color: "var(--color-error)" },
] as const;

type SeriesKey = (typeof SERIES)[number]["key"];

export function GrowthChart({ points }: { points: GrowthPoint[] }) {
  const [hidden, setHidden] = React.useState<Set<SeriesKey>>(new Set());
  const [hover, setHover] = React.useState<number | null>(null);

  const visible = SERIES.filter((s) => !hidden.has(s.key));
  const max = Math.max(
    1,
    ...points.flatMap((p) => visible.map((s) => p[s.key])),
  );

  // Fixed internal coordinate space; the SVG scales to its container.
  const W = 640;
  const H = 200;
  const PAD = 8;

  const x = (i: number) =>
    points.length <= 1 ? W / 2 : (i / (points.length - 1)) * (W - PAD * 2) + PAD;
  const y = (v: number) => H - PAD - (v / max) * (H - PAD * 2);

  const path = (key: SeriesKey) =>
    points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(p[key])}`).join(" ");

  if (points.length === 0) {
    return (
      <p className="py-10 text-center text-[13px] text-[var(--color-fg-muted)]">
        אין נתונים להצגה.
      </p>
    );
  }

  const active = hover !== null ? points[hover] : null;

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-3">
        {SERIES.map((s) => {
          const off = hidden.has(s.key);
          return (
            <button
              key={s.key}
              type="button"
              onClick={() =>
                setHidden((prev) => {
                  const next = new Set(prev);
                  if (next.has(s.key)) next.delete(s.key);
                  else next.add(s.key);
                  return next;
                })
              }
              aria-pressed={!off}
              className={`flex items-center gap-1.5 text-[12px] transition-opacity ${
                off ? "opacity-40" : ""
              }`}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ background: s.color }}
                aria-hidden
              />
              {s.label}
            </button>
          );
        })}
      </div>

      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-48 w-full"
          role="img"
          aria-label="גרף צמיחה"
          onMouseLeave={() => setHover(null)}
        >
          {/* Horizontal gridlines at 0 / 50% / 100% of the max. */}
          {[0, 0.5, 1].map((f) => (
            <line
              key={f}
              x1={PAD}
              x2={W - PAD}
              y1={y(max * f)}
              y2={y(max * f)}
              stroke="var(--color-border-soft)"
              strokeWidth={1}
            />
          ))}

          {visible.map((s) => (
            <path
              key={s.key}
              d={path(s.key)}
              fill="none"
              stroke={s.color}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}

          {/* Invisible full-height hit targets: hovering a 2px line is
              impossible on a dense chart, and impossible on touch. */}
          {points.map((_, i) => (
            <rect
              key={i}
              x={x(i) - (W - PAD * 2) / points.length / 2}
              y={0}
              width={(W - PAD * 2) / points.length}
              height={H}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
            />
          ))}

          {hover !== null && (
            <line
              x1={x(hover)}
              x2={x(hover)}
              y1={PAD}
              y2={H - PAD}
              stroke="var(--color-border)"
              strokeWidth={1}
            />
          )}
        </svg>

        {active && (
          <div className="pointer-events-none absolute top-0 rounded-xl bg-[var(--color-fg)] px-3 py-2 text-[12px] text-white ltr:left-0 rtl:right-0">
            <p className="mb-1 font-medium">{active.label}</p>
            {visible.map((s) => (
              <p key={s.key} className="flex justify-between gap-3">
                <span className="opacity-80">{s.label}</span>
                <span>{formatNumber(active[s.key])}</span>
              </p>
            ))}
          </div>
        )}
      </div>

      <div className="mt-1 flex justify-between text-[11px] text-[var(--color-fg-subtle)]">
        <span>{points[0]?.label}</span>
        <span>{points[points.length - 1]?.label}</span>
      </div>
    </div>
  );
}

/**
 * §13 — the acquisition funnel.
 *
 * Rendered as proportional bars rather than a trapezoid: the conversion
 * percentages between stages are the number that matters, and a literal funnel
 * shape makes the small tail stages unreadable once the top stage is large.
 */
/**
 * Journey table (Dev Corrections 13, Task 4): step · reached · continued ·
 * drop-off. The step with the highest drop-off rate (among steps someone
 * reached) is highlighted, since that is the page to fix first.
 */
export function JourneyChart({ steps }: { steps: JourneyStep[] }) {
  const worst = steps.reduce<JourneyStep | null>(
    (w, s) =>
      s.dropPct !== null && s.dropPct > (w?.dropPct ?? -1) ? s : w,
    null,
  );

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-[13px]">
        <thead>
          <tr className="text-right text-[11px] text-[var(--color-fg-muted)]">
            <th className="py-2 pe-3 font-medium">שלב</th>
            <th className="py-2 pe-3 text-left font-medium">הגיעו</th>
            <th className="py-2 pe-3 text-left font-medium">המשיכו</th>
            <th className="py-2 text-left font-medium">נשירה</th>
          </tr>
        </thead>
        <tbody>
          {steps.map((s) => {
            const isWorst = worst !== null && s.key === worst.key && (s.dropped ?? 0) > 0;
            return (
              <tr
                key={s.key}
                className={`border-t border-[var(--color-border-soft)] ${isWorst ? "bg-[#fdeaea]" : ""}`}
              >
                <td className="py-2 pe-3">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="font-medium">{s.label}</span>
                    <span className="text-[var(--color-fg-muted)]">· {s.page}</span>
                    <InfoTip text={s.hint} />
                  </span>
                </td>
                <td className="py-2 pe-3 text-left font-semibold tabular-nums">
                  {formatNumber(s.reached)}
                </td>
                <td className="py-2 pe-3 text-left tabular-nums">
                  {s.continued === null ? "—" : formatNumber(s.continued)}
                </td>
                <td
                  className={`py-2 text-left tabular-nums ${isWorst ? "font-semibold text-[#b42318]" : ""}`}
                >
                  {s.dropPct === null
                    ? "—"
                    : `${formatPercent(s.dropPct)} (${formatNumber(s.dropped ?? 0)})`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function FunnelChart({ stages }: { stages: FunnelStage[] }) {
  const top = Math.max(1, ...stages.map((s) => s.count));

  return (
    <ol className="space-y-3">
      {stages.map((stage) => (
        <li key={stage.key}>
          <div className="mb-1 flex items-baseline justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[13px] text-[var(--color-fg)]">
              {stage.label}
              <InfoTip text={stage.hint} />
              {stage.unavailable && (
                <span className="ms-1.5 text-[11px] text-[var(--color-fg-subtle)]">
                  (טרם נאסף מידע)
                </span>
              )}
            </span>
            <span className="flex items-baseline gap-2">
              <span className="text-[13px] font-semibold">
                {formatNumber(stage.count)}
              </span>
              {stage.conversionFromPrev !== null && (
                <span className="text-[11px] text-[var(--color-fg-muted)]">
                  {formatPercent(stage.conversionFromPrev)}
                </span>
              )}
            </span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-[var(--color-bg-soft)]">
            <div
              className="h-full rounded-full bg-[var(--color-primary)]"
              style={{ width: `${Math.max(1, (stage.count / top) * 100)}%` }}
            />
          </div>
        </li>
      ))}
    </ol>
  );
}
