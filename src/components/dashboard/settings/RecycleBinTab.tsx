"use client";

import * as React from "react";
import {
  listRecycleBinAction,
  purgeRecycleBinAction,
  restoreRecycleBinAction,
} from "@/app/dashboard/settings/recycle-bin-actions";
import {
  RECYCLE_BIN_ENTITY_TYPES,
  RECYCLE_BIN_RETENTION_DAYS,
  RECYCLE_BIN_TYPE_LABEL,
  daysRemaining,
  restoredMessage,
  type RecycleBinEntityType,
  type RecycleBinItem,
} from "@/lib/recycle-bin/types";
import { fmtDocDateTime } from "@/lib/document-dates";
import { CheckBox } from "@/components/ui/Checkbox";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { SkeletonTable } from "@/components/ui/Skeleton";
import { ButtonSpinner } from "@/components/ui/Spinner";
import { Toast, Toaster, useToast } from "@/components/ui/Toast";

type TypeFilter = "all" | RecycleBinEntityType;

/**
 * Settings → "סל מחזור". Everything deleted from contacts, projects, tasks,
 * documents and the calendar, for 30 days. The list is already filtered by
 * the server (RLS) to the entity types the viewer may delete; restore and
 * permanent delete are re-checked there too.
 */
export function RecycleBinTab() {
  const [items, setItems] = React.useState<RecycleBinItem[] | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [filter, setFilter] = React.useState<TypeFilter>("all");
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [busyIds, setBusyIds] = React.useState<Set<string>>(new Set());
  const [confirmPurge, setConfirmPurge] = React.useState<string[] | null>(null);
  const [purging, setPurging] = React.useState(false);
  const { toast, showToast, dismissToast } = useToast();
  // Rendered once on mount; "days remaining" doesn't need a live clock.
  const [now] = React.useState(() => Date.now());

  const load = React.useCallback(async () => {
    setLoadError(null);
    const res = await listRecycleBinAction().catch(() => ({
      error: "טעינת סל המחזור נכשלה",
      data: undefined,
    }));
    if (res.error || !res.data) {
      setLoadError(res.error ?? "טעינת סל המחזור נכשלה");
      setItems([]);
      return;
    }
    setItems(res.data);
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const counts = React.useMemo(() => {
    const c = new Map<RecycleBinEntityType, number>();
    for (const it of items ?? []) c.set(it.entityType, (c.get(it.entityType) ?? 0) + 1);
    return c;
  }, [items]);

  const visible = React.useMemo(
    () =>
      (items ?? []).filter((it) => filter === "all" || it.entityType === filter),
    [items, filter],
  );

  const visibleSelected = visible.filter((it) => selected.has(it.id));
  const allChecked = visible.length > 0 && visibleSelected.length === visible.length;

  const setBusy = (ids: string[], on: boolean) =>
    setBusyIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const dropItems = (ids: string[]) => {
    const gone = new Set(ids);
    setItems((prev) => (prev ?? []).filter((it) => !gone.has(it.id)));
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
  };

  const restore = async (ids: string[]) => {
    if (ids.length === 0) return;
    setBusy(ids, true);
    try {
      const res = await restoreRecycleBinAction(ids).catch(() => ({
        error: "השחזור נכשל. נסו שוב.",
        restoredIds: [] as string[],
        restoredEntityIds: [] as string[],
        warnings: [] as string[],
      }));
      if (res.restoredIds.length > 0) dropItems(res.restoredIds);
      if (res.error) {
        showToast({ message: res.error, variant: "error" });
        // Stale entries (already restored elsewhere) leave the bin too.
        void load();
        return;
      }
      const n = res.restoredIds.length;
      // BUG-016 — name the entity ("איש הקשר שוחזר בהצלחה") when every restored
      // item is of one type; mixed selections get the generic count.
      const types = new Set(
        (items ?? [])
          .filter((it) => res.restoredIds.includes(it.id))
          .map((it) => it.entityType),
      );
      const base =
        n === 0
          ? "הפריט כבר קיים במערכת"
          : types.size === 1
            ? restoredMessage([...types][0], n)
            : `${n} פריטים שוחזרו בהצלחה`;
      if (res.warnings.length > 0) {
        showToast({
          message: `${base}. ${res.warnings[0]}${
            res.warnings.length > 1 ? ` (ועוד ${res.warnings.length - 1})` : ""
          }`,
          durationMs: 9000,
        });
        void load();
      } else {
        showToast(base);
      }
    } finally {
      setBusy(ids, false);
    }
  };

  const purge = async () => {
    const ids = confirmPurge ?? [];
    if (ids.length === 0) return;
    setPurging(true);
    try {
      const res = await purgeRecycleBinAction(ids).catch(() => ({
        error: "המחיקה לצמיתות נכשלה. נסו שוב.",
        purgedIds: [] as string[],
      }));
      if (res.purgedIds.length > 0) dropItems(res.purgedIds);
      setConfirmPurge(null);
      if (res.error) {
        showToast({ message: res.error, variant: "error" });
        return;
      }
      showToast(
        res.purgedIds.length === 1
          ? "הפריט נמחק לצמיתות"
          : `${res.purgedIds.length} פריטים נמחקו לצמיתות`,
      );
    } finally {
      setPurging(false);
    }
  };

  const toggleAll = (on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const it of visible) {
        if (on) next.add(it.id);
        else next.delete(it.id);
      }
      return next;
    });

  const toggleOne = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const bulkIds = visibleSelected.map((it) => it.id);
  const bulkBusy = bulkIds.some((id) => busyIds.has(id));

  return (
    <div className="space-y-6 p-4 sm:p-8">
      <header className="border-b border-[var(--color-border-soft)] pb-4 text-right">
        <h2 className="text-[20px] font-bold text-[var(--color-fg)]">סל מחזור</h2>
        <p className="mt-1 text-[12.5px] text-[var(--color-fg-muted)]">
          פריטים שנמחקו נשמרים כאן {RECYCLE_BIN_RETENTION_DAYS} יום, וניתן לשחזר
          אותם עם כל הנתונים והקישורים שלהם. בתום התקופה הם נמחקים לצמיתות.
          מוצגים רק סוגי פריטים שיש לך הרשאה למחוק.
        </p>
      </header>

      <div className="rounded-2xl bg-[var(--color-bg-soft)]/50 p-4 sm:p-6">
        {/* Toolbar: type filter (RTL start) · bulk actions (RTL end). */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="סינון לפי סוג">
            <FilterPill
              active={filter === "all"}
              onClick={() => setFilter("all")}
              label="הכול"
              count={items?.length ?? 0}
            />
            {RECYCLE_BIN_ENTITY_TYPES.map((t) => (
              <FilterPill
                key={t}
                active={filter === t}
                onClick={() => setFilter(t)}
                label={RECYCLE_BIN_TYPE_LABEL[t]}
                count={counts.get(t) ?? 0}
              />
            ))}
          </div>

          {bulkIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12.5px] font-medium text-[var(--color-fg-muted)]">
                {bulkIds.length} נבחרו
              </span>
              <button
                type="button"
                onClick={() => void restore(bulkIds)}
                disabled={bulkBusy}
                aria-busy={bulkBusy || undefined}
                className="relative inline-flex h-9 items-center rounded-xl bg-white px-3.5 text-[13px] font-semibold text-[var(--color-primary-strong)] ring-1 ring-[var(--color-border-soft)] transition-colors hover:bg-[var(--color-primary-bg)] disabled:opacity-50"
              >
                <span className={bulkBusy ? "invisible" : ""}>שחזור</span>
                <ButtonSpinner loading={bulkBusy} size={16} />
              </button>
              <button
                type="button"
                onClick={() => setConfirmPurge(bulkIds)}
                disabled={bulkBusy}
                className="inline-flex h-9 items-center rounded-xl bg-white px-3.5 text-[13px] font-semibold text-[#B3261E] ring-1 ring-[var(--color-border-soft)] transition-colors hover:bg-[#FFE9E7] disabled:opacity-50"
              >
                מחיקה לצמיתות
              </button>
            </div>
          )}
        </div>

        <div className="mt-4">
          {items === null ? (
            <SkeletonTable rows={5} cols={6} />
          ) : loadError ? (
            <div className="rounded-2xl bg-white px-4 py-10 text-center ring-1 ring-[var(--color-border-soft)]">
              <p className="text-[13px] font-medium text-[#FF2056]">{loadError}</p>
              <button
                type="button"
                onClick={() => {
                  setItems(null);
                  void load();
                }}
                className="mt-3 text-[13px] font-semibold text-[var(--color-primary-strong)] hover:underline"
              >
                נסו שוב
              </button>
            </div>
          ) : visible.length === 0 ? (
            <EmptyState filtered={filter !== "all" && (items?.length ?? 0) > 0} />
          ) : (
            <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-[var(--color-border-soft)]">
              <table className="w-full min-w-[760px] border-collapse text-right text-[13px]">
                <thead className="bg-[var(--color-bg-soft)]/40 text-[var(--color-fg-muted)]">
                  <tr>
                    <th className="w-10 px-4 py-3">
                      <CheckBox
                        checked={allChecked}
                        indeterminate={visibleSelected.length > 0 && !allChecked}
                        onChange={toggleAll}
                        ariaLabel="בחירת הכול"
                      />
                    </th>
                    <th className="px-4 py-3 font-semibold">שם</th>
                    <th className="px-4 py-3 font-semibold">סוג</th>
                    <th className="px-4 py-3 font-semibold">תאריך מחיקה</th>
                    <th className="px-4 py-3 font-semibold">נמחק על ידי</th>
                    <th className="px-4 py-3 font-semibold">ימים שנותרו</th>
                    <th className="px-4 py-3 font-semibold">
                      <span className="sr-only">פעולות</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((it) => {
                    const busy = busyIds.has(it.id);
                    const days = daysRemaining(it.purgeAfter, now);
                    return (
                      <tr
                        key={it.id}
                        className="border-t border-[var(--color-border-soft)]"
                      >
                        <td className="px-4 py-3">
                          <CheckBox
                            checked={selected.has(it.id)}
                            onChange={(on) => toggleOne(it.id, on)}
                            ariaLabel={`בחירת ${it.title}`}
                          />
                        </td>
                        <td className="max-w-[260px] px-4 py-3" title={it.title}>
                          <div className="truncate font-semibold text-[var(--color-fg)]">
                            {it.title || "—"}
                          </div>
                          {it.details && (
                            <div className="truncate text-[12px] text-[var(--color-fg-muted)]">
                              {it.details}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center rounded-full bg-[var(--color-bg-soft)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--color-fg-muted)]">
                            {RECYCLE_BIN_TYPE_LABEL[it.entityType]}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-[var(--color-fg-muted)]">
                          {fmtDocDateTime(it.deletedAt)}
                        </td>
                        <td className="px-4 py-3 text-[var(--color-fg-muted)]">
                          {it.deletedByName || "—"}
                        </td>
                        <td className="px-4 py-3">
                          <DaysBadge days={days} />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => void restore([it.id])}
                              disabled={busy}
                              aria-busy={busy || undefined}
                              className="relative inline-flex h-8 items-center rounded-lg bg-white px-3 text-[12.5px] font-semibold text-[var(--color-primary-strong)] ring-1 ring-[var(--color-border-soft)] transition-colors hover:bg-[var(--color-primary-bg)] disabled:opacity-50"
                            >
                              <span className={busy ? "invisible" : ""}>שחזור</span>
                              <ButtonSpinner loading={busy} size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmPurge([it.id])}
                              disabled={busy}
                              className="inline-flex h-8 items-center rounded-lg px-3 text-[12.5px] font-semibold text-[#B3261E] transition-colors hover:bg-[#FFE9E7] disabled:opacity-50"
                            >
                              מחיקה לצמיתות
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmPurge !== null}
        title="מחיקה לצמיתות"
        body={
          (confirmPurge?.length ?? 0) > 1
            ? `${confirmPurge?.length} הפריטים שנבחרו יימחקו לצמיתות, יחד עם הקבצים שלהם. לא ניתן יהיה לשחזר אותם.`
            : "הפריט יימחק לצמיתות, יחד עם הקבצים שלו. לא ניתן יהיה לשחזר אותו."
        }
        confirmLabel="מחיקה לצמיתות"
        tone="danger"
        busy={purging}
        onConfirm={() => void purge()}
        onCancel={() => setConfirmPurge(null)}
      />

      <Toaster>
        {toast && <Toast {...toast} onDismiss={dismissToast} />}
      </Toaster>
    </div>
  );
}

function FilterPill({
  active,
  onClick,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count: number;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={[
        "inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-[13px] font-semibold transition-colors",
        active
          ? "bg-[var(--color-primary)] text-white shadow-[0_4px_16px_rgba(92,77,255,0.22)]"
          : "bg-white text-[var(--color-fg-muted)] ring-1 ring-[var(--color-border-soft)] hover:text-[var(--color-fg)]",
      ].join(" ")}
    >
      <span>{label}</span>
      <span
        className={[
          "rounded-full px-1.5 text-[11.5px]",
          active ? "bg-white/20" : "bg-[var(--color-bg-soft)]",
        ].join(" ")}
      >
        {count}
      </span>
    </button>
  );
}

function DaysBadge({ days }: { days: number }) {
  const urgent = days <= 3;
  return (
    <span
      className={[
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-semibold",
        urgent ? "bg-[#FFE0E2] text-[#FF2056]" : "bg-[var(--color-bg-soft)] text-[var(--color-fg)]",
      ].join(" ")}
    >
      {days === 0 ? "יימחק הלילה" : days === 1 ? "יום אחד" : `${days} ימים`}
    </span>
  );
}

function EmptyState({ filtered }: { filtered: boolean }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl bg-white px-4 py-14 text-center ring-1 ring-[var(--color-border-soft)]">
      <span className="grid h-12 w-12 place-items-center rounded-full bg-[var(--color-bg-soft)] text-[var(--color-fg-subtle)]">
        <TrashGlyph />
      </span>
      <p className="mt-3 text-[14px] font-semibold text-[var(--color-fg)]">
        {filtered ? "אין פריטים מסוג זה בסל המחזור" : "סל המחזור ריק"}
      </p>
      <p className="mt-1 text-[12.5px] text-[var(--color-fg-muted)]">
        פריטים שתמחקו יופיעו כאן למשך {RECYCLE_BIN_RETENTION_DAYS} יום.
      </p>
    </div>
  );
}

export function TrashGlyph({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
    </svg>
  );
}
