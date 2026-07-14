"use client";

import * as React from "react";
import { SearchIcon } from "@/components/icons";
import type { Contact } from "@/lib/db/contact-types";
import type { LinkedEntityType, Task } from "@/lib/db/task-types";

export type EntityLinkValue = {
  linkedEntityType: LinkedEntityType;
  linkedContactId: string | null;
  linkedEntity: string;
};

type Props = {
  contacts: Contact[];
  tasks?: Task[];
  excludeTaskId?: string;
  value: EntityLinkValue;
  onChange: (value: EntityLinkValue) => void;
  /** When wrapped in a parent field label (e.g. NTField). */
  hideLabel?: boolean;
  /** Restrict autocomplete results to CONTACTS only. Used by the
   *  new-task dialog so the dropdown matches the "איש קשר" label
   *  semantics (no tasks, no pipelines). */
  contactsOnly?: boolean;
};

type SearchHit =
  | { kind: "contact"; contact: Contact }
  | { kind: "task"; task: Task }
  | { kind: "pipeline"; name: string };

const EMPTY_LINK: EntityLinkValue = {
  linkedEntityType: "",
  linkedContactId: null,
  linkedEntity: "",
};

// Compact two-line subtitle for the search list: company on top (if set),
// phone + email beneath. Phone and email each render on their own line so
// long values don't get truncated together.
function ContactSubtitle({ c }: { c: Contact }) {
  const phone = c.phone?.trim();
  const email = c.email?.trim();
  const company = c.company?.trim();
  if (!company && !phone && !email) return null;
  return (
    <span className="mt-0.5 block text-[12px] text-[#8E9AAF]">
      {company && <span className="block truncate">{company}</span>}
      {phone && (
        <span dir="ltr" className="block truncate text-right">
          {phone}
        </span>
      )}
      {email && (
        <span dir="ltr" className="block truncate text-right">
          {email}
        </span>
      )}
    </span>
  );
}

function avatarInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return parts[0].charAt(0) + parts[1].charAt(0);
  return name.trim().slice(0, 2) || "?";
}

