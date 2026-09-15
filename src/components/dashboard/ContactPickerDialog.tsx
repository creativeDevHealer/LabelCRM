"use client";

import * as React from "react";
import { XIcon } from "@/components/icons";
import { ButtonSpinner, Spinner } from "@/components/ui/Spinner";
import { Dropdown } from "@/components/ui/Dropdown";
import { CheckBox } from "@/components/ui/Checkbox";
import { CONTACT_TYPES, contactTypeLabel } from "@/lib/db/contact-types";
import { listGroupPickerContactsAction } from "@/app/dashboard/contacts/group-actions";
import {
  filterPickerContacts,
  type PickerContact,
} from "@/lib/db/contact-groups-types";

/**
 * Spec 8 §9.3 — "בחר אנשי קשר להוספה": pick contacts for a manual group.
 *
 * Search, filter by type/status, tick rows (or select every row the filters
 * show), then confirm. The host decides what confirming does — the group
 * manager calls the same `addContactsToGroupAction` as the contacts-table bulk
 * bar, so both entry points produce identical membership.
 *
 * Large lists: rows are light (`PickerContact`), filtering runs on a deferred
 * query so typing stays responsive, and only the first RENDER_STEP matches are
 * mounted — more are appended as the list is scrolled.
 *
 * Full-screen sheet on phones, centred card from `sm` up.
 */

const RENDER_STEP = 120;

type Props = {
  title: string;
  subtitle?: string;
  /** Host-provided contact list. When omitted the dialog loads its own. */
  contacts?: PickerContact[];
  /** Team status names for the status filter (may be empty). */
  statusOptions: string[];
  /** Ids already in the target — rendered ticked and locked. */
  lockedIds?: ReadonlySet<string>;
  lockedLabel?: string;
  confirmLabel?: string;
  /** Resolve `false` to keep the dialog open (e.g. the save failed). */
  onConfirm: (ids: string[]) => Promise<boolean | void> | boolean | void;
  onClose: () => void;
};

