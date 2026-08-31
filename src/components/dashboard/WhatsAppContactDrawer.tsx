"use client";

import * as React from "react";
import { ContactDrawerPanel } from "@/components/dashboard/ContactDrawerPanel";
import { getContactAction, updateContactAction } from "@/app/dashboard/contacts/actions";
import type { Contact, ContactInput } from "@/lib/db/contact-types";
import { SpinnerIcon } from "@/components/icons";

/**
 * The CRM contact drawer, opened from a WhatsApp conversation — QA 31/08 §20,
 * §22, §23.
 *
 * "Preferably, this should open the existing contact drawer/side panel from the
 *  left, using the same UI already used elsewhere in the CRM."
 *
 * So it is literally the same component: `ContactDrawerPanel` is what the
 * contacts page renders, and everything inside it — activity feed, linked
 * tasks, documents, meetings, inline editing — comes along unchanged. This file
 * is only the chrome around it: the slide-over frame, the fetch, and the save
 * handler, which the contacts page supplies from its own page-level state and
 * which does not exist here.
 *
 * On §22 ("clicking the task count should open the existing tasks drawer"):
 * the CRM's `TaskDrawer` opens ONE task, and a contact with three tasks has no
 * single task to open. The contact drawer already contains that contact's task
 * list as one of its sections, so the task badge opens this drawer too and
 * scrolls to it. That keeps the promise of §22 — one click from the WhatsApp
 * header to the contact's tasks, in the CRM's own UI — without inventing a
 * second, WhatsApp-only task panel.
 *
 * The panel slides from the LEFT: the app is RTL, the sidebar owns the right
 * edge, and this matches where every other drawer in the CRM appears.
 */
export function WhatsAppContactDrawer({
  contactId,
  /** §22 — open with the tasks section scrolled into view. */
  focus = "details",
  onClose,
  onChanged,
  onErrorToast,
  onSuccessToast,
}: {
  contactId: string;
  focus?: "details" | "tasks";
  onClose: () => void;
  /** Fired after a successful save so the WhatsApp header can pick up a new
   *  name or status without a full reload. */
  onChanged: () => void;
  onErrorToast: (message: string) => void;
  onSuccessToast: (message: string, undoable?: boolean) => void;
}) {
  const [contact, setContact] = React.useState<Contact | null>(null);
  const [loadError, setLoadError] = React.useState(false);
  const scrollRef = React.useRef<HTMLDivElement>(null);

  // `ContactDrawerPanel` requires an undo slot — the contacts page shares one
  // across the whole screen so a toast's "undo" can reach whatever performed
  // the delete. Nothing here is undoable yet, but the panel's children use it,
  // so it needs to be a real ref rather than null.
  const undoRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      const res = await getContactAction(contactId);
      if (cancelled) return;
      if (!res) {
        setLoadError(true);
        return;
      }
      setContact(res);
    })();
    return () => {
      cancelled = true;
    };
  }, [contactId]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // §22 — land on the tasks section rather than making the user hunt for it.
  // Runs after the contact resolves, because the section does not exist until
  // the panel has rendered.
  React.useEffect(() => {
    if (focus !== "tasks" || !contact) return;
    const timer = window.setTimeout(() => {
      const section = scrollRef.current?.querySelector<HTMLElement>(
        "[data-section-key='tasks']",
      );
      section?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [focus, contact]);

  const onSave = React.useCallback(
    async (patch: Partial<ContactInput>) => {
      if (!contact) return;
      // Optimistic: the drawer's inline fields have already moved on, and
      // waiting for the round trip would make every edit feel like it failed.
      //
      // `createdAt` is dropped from the merge on purpose. It only appears in a
      // patch on the import path, where it is nullable — merging it here would
      // widen `Contact.createdAt` to null for a field the drawer renders
      // unconditionally, and an edit is never allowed to change it anyway.
      setContact((prev) => {
        if (!prev) return prev;
        const { createdAt, ...editable } = patch;
        void createdAt;
        return { ...prev, ...editable };
      });
      const res = await updateContactAction(contact.id, patch);
      if (res.error) {
        onErrorToast(res.error);
        const fresh = await getContactAction(contact.id);
        if (fresh) setContact(fresh);
        return;
      }
      onChanged();
    },
    [contact, onChanged, onErrorToast],
  );

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[150] flex"
      role="dialog"
      aria-modal="true"
      aria-label="פרטי איש קשר"
    >
      <button
        type="button"
        aria-label="סגירה"
        onClick={onClose}
        className="absolute inset-0 bg-black/30"
      />

      <aside className="dialog-anim-card relative z-10 ms-auto flex h-full w-[min(560px,100vw)] flex-col bg-white shadow-[0_0_60px_rgba(15,17,21,0.25)]">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--color-border-soft)] px-5 py-4">
          <h2 className="truncate text-[16px] font-bold text-[var(--color-fg)]">
            {contact?.fullName ?? "טוען…"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגירת החלונית"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </header>

        <div
          ref={scrollRef}
          className="scrollbar-modern flex min-h-0 flex-1 flex-col overflow-y-auto p-4"
        >
          {loadError ? (
            <p className="py-10 text-center text-[13.5px] text-[var(--color-fg-muted)]">
              איש הקשר לא נמצא.
            </p>
          ) : !contact ? (
            <div className="grid flex-1 place-items-center py-10 text-[var(--color-fg-muted)]">
              <SpinnerIcon size={20} />
            </div>
          ) : (
            <ContactDrawerPanel
              key={contact.id}
              contact={contact}
              onSave={onSave}
              // Inline editing inside the panel covers everything this screen
              // needs; the contacts page's separate full-form edit modal is
              // page-level state that does not exist here.
              onEdit={() => {}}
              undoRef={undoRef}
              onSuccessToast={onSuccessToast}
              onErrorToast={onErrorToast}
            />
          )}
        </div>
      </aside>
    </div>
  );
}
