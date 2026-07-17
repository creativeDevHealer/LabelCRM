"use client";

import * as React from "react";
import { XIcon } from "@/components/icons";
import { Spinner } from "@/components/ui/Spinner";
import { Dropdown } from "@/components/ui/Dropdown";
import { CONTACT_TYPES } from "@/lib/db/contact-types";
import {
  createContactGroupAction,
  deleteContactGroupAction,
  listContactGroupsAction,
  updateContactGroupAction,
} from "@/app/dashboard/contacts/group-actions";
import type {
  ContactGroup,
  ContactGroupFilter,
  ContactGroupKind,
} from "@/lib/db/contact-groups-types";

/**
 * Contact groups / segments manager.
 *
 * Two kinds of group, both usable as broadcast recipient lists:
 *   static  — hand-curated membership (add contacts from the grid's bulk bar).
 *   dynamic — a saved rule over contact type/status, recomputed on read.
 *
 * Every change persists immediately via the group server actions; the parent
 * gets the fresh list (with recomputed member counts) through `onChanged`.
 */

const KIND_OPTIONS = [
  { value: "static", label: "רשימה ידנית" },
  { value: "dynamic", label: "לפי כללים (סוג/סטטוס)" },
];

type Props = {
  initialGroups: ContactGroup[];
  /** Team status names — the dynamic-rule status options. */
  statusOptions: string[];
  onClose: () => void;
  onChanged: (groups: ContactGroup[]) => void;
};

