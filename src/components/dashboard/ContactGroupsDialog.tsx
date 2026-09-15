"use client";

import * as React from "react";
import { XIcon } from "@/components/icons";
import { Spinner } from "@/components/ui/Spinner";
import { CONTACT_TYPES, contactTypeLabel } from "@/lib/db/contact-types";
import {
  addContactsToGroupAction,
  createContactGroupAction,
  deleteContactGroupAction,
  listContactGroupsAction,
  removeContactsFromGroupAction,
  resolveGroupContactsAction,
  updateContactGroupAction,
} from "@/app/dashboard/contacts/group-actions";
import {
  GROUP_RULE_REQUIRED_MSG,
  contactMatchesFilter,
  isGroupFilterEmpty,
  normalizeGroupFilter,
  staleFilterStatuses,
  type ContactGroup,
  type ContactGroupFilter,
  type ContactGroupKind,
  type PickerContact,
} from "@/lib/db/contact-groups-types";
import { ContactPickerDialog } from "@/components/dashboard/ContactPickerDialog";

/**
 * Contact groups / segments manager.
 *
 * Two kinds of group, both usable as broadcast recipient lists (Spec 8 §9.1):
 *   static  — "רשימה ידנית": hand-curated membership. Members are added with
 *             the contact picker (or the contacts-table bulk bar — same action)
 *             and removed from the member list.
 *   dynamic — "לפי כללים": a saved rule over contact type/status, recomputed
 *             on read. At least one rule is required (§9.2).
 *
 * Every change persists immediately via the group server actions; the parent
 * gets the fresh list (with recomputed member counts) through `onChanged`.
 * Full-screen sheet on phones.
 */

const KIND_CHOICES: {
  value: ContactGroupKind;
  label: string;
  description: string;
}[] = [
  {
    value: "static",
    label: "רשימה ידנית",
    description: "אתם בוחרים מי בקבוצה. אנשי הקשר נשארים בה עד שתסירו אותם.",
  },
  {
    value: "dynamic",
    label: "לפי כללים",
    description:
      "הקבוצה מתעדכנת לבד — כל איש קשר שמתאים לסוג ולסטטוס שבחרתם נכלל בה.",
  },
];

type Props = {
  initialGroups: ContactGroup[];
  /** Team status names — the dynamic-rule status options. */
  statusOptions: string[];
  onClose: () => void;
  onChanged: (groups: ContactGroup[]) => void;
  /** Light contact list the host already holds (the contacts page, the
   *  broadcast step). Feeds the member picker without a refetch and enables
   *  the rules' live "מתאימים כעת" count. Without it the picker loads its own
   *  list and the count is hidden. */
  contacts?: PickerContact[];
};