function EntityAvatar({
  label,
  variant,
}: {
  label: string;
  variant: "contact" | "task" | "pipeline";
}) {
  // Contact tile uses the same mint-green chip the document dialog's
  // RecipientChipPicker uses, so the autocomplete card on both forms
  // looks identical. Task / pipeline keep their own brand colours so
  // hit types are still distinguishable in mixed result lists.
  const bg =
    variant === "contact"
      ? "bg-[#9DD9B8] text-white"
      : variant === "task"
        ? "bg-[#F4F3FF] text-[#5C4DFF]"
        : "bg-[#EEF0F4] text-[var(--color-fg-muted)]";
  return (
    <span
      className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-[13px] font-bold ${bg}`}
    >
      {avatarInitials(label)}
    </span>
  );
}

// Match the document dialog's RecipientChipPicker chrome: white fill,
// subtle border, primary-coloured focus-within ring — same surface as
// every other form field in the new-task / new-document dialogs.
const INPUT_WRAP_CLS =
  "flex h-11 w-full items-center gap-2 rounded-xl border border-[var(--color-border)] bg-white px-3 transition-colors focus-within:border-[var(--color-primary)]";

const INPUT_CLS =
  "min-w-0 flex-1 border-0 bg-transparent text-right text-[14px] text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-subtle)]";

const ICON_CLS =
  "shrink-0 text-[var(--color-fg-muted)]";

function hitToEntityValue(
  hit: SearchHit,
  contacts: Contact[],
): EntityLinkValue {
  if (hit.kind === "contact") {
    return {
      linkedEntityType: "contact",
      linkedContactId: hit.contact.id,
      linkedEntity: `${hit.contact.fullName} • ${hit.contact.company}`,
    };
  }
  if (hit.kind === "task") {
    const t = hit.task;
    if (t.linkedContactId) {
      const linked = contacts.find((c) => c.id === t.linkedContactId);
      return {
        linkedEntityType: "contact",
        linkedContactId: t.linkedContactId,
        linkedEntity: linked
          ? `${linked.fullName} • ${linked.company}`
          : t.linkedEntity,
      };
    }
    if (t.linkedEntityType === "pipeline" && t.linkedEntity) {
      return {
        linkedEntityType: "pipeline",
        linkedContactId: null,
        linkedEntity: t.linkedEntity,
      };
    }
    return {
      linkedEntityType: "contact",
      linkedContactId: null,
      linkedEntity: t.title,
    };
  }
  return {
    linkedEntityType: "pipeline",
    linkedContactId: null,
    linkedEntity: hit.name,
  };
}

function buildSearchHits(
  query: string,
  contacts: Contact[],
  tasks: Task[],
  excludeTaskId: string | undefined,
  pipelineNames: string[],
  emptyShowsContacts: boolean,
  contactsOnly = false,
): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    if (!emptyShowsContacts) return [];
    return contacts.slice(0, 8).map((c) => ({ kind: "contact", contact: c }));
  }
  // In contacts-only mode the field is labelled "איש קשר", so the
  // match set is restricted to fields a person identifies themselves
  // by — name, email, phone. Company / role / etc. are excluded so a
  // search for "sdf" doesn't surface a person whose employer just
  // happens to contain those letters. In mixed mode (drawer footer
  // legacy use) we keep the wider company match for back-compat.
  const contactHits: SearchHit[] = contacts
    .filter((c) => {
      const nameMatch = c.fullName.toLowerCase().includes(q);
      const emailMatch = !!c.email && c.email.toLowerCase().includes(q);
      const phoneMatch = c.phone
        .replace(/\s/g, "")
        .includes(q.replace(/\s/g, ""));
      const companyMatch =
        !!c.company && c.company.toLowerCase().includes(q);
      return contactsOnly
        ? nameMatch || emailMatch || phoneMatch
        : nameMatch || companyMatch || phoneMatch;
    })
    .slice(0, 8)
    .map((c) => ({ kind: "contact", contact: c }));
  // Contacts-only mode (used by the new-task dialog where the field's
  // label is just "איש קשר") suppresses task / pipeline matches so the
  // search results match the field label.
  if (contactsOnly) return contactHits;
  const taskHits: SearchHit[] = tasks
    .filter(
      (t) =>
        t.id !== excludeTaskId &&
        (t.title.toLowerCase().includes(q) ||
          t.linkedEntity.toLowerCase().includes(q)),
    )
    .slice(0, 5)
    .map((t) => ({ kind: "task", task: t }));
  const pipelineHits: SearchHit[] = pipelineNames
    .filter((name) => name.toLowerCase().includes(q))
    .slice(0, 6)
    .map((name) => ({ kind: "pipeline", name }));
  return [...contactHits, ...taskHits, ...pipelineHits];
}

function SearchHitRow({
  hit,
  onPick,
}: {
  hit: SearchHit;
  onPick: () => void;
}) {
  if (hit.kind === "contact") {
    const c = hit.contact;
    return (
      <li>
        <button
          type="button"
          role="option"
          onClick={onPick}
          className="flex w-full items-center gap-3 border-b border-[var(--color-border-soft)] px-3 py-2.5 text-right transition-colors last:border-0 hover:bg-[var(--color-bg-soft)]"
        >
          <EntityAvatar label={c.fullName} variant="contact" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-bold text-[var(--color-fg)]">
              {c.fullName}
            </span>
            <ContactSubtitle c={c} />
          </span>
        </button>
      </li>
    );
  }
  if (hit.kind === "task") {
    const t = hit.task;
    return (
      <li>
        <button
          type="button"
          role="option"
          onClick={onPick}
          className="flex w-full items-center gap-3 border-b border-[var(--color-border-soft)] px-3 py-2.5 text-right transition-colors last:border-0 hover:bg-[var(--color-bg-soft)]"
        >
          <EntityAvatar label={t.title} variant="task" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-bold text-[var(--color-fg)]">
              {t.title}
            </span>
            <span className="mt-0.5 block truncate text-[12px] text-[#8E9AAF]">
              משימה{t.linkedEntity ? ` • ${t.linkedEntity}` : ""}
            </span>
          </span>
        </button>
      </li>
    );
  }
  return (
    <li>
      <button
        type="button"
        role="option"
        onClick={onPick}
        className="flex w-full items-center gap-3 border-b border-[var(--color-border-soft)] px-3 py-2.5 text-right transition-colors last:border-0 hover:bg-[var(--color-bg-soft)]"
      >
        <EntityAvatar label={hit.name} variant="pipeline" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-bold text-[var(--color-fg)]">
            {hit.name}
          </span>
          <span className="mt-0.5 block truncate text-[12px] text-[#8E9AAF]">
            פרויקט
          </span>
        </span>
      </button>
    </li>
  );
}

/** Search + results list for drawer popover (Figma). */
export function EntityLinkSearchPanel({
  contacts,
  tasks = [],
  excludeTaskId,
  onPick,
  placeholder = "חיפוש איש קשר / ישות…",
  showContactsWhenEmpty = true,
  query: controlledQuery,
  onQueryChange,
  hideSearchInput = false,
  contactsOnly = false,
}: {
  contacts: Contact[];
  tasks?: Task[];
  excludeTaskId?: string;
  onPick: (value: EntityLinkValue) => void;
  placeholder?: string;
  showContactsWhenEmpty?: boolean;
  query?: string;
  onQueryChange?: (q: string) => void;
  hideSearchInput?: boolean;
  /** Restrict autocomplete results to CONTACTS only (no tasks, no
   *  pipelines, no "create pipeline" CTA). Used by the task drawer's
   *  footer `איש קשר` picker. */
  contactsOnly?: boolean;
}) {
  const [internalQuery, setInternalQuery] = React.useState("");
  const query = controlledQuery ?? internalQuery;
  const setQuery = onQueryChange ?? setInternalQuery;

  const pipelineNames = React.useMemo(
    () =>
      [
        ...new Set(
          tasks
            .filter(
              (t) =>
                t.linkedEntityType === "pipeline" &&
                t.linkedEntity.trim() &&
                t.id !== excludeTaskId,
            )
            .map((t) => t.linkedEntity.trim()),
        ),
      ],
    [tasks, excludeTaskId],
  );

  const hits = React.useMemo(
    () =>
      buildSearchHits(
        query,
        contacts,
        tasks,
        excludeTaskId,
        pipelineNames,
        showContactsWhenEmpty,
        contactsOnly,
      ),
    [
      query,
      contacts,
      tasks,
      excludeTaskId,
      pipelineNames,
      showContactsWhenEmpty,
      contactsOnly,
    ],
  );

  const showCreatePipeline =
    !contactsOnly &&
    query.trim() &&
    !pipelineNames.some(
      (n) => n.toLowerCase() === query.trim().toLowerCase(),
    );

  return (
    <div className={hideSearchInput ? "py-1" : "p-2"}>
      {!hideSearchInput && (
        <div className={INPUT_WRAP_CLS}>
          <span className={ICON_CLS} aria-hidden="true">
            <SearchIcon size={18} />
          </span>
          <input
            type="search"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={placeholder}
            className={INPUT_CLS}
          />
        </div>
      )}
      <ul
        role="listbox"
        className={[
          "scrollbar-modern max-h-52 overflow-y-auto rounded-xl",
          hideSearchInput ? "" : "mt-2",
        ].join(" ")}
      >
        {hits.map((hit) => (
          <SearchHitRow
            key={
              hit.kind === "contact"
                ? `c-${hit.contact.id}`
                : hit.kind === "task"
                  ? `t-${hit.task.id}`
                  : `p-${hit.name}`
            }
            hit={hit}
            onPick={() => {
              onPick(hitToEntityValue(hit, contacts));
              setQuery("");
            }}
          />
        ))}
        {showCreatePipeline && (
          <li>
            <button
              type="button"
              onClick={() =>
                onPick({
                  linkedEntityType: "pipeline",
                  linkedContactId: null,
                  linkedEntity: query.trim(),
                })
              }
              className="w-full px-3 py-2.5 text-right text-[13px] font-medium text-[var(--color-primary-strong)] hover:bg-[var(--color-bg-soft)]"
            >
              צור פרויקט &quot;{query.trim()}&quot;
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}

export function TaskEntityLinkField({
  contacts,
  tasks = [],
  excludeTaskId,
  value,
  onChange,
  hideLabel = false,
  contactsOnly = false,
}: Props) {
  const [query, setQuery] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement>(null);

  const pipelineNames = React.useMemo(
    () =>
      [
        ...new Set(
          tasks
            .filter(
              (t) =>
                t.linkedEntityType === "pipeline" &&
                t.linkedEntity.trim() &&
                t.id !== excludeTaskId,
            )
            .map((t) => t.linkedEntity.trim()),
        ),
      ],
    [tasks, excludeTaskId],
  );

  const selectedContact = value.linkedContactId
    ? contacts.find((c) => c.id === value.linkedContactId)
    : undefined;

  const linkedLabel = React.useMemo(() => {
    if (value.linkedEntityType === "contact" && selectedContact) {
      return selectedContact.fullName;
    }
    if (value.linkedEntity) return value.linkedEntity;
    return "";
  }, [value.linkedEntityType, value.linkedEntity, selectedContact]);

  const displayQuery = query || linkedLabel;

  // `emptyShowsContacts: true` so simply focusing the field already
  // surfaces a short contact list — same affordance the document
  // dialog's RecipientChipPicker uses. Users don't have to type a
  // character first to see what's available.
  const hits = React.useMemo(
    () =>
      buildSearchHits(
        query,
        contacts,
        tasks,
        excludeTaskId,
        pipelineNames,
        true,
        contactsOnly,
      ),
    [query, contacts, tasks, excludeTaskId, pipelineNames, contactsOnly],
  );

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, [open]);

  const pickHit = (hit: SearchHit) => {
    onChange(hitToEntityValue(hit, contacts));
    setQuery("");
    setOpen(false);
  };

  const onInputChange = (text: string) => {
    setQuery(text);
    setOpen(true);
    if (!text.trim()) onChange(EMPTY_LINK);
  };

  // Contacts-only mode (new-task dialog) also suppresses the "create
  // pipeline named <query>" CTA so the dropdown never offers a
  // non-contact action.
  const showCreatePipeline =
    !contactsOnly &&
    query.trim() &&
    !pipelineNames.some(
      (n) => n.toLowerCase() === query.trim().toLowerCase(),
    );

  return (
    <div ref={rootRef} className={hideLabel ? "" : "space-y-2"}>
      {!hideLabel && (
        <p className="text-right text-[13px] font-medium text-[var(--color-fg)]">
          איש קשר
        </p>
      )}

      <div className="relative">
        <div className={INPUT_WRAP_CLS}>
          {/* Icon first in DOM → sits on the right in RTL. */}
          <span className={ICON_CLS} aria-hidden="true">
            <SearchIcon size={18} />
          </span>
          <input
            type="search"
            value={displayQuery}
            onChange={(e) => onInputChange(e.target.value)}
            onFocus={() => setOpen(true)}
            placeholder="חפש איש קשר..."
            className={INPUT_CLS}
            aria-expanded={open && (hits.length > 0 || !!showCreatePipeline)}
            aria-autocomplete="list"
          />
        </div>

        {open && (hits.length > 0 || showCreatePipeline) && (
          <ul
            role="listbox"
            className="scrollbar-modern absolute z-20 mt-2 max-h-56 w-full overflow-y-auto rounded-2xl border border-[var(--color-border-soft)] bg-white py-1 shadow-[0_8px_24px_rgba(15,17,21,0.12)]"
          >
            {hits.map((hit) => (
              <SearchHitRow
                key={
                  hit.kind === "contact"
                    ? `c-${hit.contact.id}`
                    : hit.kind === "task"
                      ? `t-${hit.task.id}`
                      : `p-${hit.name}`
                }
                hit={hit}
                onPick={() => pickHit(hit)}
              />
            ))}
            {showCreatePipeline && (
              <li>
                <button
                  type="button"
                  onClick={() =>
                    pickHit({ kind: "pipeline", name: query.trim() })
                  }
                  className="w-full px-4 py-3 text-right text-[13px] font-medium text-[var(--color-primary-strong)] hover:bg-[var(--color-bg-soft)]"
                >
                  צור פרויקט &quot;{query.trim()}&quot;
                </button>
              </li>
            )}
          </ul>
        )}
      </div>
    </div>
  );
}

function LinkGlyphSmall() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

function PencilGlyphSmall() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function TrashGlyphSmall() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </svg>
  );
}

export const DRAWER_COMM_BTN_CLS =
  "grid h-11 w-11 shrink-0 place-items-center rounded-full border border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)] shadow-[0_2px_12px_rgba(15,17,21,0.12)] transition-opacity hover:bg-[var(--color-bg-soft)]";

const DRAWER_LINK_FIELD_CLS =
  "flex h-11 w-full min-w-0 items-center gap-2.5 rounded-full border border-[var(--color-border-soft)] bg-white px-4";

/** Drawer footer: label above wide pill field; comm actions on the visual left (Figma). */
export function TaskDrawerEntityLink({
  contacts,
  tasks = [],
  excludeTaskId,
  value,
  onChange,
  communicationActions,
  contactsOnly = false,
}: Props & { communicationActions?: React.ReactNode }) {
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState("");
  const rowRef = React.useRef<HTMLDivElement>(null);
  const searchRef = React.useRef<HTMLInputElement>(null);

  const linkedContact = value.linkedContactId
    ? contacts.find((c) => c.id === value.linkedContactId)
    : undefined;

  // Pill label prefers the contact's NAME — the previous version led
  // with company, which surfaced employer text instead of the person
  // the task is linked to (and printed garbage when the company field
  // held junk content). Falls back to the denormalised `linkedEntity`
  // string (split at "•" because that's how we encode "Name • Company"
  // when persisting) only when the FK contact isn't in scope.
  const pillLabel =
    linkedContact?.fullName?.trim() ||
    value.linkedEntity.split("•")[0]?.trim() ||
    value.linkedEntity ||
    "";

  const hasLink = Boolean(value.linkedEntity.trim() || value.linkedContactId);

  React.useEffect(() => {
    if (!pickerOpen) return;
    const onPointer = (e: MouseEvent) => {
      if (rowRef.current && !rowRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, [pickerOpen]);

  const onPick = (v: EntityLinkValue) => {
    onChange(v);
    setPickerOpen(false);
    setSearchQuery("");
  };

  return (
    <div ref={rowRef} className="relative">
      <div className="flex items-end gap-7">
        {/* Entity block — first in DOM → sits on the right in RTL */}
        <div className="relative min-w-0 flex-1">
          <p className="mb-2 flex items-center justify-start gap-1.5 text-[13px] font-semibold text-[#8E9AAF]">
            <span className="text-[#B8C4D4]">
              <LinkGlyphSmall />
            </span>
            איש קשר
          </p>

          {hasLink ? (
            <div className={DRAWER_LINK_FIELD_CLS}>
              <div className="flex min-w-0 flex-1 items-center justify-start gap-2">
                <span className="shrink-0 text-[#8E9AAF]">
                  <LinkGlyphSmall />
                </span>
                <span className="truncate text-[14px] font-bold text-[var(--color-fg)]">
                  {pillLabel}
                </span>
              </div>
              <span
                aria-hidden
                className="h-5 w-px shrink-0 bg-[var(--color-border-soft)]"
              />
              <button
                type="button"
                aria-label="ערוך קישור"
                onClick={() => setPickerOpen((o) => !o)}
                className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-[#8E9AAF] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
              >
                <PencilGlyphSmall />
              </button>
              <button
                type="button"
                aria-label="הסר קישור"
                onClick={() => {
                  onChange(EMPTY_LINK);
                  setPickerOpen(false);
                  setSearchQuery("");
                }}
                className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-[#8E9AAF] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[#FF2056]"
              >
                <TrashGlyphSmall />
              </button>
            </div>
          ) : (
            <div className={DRAWER_LINK_FIELD_CLS}>
              <span className="shrink-0 text-[#8E9AAF]" aria-hidden="true">
                <SearchIcon size={18} />
              </span>
              <input
                ref={searchRef}
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPickerOpen(true);
                }}
                onFocus={() => setPickerOpen(true)}
                placeholder="חפש איש קשר..."
                className="min-w-0 flex-1 border-0 bg-transparent text-right text-[14px] text-[var(--color-fg)] outline-none placeholder:text-[#8E9AAF]"
              />
            </div>
          )}

          {pickerOpen && (
            <div className="absolute right-0 top-full z-30 mt-2 w-full min-w-[300px] overflow-hidden rounded-2xl border border-[var(--color-border-soft)] bg-white shadow-[0_12px_40px_rgba(15,17,21,0.16)]">
              <EntityLinkSearchPanel
                contacts={contacts}
                tasks={tasks}
                excludeTaskId={excludeTaskId}
                onPick={onPick}
                query={hasLink ? undefined : searchQuery}
                onQueryChange={hasLink ? undefined : setSearchQuery}
                hideSearchInput={!hasLink}
                placeholder="חפש איש קשר..."
                // Mirror the surrounding label — the task drawer's
                // "איש קשר" pill is contacts-only too.
                contactsOnly={contactsOnly}
              />
            </div>
          )}
        </div>

        {communicationActions ? (
          <div className="flex shrink-0 items-center gap-3 pb-0.5">
            {communicationActions}
          </div>
        ) : null}
      </div>
    </div>
  );
}