export function ContactPickerDialog({
  title,
  subtitle,
  contacts: provided,
  statusOptions,
  lockedIds,
  lockedLabel = "כבר בקבוצה",
  confirmLabel = "הוספה",
  onConfirm,
  onClose,
}: Props) {
  const [loaded, setLoaded] = React.useState<PickerContact[] | null>(null);
  const all = provided ?? loaded;

  const [query, setQuery] = React.useState("");
  const deferredQuery = React.useDeferredValue(query);
  const [typeFilter, setTypeFilter] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (provided) return;
    let cancelled = false;
    void listGroupPickerContactsAction().then((list) => {
      if (!cancelled) setLoaded(list);
    });
    return () => {
      cancelled = true;
    };
  }, [provided]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const filtered = React.useMemo(
    () =>
      filterPickerContacts(all ?? [], {
        query: deferredQuery,
        type: typeFilter,
        status: statusFilter,
      }),
    [all, deferredQuery, typeFilter, statusFilter],
  );

  const isLocked = React.useCallback(
    (id: string) => !!lockedIds?.has(id),
    [lockedIds],
  );
  const selectable = React.useMemo(
    () => filtered.filter((c) => !isLocked(c.id)),
    [filtered, isLocked],
  );
  const allSelected =
    selectable.length > 0 && selectable.every((c) => selected.has(c.id));
  const someSelected = selectable.some((c) => selected.has(c.id));

  // Incremental rendering — the limit resets whenever the filters change,
  // without an effect: it is keyed on the filter signature.
  const sig = `${deferredQuery}\u0000${typeFilter}\u0000${statusFilter}`;
  const [render, setRender] = React.useState({ sig, limit: RENDER_STEP });
  const limit = render.sig === sig ? render.limit : RENDER_STEP;
  const visible = filtered.slice(0, limit);
  const onListScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (
      limit < filtered.length &&
      el.scrollTop + el.clientHeight >= el.scrollHeight - 240
    ) {
      setRender({ sig, limit: limit + RENDER_STEP });
    }
  };

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAll = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const c of selectable) {
        if (allSelected) next.delete(c.id);
        else next.add(c.id);
      }
      return next;
    });

  const confirm = async () => {
    if (busy || selected.size === 0) return;
    setBusy(true);
    try {
      const ok = await onConfirm([...selected]);
      if (ok === false) return;
    } finally {
      setBusy(false);
    }
  };

  const filtersActive = Boolean(query || typeFilter || statusFilter);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[90] flex items-stretch justify-center bg-black/40 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex h-[100dvh] w-full flex-col overflow-hidden bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)] sm:h-[min(680px,calc(100dvh-80px))] sm:max-w-[600px] sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--color-border-soft)] px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 className="truncate text-[17px] font-bold text-[var(--color-fg)]">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-[13px] text-[var(--color-fg-muted)]">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="סגור"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            <XIcon size={18} />
          </button>
        </div>

        {/* Search + filters */}
        <div className="space-y-3 border-b border-[var(--color-border-soft)] px-4 py-3 sm:px-6">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="חיפוש לפי שם, טלפון או אימייל…"
            aria-label="חיפוש אנשי קשר"
            className="h-10 w-full rounded-xl border border-[var(--color-border)] bg-white px-3 text-[13px] text-[var(--color-fg)] outline-none transition-colors placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
          />
          <div className="grid grid-cols-2 gap-2">
            <label className="block min-w-0">
              <span className="mb-1 block text-[12px] font-semibold text-[var(--color-fg-muted)]">
                סוג איש קשר
              </span>
              <Dropdown
                size="sm"
                ariaLabel="סוג איש קשר"
                value={typeFilter}
                onChange={setTypeFilter}
                options={[
                  { value: "", label: "כל הסוגים" },
                  ...CONTACT_TYPES.map((t) => ({ value: t.value, label: t.label })),
                ]}
              />
            </label>
            <label className="block min-w-0">
              <span className="mb-1 block text-[12px] font-semibold text-[var(--color-fg-muted)]">
                סטטוס
              </span>
              <Dropdown
                size="sm"
                ariaLabel="סטטוס"
                value={statusFilter}
                onChange={setStatusFilter}
                options={[
                  { value: "", label: "כל הסטטוסים" },
                  ...statusOptions.map((s) => ({ value: s, label: s })),
                ]}
              />
            </label>
          </div>
        </div>

        {/* Select-all strip */}
        <button
          type="button"
          onClick={toggleAll}
          disabled={selectable.length === 0}
          className="flex w-full items-center gap-3 border-b border-[var(--color-border-soft)] bg-[var(--color-bg-soft)] px-4 py-2.5 text-start transition-colors hover:bg-[#eef0f6] disabled:cursor-not-allowed disabled:opacity-60 sm:px-6"
        >
          <CheckBox
            checked={allSelected}
            indeterminate={someSelected && !allSelected}
            disabled={selectable.length === 0}
            onChange={toggleAll}
            ariaLabel="בחירת כל אנשי הקשר המוצגים"
          />
          <span className="text-[13px] font-semibold text-[var(--color-fg)]">
            בחירת כולם
          </span>
          <span className="text-[12px] text-[var(--color-fg-muted)]">
            ({selectable.length})
          </span>
        </button>

        {/* List */}
        <div
          onScroll={onListScroll}
          className="scrollbar-modern min-h-0 flex-1 overflow-y-auto"
        >
          {all === null ? (
            <div className="grid place-items-center py-16">
              <Spinner size={22} />
            </div>
          ) : filtered.length === 0 ? (
            <div className="px-4 py-12 text-center">
              <p className="text-[13px] font-medium text-[var(--color-fg)]">
                {all.length === 0 ? "אין אנשי קשר עדיין" : "לא נמצאו אנשי קשר"}
              </p>
              {filtersActive && all.length > 0 && (
                <p className="mt-1 text-[12px] text-[var(--color-fg-muted)]">
                  נסו לשנות את החיפוש או הסינון
                </p>
              )}
            </div>
          ) : (
            <>
              {visible.map((c) => {
                const locked = isLocked(c.id);
                const checked = locked || selected.has(c.id);
                const handle = c.phone || c.email;
                return (
                  <label
                    key={c.id}
                    className={[
                      "flex items-center gap-3 border-b border-[var(--color-border-soft)] px-4 py-2.5 transition-colors sm:px-6",
                      locked
                        ? "cursor-default bg-[var(--color-bg-soft)]/60"
                        : checked
                          ? "cursor-pointer bg-[var(--color-primary-bg)]"
                          : "cursor-pointer hover:bg-[var(--color-bg-soft)]",
                    ].join(" ")}
                  >
                    <CheckBox
                      checked={checked}
                      disabled={locked}
                      onChange={() => toggle(c.id)}
                      ariaLabel={`בחירת ${c.name}`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] text-[var(--color-fg)]">
                        {c.name || "ללא שם"}
                      </span>
                      <span className="block truncate text-[11.5px] text-[var(--color-fg-muted)]">
                        {[contactTypeLabel(c.type), c.status]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    {locked ? (
                      <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-[var(--color-fg-subtle)] ring-1 ring-[var(--color-border-soft)]">
                        {lockedLabel}
                      </span>
                    ) : (
                      handle && (
                        <span
                          dir="ltr"
                          translate="no"
                          className="hidden max-w-[40%] shrink-0 truncate text-[12px] text-[var(--color-fg-muted)] sm:inline"
                        >
                          {handle}
                        </span>
                      )
                    )}
                  </label>
                );
              })}
              {limit < filtered.length && (
                <button
                  type="button"
                  onClick={() => setRender({ sig, limit: limit + RENDER_STEP })}
                  className="w-full py-3 text-[12.5px] font-medium text-[var(--color-primary-accessible)] hover:bg-[var(--color-bg-soft)]"
                >
                  הצגת עוד ({filtered.length - limit})
                </button>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)] px-4 py-3 sm:px-6">
          <p className="text-[13px] text-[var(--color-fg)]" aria-live="polite">
            נבחרו{" "}
            <span className="font-semibold text-[var(--color-primary-accessible)]">
              {selected.size}
            </span>{" "}
            אנשי קשר
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="h-10 rounded-xl border border-[var(--color-border)] bg-white px-4 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              ביטול
            </button>
            <button
              type="button"
              onClick={() => void confirm()}
              disabled={busy || selected.size === 0}
              className="relative inline-flex h-10 items-center rounded-xl bg-[var(--color-primary)] px-5 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className={busy ? "invisible" : ""}>{confirmLabel}</span>
              <ButtonSpinner loading={busy} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