export function ContactGroupsDialog({
  initialGroups,
  statusOptions,
  onClose,
  onChanged,
  contacts,
}: Props) {
  const [groups, setGroups] = React.useState<ContactGroup[]>(initialGroups);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [busyIds, setBusyIds] = React.useState<Set<string>>(new Set());
  const [confirmId, setConfirmId] = React.useState<string | null>(null);

  // New-group form.
  const [newName, setNewName] = React.useState("");
  const [newKind, setNewKind] = React.useState<ContactGroupKind>("static");
  const [newFilter, setNewFilter] = React.useState<ContactGroupFilter>({});
  const [adding, setAdding] = React.useState(false);

  // Member picker for a static group (§9.3) + the members it already has.
  const [pickerFor, setPickerFor] = React.useState<ContactGroup | null>(null);
  const [pickerLocked, setPickerLocked] = React.useState<Set<string>>(new Set());
  // Bumped after members are added so an open member list reloads.
  const [membersVersion, setMembersVersion] = React.useState(0);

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

  // The host's list can be stale — a status rename rewrites rules server-side
  // (§9.2) — so re-read once on open.
  React.useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per open
  }, []);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The picker handles its own Escape.
      if (e.key === "Escape" && !pickerFor) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, pickerFor]);

  const openPicker = (group: ContactGroup) => {
    setPickerLocked(new Set());
    setPickerFor(group);
    // Existing members render ticked + locked once they arrive.
    void resolveGroupContactsAction(group.id).then((members) =>
      setPickerLocked(new Set(members.map((m) => m.id))),
    );
  };

  const addFromPicker = async (ids: string[]): Promise<boolean> => {
    const group = pickerFor;
    if (!group) return false;
    const res = await addContactsToGroupAction(group.id, ids);
    if (res.error) {
      setError(res.error);
      return false;
    }
    setError(null);
    setNotice(`נוספו ${res.added ?? ids.length} אנשי קשר לקבוצה "${group.name}"`);
    setPickerFor(null);
    setMembersVersion((v) => v + 1);
    await refresh();
    return true;
  };

  const newRuleMissing = newKind === "dynamic" && isGroupFilterEmpty(newFilter);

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
    if (newRuleMissing) {
      setError(GROUP_RULE_REQUIRED_MSG);
      return;
    }
    setError(null);
    setNotice(null);
    setAdding(true);
    try {
      const res = await createContactGroupAction({
        name,
        kind: newKind,
        filter: newKind === "dynamic" ? newFilter : undefined,
      });
      if (res.error || !res.data) {
        setError(res.error ?? "יצירת קבוצה נכשלה");
        return;
      }
      setNewName("");
      setNewKind("static");
      setNewFilter({});
      await refresh();
      // §9.3 — a new manual list is empty; lead straight into filling it.
      if (res.data.kind === "static") openPicker(res.data);
      else setNotice(`הקבוצה "${res.data.name}" נוצרה`);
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
    if (isGroupFilterEmpty(normalizeGroupFilter(filter))) {
      setError(GROUP_RULE_REQUIRED_MSG);
      return;
    }
    setError(null);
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

  const matchCount = (filter: ContactGroupFilter) =>
    contacts
      ? contacts.filter((c) => contactMatchesFilter(c, filter)).length
      : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="ניהול קבוצות"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-stretch justify-center bg-black/40 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex h-[100dvh] w-full flex-col overflow-hidden bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)] sm:h-auto sm:max-h-[calc(100dvh-80px)] sm:max-w-[680px] sm:rounded-2xl"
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

        <div className="scrollbar-modern min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
          {/* New group — the type choice and (for rule groups) the rule
              itself are visible BEFORE anything is created (§9.1 / §9.2). */}
          <section className="rounded-xl border border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]/40 p-3 sm:p-4">
            <h3 className="mb-2.5 text-[14px] font-bold text-[var(--color-fg)]">
              קבוצה חדשה
            </h3>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void add();
              }}
              placeholder="שם הקבוצה"
              aria-label="שם הקבוצה"
              maxLength={60}
              disabled={adding}
              className="h-10 w-full rounded-lg border border-[var(--color-border-soft)] bg-white px-3 text-[13.5px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)] disabled:opacity-60"
            />

            <div
              role="radiogroup"
              aria-label="סוג הקבוצה"
              className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2"
            >
              {KIND_CHOICES.map((k) => {
                const on = newKind === k.value;
                return (
                  <button
                    key={k.value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => {
                      setNewKind(k.value);
                      setError(null);
                    }}
                    disabled={adding}
                    className={[
                      "flex items-start gap-2.5 rounded-xl border bg-white px-3 py-2.5 text-right transition-colors",
                      on
                        ? "border-[var(--color-primary)] ring-1 ring-[var(--color-primary)]"
                        : "border-[var(--color-border)] hover:bg-[var(--color-bg-soft)]",
                    ].join(" ")}
                  >
                    <span
                      aria-hidden
                      className={[
                        "mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border-2",
                        on
                          ? "border-[var(--color-primary)]"
                          : "border-[var(--color-border)]",
                      ].join(" ")}
                    >
                      {on && (
                        <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-primary)]" />
                      )}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[13.5px] font-semibold text-[var(--color-fg)]">
                        {k.label}
                      </span>
                      <span className="mt-0.5 block text-[12px] leading-snug text-[var(--color-fg-muted)]">
                        {k.description}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            {newKind === "dynamic" && (
              <div className="mt-3 rounded-xl border border-[var(--color-border-soft)] bg-white p-3">
                <RuleEditor
                  filter={newFilter}
                  statusOptions={statusOptions}
                  onChange={setNewFilter}
                  matchCount={matchCount(newFilter)}
                />
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12px] text-[var(--color-fg-muted)]">
                {newKind === "static"
                  ? "אחרי היצירה תבחרו אילו אנשי קשר להוסיף"
                  : newRuleMissing
                    ? "יש לבחור לפחות כלל אחד"
                    : "אנשי הקשר המתאימים ייכללו אוטומטית"}
              </p>
              <button
                type="button"
                onClick={() => void add()}
                disabled={adding || !newName.trim() || newRuleMissing}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-[var(--color-primary)] px-4 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {adding && <Spinner size={14} />}
                <span>יצירת קבוצה</span>
              </button>
            </div>
          </section>

          {(error || notice) && (
            <p
              role={error ? "alert" : "status"}
              className={[
                "mt-3 rounded-lg px-3 py-2 text-[13px] font-medium",
                error
                  ? "bg-[#FFE0E2] text-[#B3261E]"
                  : "bg-[#DCFCE7] text-[#166534]",
              ].join(" ")}
            >
              {error ?? notice}
            </p>
          )}

          <h3 className="mb-2 mt-5 text-[14px] font-bold text-[var(--color-fg)]">
            הקבוצות שלכם
          </h3>
          <div className="space-y-2.5">
            {groups.map((g) => (
              <GroupRow
                key={g.id}
                group={g}
                statusOptions={statusOptions}
                busy={busyIds.has(g.id)}
                confirming={confirmId === g.id}
                membersVersion={membersVersion}
                matchCount={g.kind === "dynamic" ? matchCount(g.filter) : null}
                onRename={(name) => void rename(g.id, name)}
                onSetFilter={(f) => void setFilter(g.id, f)}
                onPickContacts={() => openPicker(g)}
                onMembersChanged={() => void refresh()}
                onError={setError}
                onAskRemove={() => setConfirmId(g.id)}
                onCancelRemove={() => setConfirmId(null)}
                onConfirmRemove={() => void remove(g.id)}
              />
            ))}
            {groups.length === 0 && (
              <p className="rounded-xl border border-dashed border-[var(--color-border)] py-6 text-center text-[13px] text-[var(--color-fg-subtle)]">
                אין קבוצות עדיין — צרו קבוצה ראשונה למעלה
              </p>
            )}
          </div>
        </div>
      </div>

      {pickerFor && (
        <ContactPickerDialog
          title="בחר אנשי קשר להוספה"
          subtitle={`לקבוצה "${pickerFor.name}"`}
          contacts={contacts}
          statusOptions={statusOptions}
          lockedIds={pickerLocked}
          confirmLabel="הוספה לקבוצה"
          onConfirm={addFromPicker}
          onClose={() => setPickerFor(null)}
        />
      )}
    </div>
  );
}

function GroupRow({
  group,
  statusOptions,
  busy,
  confirming,
  membersVersion,
  matchCount,
  onRename,
  onSetFilter,
  onPickContacts,
  onMembersChanged,
  onError,
  onAskRemove,
  onCancelRemove,
  onConfirmRemove,
}: {
  group: ContactGroup;
  statusOptions: string[];
  busy: boolean;
  confirming: boolean;
  membersVersion: number;
  matchCount: number | null;
  onRename: (name: string) => void;
  onSetFilter: (filter: ContactGroupFilter) => void;
  onPickContacts: () => void;
  onMembersChanged: () => void;
  onError: (msg: string) => void;
  onAskRemove: () => void;
  onCancelRemove: () => void;
  onConfirmRemove: () => void;
}) {
  const [name, setName] = React.useState(group.name);
  const [expanded, setExpanded] = React.useState(false);
  React.useEffect(() => setName(group.name), [group.name]);

  const isDynamic = group.kind === "dynamic";
  const ruleEmpty = isDynamic && isGroupFilterEmpty(group.filter);
  const types = group.filter.types ?? [];
  const statuses = group.filter.statuses ?? [];

  return (
    <div className="rounded-xl border border-[var(--color-border-soft)] bg-white">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
        <span
          className={[
            "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold",
            isDynamic
              ? "bg-[#E8EEFF] text-[#2547D0]"
              : "bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)]",
          ].join(" ")}
        >
          {isDynamic ? "לפי כללים" : "רשימה ידנית"}
        </span>

        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => onRename(name)}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
          disabled={busy}
          aria-label="שם הקבוצה"
          className="h-8 min-w-[120px] flex-1 rounded-lg border border-transparent bg-transparent px-2 text-[14px] font-medium text-[var(--color-fg)] outline-none hover:border-[var(--color-border-soft)] focus:border-[var(--color-primary)] focus:bg-white disabled:opacity-60"
        />

        <span className="shrink-0 text-[12px] text-[var(--color-fg-muted)]">
          {group.memberCount} אנשי קשר
        </span>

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

      {/* Action strip — what this kind of group can do, always visible. */}
      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--color-border-soft)] px-3 py-2">
        {isDynamic ? (
          <>
            <RuleSummary types={types} statuses={statuses} empty={ruleEmpty} />
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              className="ms-auto shrink-0 rounded-lg px-2 py-1 text-[12px] font-medium text-[var(--color-primary-accessible)] hover:bg-[var(--color-primary-bg)]"
            >
              {expanded ? "סגירת הכללים" : "עריכת כללים"}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={onPickContacts}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--color-primary)] bg-white px-3 text-[12.5px] font-semibold text-[var(--color-primary-accessible)] transition-colors hover:bg-[var(--color-primary-bg)]"
            >
              <span aria-hidden>＋</span>
              בחר אנשי קשר להוספה
            </button>
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              className="ms-auto shrink-0 rounded-lg px-2 py-1 text-[12px] font-medium text-[var(--color-primary-accessible)] hover:bg-[var(--color-primary-bg)]"
            >
              {expanded ? "הסתרת חברי הקבוצה" : "חברי הקבוצה"}
            </button>
          </>
        )}
      </div>

      {isDynamic && expanded && (
        <div className="border-t border-[var(--color-border-soft)] px-3 py-3">
          <RuleEditor
            filter={group.filter}
            statusOptions={statusOptions}
            onChange={onSetFilter}
            matchCount={matchCount}
          />
        </div>
      )}

      {!isDynamic && expanded && (
        <GroupMembers
          groupId={group.id}
          version={membersVersion}
          onChanged={onMembersChanged}
          onError={onError}
        />
      )}
    </div>
  );
}