export function ContactGroupsDialog({
  initialGroups,
  statusOptions,
  onClose,
  onChanged,
}: Props) {
  const [groups, setGroups] = React.useState<ContactGroup[]>(initialGroups);
  const [error, setError] = React.useState<string | null>(null);
  const [busyIds, setBusyIds] = React.useState<Set<string>>(new Set());
  const [confirmId, setConfirmId] = React.useState<string | null>(null);

  // New-group form.
  const [newName, setNewName] = React.useState("");
  const [newKind, setNewKind] = React.useState<ContactGroupKind>("static");
  const [adding, setAdding] = React.useState(false);

  const setBusy = (id: string, on: boolean) =>
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const refresh = React.useCallback(async () => {
    const fresh = await listContactGroupsAction();
    setGroups(fresh);
    onChanged(fresh);
  }, [onChanged]);

  const add = async () => {
    if (adding) return;
    const name = newName.trim();
    if (!name) {
      setError("יש להזין שם קבוצה");
      return;
    }
    if (groups.some((g) => g.name === name)) {
      setError("קבוצה בשם הזה כבר קיימת");
      return;
    }
    setError(null);
    setAdding(true);
    try {
      const res = await createContactGroupAction({ name, kind: newKind });
      if (res.error) {
        setError(res.error);
        return;
      }
      setNewName("");
      setNewKind("static");
      await refresh();
    } finally {
      setAdding(false);
    }
  };

  const rename = async (id: string, name: string) => {
    const trimmed = name.trim();
    const group = groups.find((g) => g.id === id);
    if (!group || trimmed === group.name) return;
    if (!trimmed) {
      setError("שם הקבוצה לא יכול להיות ריק");
      return;
    }
    setBusy(id, true);
    setError(null);
    try {
      const res = await updateContactGroupAction(id, { name: trimmed });
      if (res.error) setError(res.error);
      await refresh();
    } finally {
      setBusy(id, false);
    }
  };

  const setFilter = async (id: string, filter: ContactGroupFilter) => {
    // Optimistic — the pills toggle instantly, the count refreshes after.
    setGroups((prev) => prev.map((g) => (g.id === id ? { ...g, filter } : g)));
    setBusy(id, true);
    try {
      const res = await updateContactGroupAction(id, { filter });
      if (res.error) setError(res.error);
      await refresh();
    } finally {
      setBusy(id, false);
    }
  };

  const remove = async (id: string) => {
    setBusy(id, true);
    try {
      const res = await deleteContactGroupAction(id);
      if (res.error) {
        setError(res.error);
        return;
      }
      setConfirmId(null);
      await refresh();
    } finally {
      setBusy(id, false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="ניהול קבוצות"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex w-full max-w-[640px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
        style={{ maxHeight: "calc(100vh - 80px)" }}
      >
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-4 py-4 sm:px-6">
          <div>
            <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
              ניהול קבוצות
            </h2>
            <p className="mt-0.5 text-[13px] text-[var(--color-fg-muted)]">
              קבוצות לשליחת תפוצות — רשימה ידנית או לפי כללים
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            <XIcon size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
          <div className="space-y-2.5">
            {groups.map((g) => (
              <GroupRow
                key={g.id}
                group={g}
                statusOptions={statusOptions}
                busy={busyIds.has(g.id)}
                confirming={confirmId === g.id}
                onRename={(name) => void rename(g.id, name)}
                onSetFilter={(f) => void setFilter(g.id, f)}
                onAskRemove={() => setConfirmId(g.id)}
                onCancelRemove={() => setConfirmId(null)}
                onConfirmRemove={() => void remove(g.id)}
              />
            ))}
            {groups.length === 0 && (
              <p className="rounded-xl border border-dashed border-[var(--color-border)] py-6 text-center text-[13px] text-[var(--color-fg-subtle)]">
                אין קבוצות עדיין — צור קבוצה ראשונה למטה
              </p>
            )}
          </div>

          {/* Add-group row */}
          <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-[var(--color-border)] bg-[var(--color-bg-soft)]/40 px-2 py-2">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void add();
              }}
              placeholder="שם קבוצה חדשה"
              disabled={adding}
              className="h-9 min-w-[140px] flex-1 rounded-lg border border-[var(--color-border-soft)] bg-white px-3 text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)] disabled:opacity-60"
            />
            <div className="w-[190px] shrink-0">
              <Dropdown
                size="sm"
                ariaLabel="סוג קבוצה"
                value={newKind}
                options={KIND_OPTIONS}
                onChange={(v) => setNewKind(v as ContactGroupKind)}
                disabled={adding}
              />
            </div>
            <button
              type="button"
              onClick={() => void add()}
              disabled={adding || !newName.trim()}
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-[var(--color-primary)] px-4 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {adding && <Spinner size={14} />}
              <span>הוסף</span>
            </button>
          </div>

          {error && (
            <p className="mt-3 text-[13px] font-medium text-[#B3261E]">{error}</p>
          )}
        </div>
      </div>
    </div>
  );
}

function GroupRow({
  group,
  statusOptions,
  busy,
  confirming,
  onRename,
  onSetFilter,
  onAskRemove,
  onCancelRemove,
  onConfirmRemove,
}: {
  group: ContactGroup;
  statusOptions: string[];
  busy: boolean;
  confirming: boolean;
  onRename: (name: string) => void;
  onSetFilter: (filter: ContactGroupFilter) => void;
  onAskRemove: () => void;
  onCancelRemove: () => void;
  onConfirmRemove: () => void;
}) {
  const [name, setName] = React.useState(group.name);
  const [expanded, setExpanded] = React.useState(false);
  React.useEffect(() => setName(group.name), [group.name]);

  const types = group.filter.types ?? [];
  const statuses = group.filter.statuses ?? [];

  const toggle = (dim: "types" | "statuses", value: string) => {
    const cur = dim === "types" ? types : statuses;
    const next = cur.includes(value)
      ? cur.filter((v) => v !== value)
      : [...cur, value];
    onSetFilter({ ...group.filter, [dim]: next });
  };

  return (
    <div className="rounded-xl border border-[var(--color-border-soft)] bg-white">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
        <span
          className={[
            "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold",
            group.kind === "dynamic"
              ? "bg-[#E8EEFF] text-[#2547D0]"
              : "bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)]",
          ].join(" ")}
        >
          {group.kind === "dynamic" ? "כללים" : "ידנית"}
        </span>

        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => onRename(name)}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
          disabled={busy}
          className="h-8 min-w-[120px] flex-1 rounded-lg border border-transparent bg-transparent px-2 text-[14px] font-medium text-[var(--color-fg)] outline-none hover:border-[var(--color-border-soft)] focus:border-[var(--color-primary)] focus:bg-white disabled:opacity-60"
        />

        <span className="shrink-0 text-[12px] text-[var(--color-fg-muted)]">
          {group.memberCount} אנשי קשר
        </span>

        {group.kind === "dynamic" && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="shrink-0 rounded-lg px-2 py-1 text-[12px] font-medium text-[var(--color-primary)] hover:underline"
          >
            {expanded ? "סגור כללים" : "ערוך כללים"}
          </button>
        )}

        {busy && <Spinner size={14} />}

        {confirming ? (
          <span className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={onConfirmRemove}
              disabled={busy}
              className="rounded-lg bg-[#FF2056] px-2.5 py-1 text-[12px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
            >
              מחק
            </button>
            <button
              type="button"
              onClick={onCancelRemove}
              className="rounded-lg px-2.5 py-1 text-[12px] font-medium text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]"
            >
              ביטול
            </button>
          </span>
        ) : (
          <button
            type="button"
            onClick={onAskRemove}
            aria-label="מחק קבוצה"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[var(--color-fg-muted)] transition-colors hover:bg-[#FFE0E2] hover:text-[#B3261E]"
          >
            <XIcon size={15} />
          </button>
        )}
      </div>

      {group.kind === "dynamic" && expanded && (
        <div className="space-y-3 border-t border-[var(--color-border-soft)] px-3 py-3">
          <FilterPills
            label="סוג איש קשר"
            options={CONTACT_TYPES.map((t) => ({ value: t.value, label: t.label }))}
            selected={types}
            onToggle={(v) => toggle("types", v)}
          />
          <FilterPills
            label="סטטוס"
            options={statusOptions.map((s) => ({ value: s, label: s }))}
            selected={statuses}
            onToggle={(v) => toggle("statuses", v)}
          />
          <p className="text-[11px] text-[var(--color-fg-subtle)]">
            ללא בחירה = כל הערכים. הקבוצה מתעדכנת אוטומטית לפי הכללים.
          </p>
        </div>
      )}
    </div>
  );
}

function FilterPills({
  label,
  options,
  selected,
  onToggle,
}: {
  label: string;
  options: { value: string; label: string }[];
  selected: string[];
  onToggle: (value: string) => void;
}) {
  return (
    <div>
      <p className="mb-1.5 text-[12px] font-semibold text-[var(--color-fg-muted)]">
        {label}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {options.length === 0 && (
          <span className="text-[12px] text-[var(--color-fg-subtle)]">
            אין ערכים
          </span>
        )}
        {options.map((o) => {
          const on = selected.includes(o.value);
          return (
            <button
              key={o.value}
              type="button"
              onClick={() => onToggle(o.value)}
              className={[
                "rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors",
                on
                  ? "border-[var(--color-primary)] bg-[var(--color-primary)] text-white"
                  : "border-[var(--color-border)] bg-white text-[var(--color-fg)] hover:bg-[var(--color-bg-soft)]",
              ].join(" ")}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
