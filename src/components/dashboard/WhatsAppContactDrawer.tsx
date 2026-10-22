"use client";

import * as React from "react";
import { ContactDrawer } from "@/components/dashboard/ContactsView";
import {
  deleteContactsAction,
  getContactAction,
  updateContactAction,
} from "@/app/dashboard/contacts/actions";
import { uploadContactDocumentAction } from "@/app/dashboard/contacts/children-actions";
import type { Contact, ContactInput } from "@/lib/db/contact-types";
import type { ShowToastOpts } from "@/components/ui/Toast";
import { useContactCustomFields } from "@/lib/use-contact-custom-fields";
import { deletedMessage } from "@/lib/recycle-bin/types";

/** Which part of the contact the WhatsApp header asked for. */
export type ContactFocus = "details" | "tasks";

/**
 * The CRM contact drawer, opened from a WhatsApp conversation — QA 31/08 §20,
 * §22, §23, and Spec 8 §14.
 *
 * "Preferably, this should open the existing contact drawer/side panel from the
 *  left, using the same UI already used elsewhere in the CRM."
 *
 * It used to be half of that: the contacts page's inner panel inside a frame
 * of its own — fixed width, a name-only header, no delete, no missing-fields
 * banner, no WhatsApp/phone/email chips, no custom fields. Spec 8 §14 asks for
 * the same experience as "אנשי קשר", so this renders the contacts page's
 * `ContactDrawer` itself — the one Documents and Projects already reuse — and
 * supplies only what that page supplies from its own state: the save, delete
 * and upload handlers, the custom-field definitions, the undo slot.
 *
 * On §22 ("clicking the task count should open the existing tasks drawer"):
 * the CRM's `TaskDrawer` opens ONE task, and a contact with three tasks has no
 * single task to open. The contact drawer already lists that contact's tasks,
 * so the badge opens this drawer on that section (`initialSection`).
 *
 * The contact arrives already fetched — WhatsAppView fetches it while the
 * header button spins — so the drawer slides in once, populated.
 */
export function WhatsAppContactDrawer({
  contact: initial,
  focus = "details",
  onClose,
  onChanged,
  onDeleted,
  onToast,
}: {
  contact: Contact;
  /** §22 — open with the tasks section expanded and in view. */
  focus?: ContactFocus;
  onClose: () => void;
  /** Fired after a successful save so the WhatsApp header can pick up a new
   *  name or status without a full reload. */
  onChanged: () => void;
  /** Fired after a successful delete — the conversation is unsaved again. */
  onDeleted: () => void;
  onToast: (opts: ShowToastOpts) => void;
}) {
  const [contact, setContact] = React.useState(initial);
  const [childrenRefreshKey, setChildrenRefreshKey] = React.useState(0);
  const customFields = useContactCustomFields();

  // The contacts page shares one undo slot across the screen so a toast's
  // "ביטל הפעולה" can reach whatever performed the action; the drawer's
  // children (activity deletes and the like) write into it.
  const undoRef = React.useRef<(() => void) | null>(null);

  const onSuccessToast = React.useCallback(
    (message: string, undoable?: boolean) =>
      onToast(
        undoable ? { message, onUndo: () => undoRef.current?.() } : message,
      ),
    [onToast],
  );
  const onErrorToast = React.useCallback(
    (message: string) => onToast({ message, variant: "error" }),
    [onToast],
  );

  const onSave = async (patch: Partial<ContactInput>) => {
    // Optimistic: the drawer's inline fields have already moved on, and
    // waiting for the round trip would make every edit feel like it failed.
    //
    // `createdAt` is dropped from the merge on purpose. It only appears in a
    // patch on the import path, where it is nullable — merging it here would
    // widen `Contact.createdAt` to null for a field the drawer renders
    // unconditionally, and an edit is never allowed to change it anyway.
    setContact((prev) => {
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
  };

  const onDelete = async () => {
    const res = await deleteContactsAction([contact.id]);
    if (res.error) {
      onErrorToast(res.error);
      return;
    }
    onSuccessToast(deletedMessage("contact"));
    onDeleted();
  };

  const onUploadFiles = async (contactId: string, files: File[]) => {
    let uploaded = 0;
    for (const file of files) {
      const fd = new FormData();
      fd.set("file", file);
      const res = await uploadContactDocumentAction(contactId, fd);
      if (res.error) onErrorToast(res.error);
      else uploaded++;
    }
    // New files belong in the drawer's documents section straight away.
    if (uploaded) setChildrenRefreshKey((k) => k + 1);
    return uploaded === files.length;
  };

  return (
    <ContactDrawer
      contact={contact}
      customFields={customFields}
      initialSection={focus === "tasks" ? "tasks" : undefined}
      onClose={onClose}
      onDelete={() => void onDelete()}
      onSave={(patch) => void onSave(patch)}
      onUploadFiles={onUploadFiles}
      undoRef={undoRef}
      onSuccessToast={onSuccessToast}
      onErrorToast={onErrorToast}
      childrenRefreshKey={childrenRefreshKey}
    />
  );
}