/** Read-only one-line summary of a rule, shown without expanding. */
function RuleSummary({
  types,
  statuses,
  empty,
}: {
  types: string[];
  statuses: string[];
  empty: boolean;
}) {
  if (empty) {
    return (
      <span className="text-[12px] font-medium text-[#B3261E]">
        אין כללים — הקבוצה ריקה עד שתבחרו כלל
      </span>
    );
  }
  const parts: string[] = [];
  if (types.length) parts.push(`סוג: ${types.map(contactTypeLabel).join(" / ")}`);
  if (statuses.length) parts.push(`סטטוס: ${statuses.join(" / ")}`);
  return (
    <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--color-fg-muted)]">
      {parts.join(" · ")}
    </span>
  );
}

/** Type + status pickers for a rule, shared by the create form and the
 *  per-group editor. Status options are the team's live statuses; anything a
 *  rule still names that no longer exists shows as a removable chip. */
function RuleEditor({
  filter,
  statusOptions,
  onChange,
  matchCount,
}: {
  filter: ContactGroupFilter;
  statusOptions: string[];
  onChange: (filter: ContactGroupFilter) => void;
  matchCount: number | null;
}) {
  const types = filter.types ?? [];
  const statuses = filter.statuses ?? [];
  const stale = staleFilterStatuses(filter, statusOptions);

  const toggle = (dim: "types" | "statuses", value: string) => {
    const cur = dim === "types" ? types : statuses;
    const next = cur.includes(value)
      ? cur.filter((v) => v !== value)
      : [...cur, value];
    onChange({ ...filter, [dim]: next });
  };

  return (
    <div className="space-y-3">
      <FilterPills
        label="סוג איש קשר"
        options={CONTACT_TYPES.map((t) => ({ value: t.value, label: t.label }))}
        selected={types}
        onToggle={(v) => toggle("types", v)}
        emptyText="אין סוגים"
      />
      <FilterPills
        label="סטטוס"
        options={statusOptions.map((s) => ({ value: s, label: s }))}
        selected={statuses}
        onToggle={(v) => toggle("statuses", v)}
        emptyText="לא הוגדרו סטטוסים לצוות"
      />
      {stale.length > 0 && (
        <div>
          <p className="mb-1.5 text-[12px] font-semibold text-[#92600A]">
            סטטוסים שכבר לא קיימים בכלל
          </p>
          <div className="flex flex-wrap gap-1.5">
            {stale.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => toggle("statuses", s)}
                aria-label={`הסרת ${s} מהכלל`}
                className="inline-flex items-center gap-1 rounded-full border border-[#F5D48A] bg-[#FFF7E5] px-2.5 py-1 text-[12px] font-medium text-[#92600A] hover:bg-[#FFEFC7]"
              >
                {s}
                <XIcon size={12} />
              </button>
            ))}
          </div>
        </div>
      )}
      <p className="text-[11.5px] leading-relaxed text-[var(--color-fg-subtle)]">
        איש קשר נכלל כשהוא מתאים לכל הכללים שבחרתם; בתוך כלל מספיק אחד
        מהערכים. יש לבחור לפחות כלל אחד.
        {matchCount !== null && !isGroupFilterEmpty(filter) && (
          <span className="ms-1 font-semibold text-[var(--color-fg-muted)]">
            מתאימים כעת: {matchCount}
          </span>
        )}
      </p>
    </div>
  );
}

