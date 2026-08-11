"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AdminButton, TextInput } from "@/components/admin/AdminUi";
import { RANGE_LABEL } from "@/lib/superadmin/types";
import type { DateRange, DateRangeKey } from "@/lib/superadmin/types";

const PRESETS: DateRangeKey[] = [
  "today",
  "last7",
  "last30",
  "this_month",
  "prev_month",
  "this_quarter",
];

/**
 * §9 — the global date filter.
 *
 * Writes to the URL so the whole page re-renders on the server with the new
 * range. Every metric on the dashboard therefore responds to it without any of
 * them holding their own copy of the selection.
 */
export function AdminDateFilter({ range }: { range: DateRange }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [customOpen, setCustomOpen] = React.useState(range.key === "custom");
  const [from, setFrom] = React.useState(range.from);
  const [to, setTo] = React.useState(range.to);

  const apply = (next: Record<string, string | undefined>) => {
    const q = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(next)) {
      if (v === undefined) q.delete(k);
      else q.set(k, v);
    }
    router.push(`${pathname}?${q.toString()}`);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {PRESETS.map((key) => (
        <AdminButton
          key={key}
          variant={range.key === key ? "primary" : "secondary"}
          onClick={() => {
            setCustomOpen(false);
            apply({ range: key, from: undefined, to: undefined });
          }}
        >
          {RANGE_LABEL[key]}
        </AdminButton>
      ))}

      <AdminButton
        variant={range.key === "custom" ? "primary" : "secondary"}
        onClick={() => setCustomOpen((v) => !v)}
        aria-expanded={customOpen}
      >
        {RANGE_LABEL.custom}
      </AdminButton>

      {customOpen && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--color-border)] bg-white p-2">
          <TextInput
            type="date"
            value={from}
            max={to}
            onChange={(e) => setFrom(e.target.value)}
            aria-label="מתאריך"
            className="w-40"
          />
          <span className="text-[13px] text-[var(--color-fg-muted)]">עד</span>
          <TextInput
            type="date"
            value={to}
            min={from}
            onChange={(e) => setTo(e.target.value)}
            aria-label="עד תאריך"
            className="w-40"
          />
          <AdminButton
            variant="primary"
            onClick={() => apply({ range: "custom", from, to })}
          >
            החלה
          </AdminButton>
        </div>
      )}
    </div>
  );
}