function FilterPills({
  label,
  options,
  selected,
  onToggle,
  emptyText,
}: {
  label: string;
  options: { value: string; label: string }[];
  selected: string[];
  onToggle: (value: string) => void;
  emptyText: string;
}) {
  return (
    <div>
      <p className="mb-1.5 text-[12px] font-semibold text-[var(--color-fg-muted)]">
        {label}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {options.length === 0 && (
          <span className="text-[12px] text-[var(--color-fg-subtle)]">
            {emptyText}
          </span>
        )}
        {options.map((o) => {
          const on = selected.includes(o.value);
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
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

const MEMBERS_STEP = 100;

/** A static group's members, each removable (§9.3). Loaded on expand;
 *  searchable and incrementally rendered for big lists. */
function GroupMembers({
  groupId,
  version,
  onChanged,
  onError,
}: {
  groupId: string;
  version: number;
  onChanged: () => void;
  onError: (msg: string) => void;
}) {
  const [members, setMembers] = React.useState<PickerContact[] | null>(null);
  const [query, setQuery] = React.useState("");
  const [limit, setLimit] = React.useState(MEMBERS_STEP);
  const [removing, setRemoving] = React.useState<Set<string>>(new Set());

  React.useEffect(() => {
    let cancelled = false;
    void resolveGroupContactsAction(groupId).then((m) => {
      if (!cancelled) setMembers(m);
    });
    return () => {
      cancelled = true;
    };
  }, [groupId, version]);

  const removeMember = async (id: string) => {
    setRemoving((prev) => new Set(prev).add(id));
    const res = await removeContactsFromGroupAction(groupId, [id]);
    setRemoving((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    if (res.error) {
      onError(res.error);
      return;
    }
    setMembers((prev) => prev?.filter((m) => m.id !== id) ?? prev);
    onChanged();
  };

  if (members === null) {
    return (
      <div className="grid place-items-center border-t border-[var(--color-border-soft)] py-6">
        <Spinner size={18} />
      </div>
    );
  }

  const q = query.trim().toLowerCase();
  const shown = q
    ? members.filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          m.phone.includes(q) ||
          m.email.toLowerCase().includes(q),
      )
    : members;

  return (
    <div className="border-t border-[var(--color-border-soft)] px-3 py-2.5">
      {members.length === 0 ? (
        <p className="py-3 text-center text-[12.5px] text-[var(--color-fg-subtle)]">
          אין עדיין אנשי קשר בקבוצה
        </p>
      ) : (
        <>
          {members.length > 10 && (
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(MEMBERS_STEP);
              }}
              placeholder="חיפוש בחברי הקבוצה…"
              aria-label="חיפוש בחברי הקבוצה"
              className="mb-2 h-9 w-full rounded-lg border border-[var(--color-border-soft)] bg-white px-3 text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
            />
          )}
          <ul className="scrollbar-modern max-h-[260px] overflow-y-auto">
            {shown.slice(0, limit).map((m) => (
              <li
                key={m.id}
                className="flex items-center gap-2 border-b border-[var(--color-border-soft)] py-1.5 last:border-b-0"
              >
                <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--color-fg)]">
                  {m.name || "ללא שם"}
                </span>
                <span
                  dir="ltr"
                  translate="no"
                  className="hidden max-w-[40%] shrink-0 truncate text-[12px] text-[var(--color-fg-muted)] sm:inline"
                >
                  {m.phone || m.email}
                </span>
                <button
                  type="button"
                  onClick={() => void removeMember(m.id)}
                  disabled={removing.has(m.id)}
                  aria-label={`הסרת ${m.name} מהקבוצה`}
                  title="הסרה מהקבוצה"
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[var(--color-fg-muted)] transition-colors hover:bg-[#FFE0E2] hover:text-[#B3261E] disabled:opacity-50"
                >
                  {removing.has(m.id) ? <Spinner size={12} /> : <XIcon size={13} />}
                </button>
              </li>
            ))}
          </ul>
          {shown.length > limit && (
            <button
              type="button"
              onClick={() => setLimit((l) => l + MEMBERS_STEP)}
              className="mt-1 w-full rounded-lg py-2 text-[12.5px] font-medium text-[var(--color-primary-accessible)] hover:bg-[var(--color-bg-soft)]"
            >
              הצגת עוד ({shown.length - limit})
            </button>
          )}
          {q && shown.length === 0 && (
            <p className="py-3 text-center text-[12.5px] text-[var(--color-fg-subtle)]">
              לא נמצאו אנשי קשר
            </p>
          )}
        </>
      )}
    </div>
  );
}
