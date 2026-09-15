"use client";

import * as React from "react";
import { ButtonSpinner, Spinner } from "@/components/ui/Spinner";
import { Skeleton } from "@/components/ui/Skeleton";
import { Toast, Toaster, useToast } from "@/components/ui/Toast";
import { Dropdown } from "@/components/ui/Dropdown";
import { CheckBox } from "@/components/ui/Checkbox";
import { WahaConnectPanel } from "@/components/dashboard/WahaConnectPanel";
// NB: `@/lib/db/broadcasts` is the SERVER dal — importing a value from it here
// pulls `next/headers` into the browser bundle and fails the build. Types are
// erased so they would be safe, but both come from the client-safe module to
// keep the rule obvious at the import site.
import {
  BROADCAST_TITLE_MAX,
  type Broadcast,
  type BroadcastChannel,
} from "@/lib/db/broadcast-types";
import { EyeIcon } from "@/components/icons";
import { parseWhatsAppMarkup } from "@/lib/whatsapp/format";
import {
  whatsAppStatusAction,
  listBroadcastContactsAction,
  createBroadcastAction,
  getRunningBroadcastAction,
  getBroadcastStatusAction,
  listBroadcastsAction,
  renameBroadcastAction,
  stopBroadcastAction,
  type WhatsAppStatus,
  type BroadcastContact,
} from "@/app/dashboard/broadcast/actions";
import {
  addContactsToGroupAction,
  createContactGroupAction,
  getContactGroupMembershipsAction,
  listContactGroupsAction,
  listContactStatusesAction,
} from "@/app/dashboard/contacts/group-actions";
import {
  buildGroupMemberIndex,
  filterPickerContacts,
  type ContactGroup,
} from "@/lib/db/contact-groups-types";
import { CONTACT_TYPES } from "@/lib/db/contact-types";
import { ContactGroupsDialog } from "@/components/dashboard/ContactGroupsDialog";
import { AddToGroupMenu } from "@/components/dashboard/AddToGroupMenu";
import { useCanEdit } from "@/lib/permissions/PermissionsProvider";

/* ===========================================================================
 * BroadcastView — Dev Corrections §8 (WhatsApp) + §9 (Email) broadcast
 * workflow:
 *
 *   Step 1 — channel choice (§8.2) + connect panels (WhatsApp / Gmail)
 *   Step 2 — recipient picker over team contacts (§8.3 / §9.2)
 *   Step 3 — message composer; email adds subject + HTML mode (§8.4 / §9.3)
 *   Step 4 — batch size / delay + warning + live ETA + send (§8.5–§8.8)
 *
 * While a broadcast runs the wizard is replaced by a progress panel
 * (§8.9–§8.11) that polls `getBroadcastStatusAction` — the cron worker does
 * the actual sending. No scheduling UI (§8.12).
 * ========================================================================= */

type Step = 1 | 2 | 3 | 4;

const STEPS: { n: Step; label: string }[] = [
  { n: 1, label: "ערוץ" },
  { n: 2, label: "נמענים" },
  { n: 3, label: "תוכן" },
  { n: 4, label: "שליחה" },
];

const RUNNING_MSG =
  "תפוצה כבר רצה. המתן לסיומה או עצור אותה לפני שליחת תפוצה חדשה.";

/** Spec 8 §18 — exact copy; the server (broadcasts.ts) returns the same. */
const NO_RECIPIENTS_MSG = "יש לבחור לפחות איש קשר אחד";

const STATUS_CHIP: Record<
  Broadcast["status"],
  { label: string; cls: string }
> = {
  running: { label: "רצה", cls: "bg-[#E8EEFF] text-[#2547D0]" },
  completed: { label: "הושלמה", cls: "bg-[#DCFCE7] text-[#166534]" },
  stopped: { label: "נעצרה", cls: "bg-[#FFF7E5] text-[#92600A]" },
  failed: { label: "נכשלה", cls: "bg-[#FFE0E2] text-[#B3261E]" },
};

function fmtTime(d: Date): string {
  return d.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
}

function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString("he-IL")} ${fmtTime(d)}`;
}

/** §8.8 — rough duration: inter-batch delays + ~5s send time per batch. */
function estimateSeconds(
  recipients: number,
  batchSize: number,
  delaySeconds: number,
): number {
  const batches = Math.max(1, Math.ceil(recipients / Math.max(1, batchSize)));
  return (batches - 1) * delaySeconds + batches * 5;
}

/** Loading placeholder that mirrors the wizard card (stepper + channel
 *  cards + footer) so the layout doesn't flash in on first load. */
function BroadcastSkeleton() {
  return (
    <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white">
      {/* Stepper */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--color-border-soft)] px-4 py-4 sm:px-6">
        {Array.from({ length: 4 }).map((_, i) => (
          <React.Fragment key={i}>
            {i > 0 && (
              <span className="h-px w-6 bg-[var(--color-border-soft)]" />
            )}
            <div className="flex items-center gap-2">
              <Skeleton variant="circle" width={28} height={28} />
              <Skeleton width={54} height={12} />
            </div>
          </React.Fragment>
        ))}
      </div>

      {/* Body — question line + two channel cards */}
      <div className="px-4 py-6 sm:px-6">
        <div className="mb-6 flex justify-start">
          <Skeleton width={200} height={14} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {Array.from({ length: 2 }).map((_, i) => (
            <div
              key={i}
              className="rounded-2xl border border-[var(--color-border-soft)] p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <Skeleton variant="rect" width={72} height={22} />
                <Skeleton width={100} height={16} />
              </div>
              <div className="mt-4 flex justify-start">
                <Skeleton width="85%" height={12} />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Footer — continue button */}
      <div className="flex items-center justify-between gap-3 border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)] px-4 py-4 sm:px-6">
        <span aria-hidden="true" />
        <Skeleton variant="rect" width={96} height={40} />
      </div>
    </div>
  );
}

export function BroadcastView({
  gmailConnected,
  gmailEmail,
  qaBypass = false,
}: {
  gmailConnected: boolean;
  gmailEmail: string;
  /** Lee §1 QA — allow continuing past step 1 without a connected channel
   *  (send stays server-validated). Enabled via BROADCAST_QA_BYPASS=1. */
  qaBypass?: boolean;
}) {
  const { toast, showToast, dismissToast } = useToast();

  const [loading, setLoading] = React.useState(true);
  const [step, setStep] = React.useState<Step>(1);
  const [channel, setChannel] = React.useState<BroadcastChannel | null>(null);

  // Channel connections
  const [wa, setWa] = React.useState<WhatsAppStatus | null>(null);

  // Recipients
  const [contacts, setContacts] = React.useState<BroadcastContact[]>([]);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [search, setSearch] = React.useState("");
  // Segment/group selection — filter by type/status, or pull a whole group.
  const [typeFilter, setTypeFilter] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [groups, setGroups] = React.useState<ContactGroup[]>([]);
  const [statusOptions, setStatusOptions] = React.useState<string[]>([]);
  const [groupBusy, setGroupBusy] = React.useState(false);
  const [groupDialogOpen, setGroupDialogOpen] = React.useState(false);
  // Spec 8 §17 — static membership map (contact → group ids) so per-group
  // counts and add/remove run client-side, plus the shared group manager.
  const [memberships, setMemberships] = React.useState<
    Record<string, string[]>
  >({});
  const [manageGroupsOpen, setManageGroupsOpen] = React.useState(false);
  const canEditContacts = useCanEdit("contacts");
  // Spec 8 §18 — set when "המשך" is pressed with nobody selected.
  const [recipientError, setRecipientError] = React.useState(false);

  // Composer
  const [subject, setSubject] = React.useState("");
  const [message, setMessage] = React.useState("");
  const [isHtml, setIsHtml] = React.useState(false);

  // Batch config (§8.5) — delay is edited in minutes, stored as seconds.
  const [batchSize, setBatchSize] = React.useState(20);
  const [delayMinutes, setDelayMinutes] = React.useState(2);

  // Active broadcast + per-channel running map (§8.11)
  const [active, setActive] = React.useState<Broadcast | null>(null);
  const [runningByChannel, setRunningByChannel] = React.useState<
    Partial<Record<BroadcastChannel, Broadcast>>
  >({});
  const [sending, setSending] = React.useState(false);
  const [sendError, setSendError] = React.useState<string | null>(null);

  const [history, setHistory] = React.useState<Broadcast[]>([]);

  /* ---------------------------- initial load ---------------------------- */

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      const [
        status,
        list,
        runningWa,
        runningEmail,
        past,
        grps,
        statuses,
        members,
      ] = await Promise.all([
        whatsAppStatusAction(),
        listBroadcastContactsAction(),
        getRunningBroadcastAction("whatsapp"),
        getRunningBroadcastAction("email"),
        listBroadcastsAction(),
        listContactGroupsAction(),
        listContactStatusesAction(),
        getContactGroupMembershipsAction(),
      ]);
      if (cancelled) return;
      setWa(status);
      setContacts(list);
      setHistory(past);
      setGroups(grps);
      setMemberships(members);
      setStatusOptions(statuses.map((s) => s.name));
      const map: Partial<Record<BroadcastChannel, Broadcast>> = {};
      if (runningWa) map.whatsapp = runningWa;
      if (runningEmail) map.email = runningEmail;
      setRunningByChannel(map);
      // §8.11 — jump straight to the progress panel when one is running.
      setActive(runningWa ?? runningEmail ?? null);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* ------------------- WhatsApp status polling (§8.1) ------------------- */

  // While the connect panel is visible and a scan is pending, poll ~4s until
  // the instance flips to authorized (or the user re-enters credentials).
  const waPollActive =
    step === 1 && channel === "whatsapp" && !wa?.connected;

  React.useEffect(() => {
    if (!waPollActive) return;
    let cancelled = false;
    const tick = async () => {
      const status = await whatsAppStatusAction();
      if (!cancelled) setWa(status);
    };
    const id = window.setInterval(tick, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [waPollActive]);


  /* ------------------- active broadcast polling (§8.9) ------------------ */

  const activeId = active?.status === "running" ? active.id : null;

  React.useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    const tick = async () => {
      const b = await getBroadcastStatusAction(activeId);
      if (cancelled || !b) return;
      setActive(b);
      if (b.status !== "running") {
        setRunningByChannel((prev) => {
          const next = { ...prev };
          delete next[b.channel];
          return next;
        });
        listBroadcastsAction().then((past) => {
          if (!cancelled) setHistory(past);
        });
      }
    };
    const id = window.setInterval(tick, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [activeId]);

  /* ------------------------------ helpers ------------------------------- */

  const channelConnected = (c: BroadcastChannel) =>
    c === "whatsapp" ? !!wa?.connected : gmailConnected;

  const isEligible = React.useCallback(
    (c: BroadcastContact) =>
      channel === "whatsapp" ? c.phone.trim() !== "" : c.email.trim() !== "",
    [channel],
  );

  // Deferred so typing stays responsive on large contact lists.
  const deferredSearch = React.useDeferredValue(search);
  const filteredContacts = React.useMemo(
    () =>
      filterPickerContacts(contacts, {
        query: deferredSearch,
        type: typeFilter,
        status: statusFilter,
      }),
    [contacts, deferredSearch, typeFilter, statusFilter],
  );

  const eligibleContacts = React.useMemo(
    () => contacts.filter(isEligible),
    [contacts, isEligible],
  );
  const eligibleFiltered = React.useMemo(
    () => filteredContacts.filter(isEligible),
    [filteredContacts, isEligible],
  );
  const skippedCount = contacts.length - eligibleContacts.length;

  const selectedContacts = React.useMemo(
    () => eligibleContacts.filter((c) => selected.has(c.id)),
    [eligibleContacts, selected],
  );

  const toggleContact = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allFilteredSelected =
    eligibleFiltered.length > 0 &&
    eligibleFiltered.every((c) => selected.has(c.id));

  const toggleAll = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const c of eligibleFiltered) next.delete(c.id);
      } else {
        for (const c of eligibleFiltered) next.add(c.id);
      }
      return next;
    });
  };

  // Spec 8 §17 — eligible member ids per group, computed from data already
  // loaded (static: the membership map; dynamic: the same matcher the server
  // uses) and limited to contacts that can receive on this channel. Gives
  // every group's count before adding, and makes add / remove instant.
  const groupIndex = React.useMemo(
    () => buildGroupMemberIndex(groups, eligibleContacts, memberships),
    [groups, eligibleContacts, memberships],
  );

  function addGroupToSelection(groupId: string) {
    const ids = groupIndex.get(groupId) ?? [];
    const group = groups.find((g) => g.id === groupId);
    if (ids.length === 0) {
      showToast({
        message: `אין נמענים כשירים בקבוצה${group ? ` "${group.name}"` : ""}`,
        variant: "error",
      });
      return;
    }
    const fresh = ids.filter((id) => !selected.has(id)).length;
    setSelected((prev) => new Set([...prev, ...ids]));
    showToast(
      `נוספו ${fresh} נמענים${group ? ` מהקבוצה "${group.name}"` : ""}`,
    );
  }

  function removeGroupFromSelection(groupId: string) {
    const ids = groupIndex.get(groupId) ?? [];
    const group = groups.find((g) => g.id === groupId);
    const removed = ids.filter((id) => selected.has(id)).length;
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
    showToast(
      `הוסרו ${removed} נמענים${group ? ` של הקבוצה "${group.name}"` : ""}`,
    );
  }

  async function refreshGroups() {
    const [grps, members] = await Promise.all([
      listContactGroupsAction(),
      getContactGroupMembershipsAction(),
    ]);
    setGroups(grps);
    setMemberships(members);
  }

  /** Spec 8 §17 — add the current selection to an existing manual group. */
  async function addSelectionToGroup(groupId: string) {
    const ids = selectedContacts.map((c) => c.id);
    if (ids.length === 0) {
      showToast({
        message: "בחרו נמענים כדי להוסיף אותם לקבוצה",
        variant: "error",
      });
      return;
    }
    setGroupBusy(true);
    const res = await addContactsToGroupAction(groupId, ids);
    setGroupBusy(false);
    if (res.error) {
      showToast({ message: res.error, variant: "error" });
      return;
    }
    const group = groups.find((g) => g.id === groupId);
    showToast(
      `נוספו ${res.added ?? ids.length} אנשי קשר לקבוצה${group ? ` "${group.name}"` : ""}`,
    );
    void refreshGroups();
  }

  /**
   * Save the current selection as a reusable group, without leaving the wizard.
   *
   * Created as `static`: the point is to preserve exactly the people picked
   * here. A dynamic group would re-evaluate its rule later and quietly stop
   * matching the set that was actually chosen.
   */
  async function createGroupFromSelection(name: string) {
    const ids = selectedContacts.map((c) => c.id);
    if (ids.length === 0) return;

    setGroupBusy(true);
    const created = await createContactGroupAction({ name, kind: "static" });
    if (created.error || !created.data) {
      setGroupBusy(false);
      showToast({
        message: created.error ?? "יצירת הקבוצה נכשלה",
        variant: "error",
      });
      return;
    }

    const added = await addContactsToGroupAction(created.data.id, ids);
    setGroupBusy(false);
    if (added.error) {
      // The group exists but is empty — say so rather than reporting success,
      // otherwise the user picks it later and gets nobody.
      showToast({
        message: `הקבוצה "${name}" נוצרה אך הנמענים לא נוספו`,
        variant: "error",
      });
    } else {
      showToast(`הקבוצה "${name}" נוצרה עם ${ids.length} נמענים`);
    }

    // Refresh so the new group (and its members) is immediately listed.
    void refreshGroups();
    setGroupDialogOpen(false);
  }

  // §8.8 — live ETA, recomputed on every change.
  const etaSec = estimateSeconds(
    selectedContacts.length,
    batchSize,
    delayMinutes * 60,
  );
  const etaMinutes = Math.ceil(etaSec / 60);
  const etaFinish = fmtTime(new Date(Date.now() + etaSec * 1000));
  const batchCount = Math.max(
    1,
    Math.ceil(selectedContacts.length / Math.max(1, batchSize)),
  );

  /* ------------------------------ actions ------------------------------- */


  async function send() {
    if (!channel) return;
    setSendError(null);
    if (selectedContacts.length === 0) {
      setSendError(NO_RECIPIENTS_MSG);
      return;
    }
    if (runningByChannel[channel]) {
      setSendError(RUNNING_MSG);
      return;
    }
    setSending(true);
    const res = await createBroadcastAction({
      channel,
      subject: channel === "email" ? subject : undefined,
      message,
      isHtml: channel === "email" ? isHtml : false,
      recipients: selectedContacts.map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        email: c.email,
      })),
      batchSize,
      batchDelaySeconds: delayMinutes * 60,
    });
    setSending(false);
    if (res.error || !res.data) {
      setSendError(res.error ?? "יצירת התפוצה נכשלה");
      return;
    }
    setRunningByChannel((prev) => ({ ...prev, [channel]: res.data! }));
    setActive(res.data);
    setHistory((prev) => [res.data!, ...prev]);
    showToast("התפוצה יצאה לדרך");
  }

  async function stopActive() {
    if (!active) return;
    const res = await stopBroadcastAction(active.id);
    if (res.error) {
      showToast({ message: res.error, variant: "error" });
      return;
    }
    const b = await getBroadcastStatusAction(active.id);
    if (b) setActive(b);
    setRunningByChannel((prev) => {
      const next = { ...prev };
      delete next[active.channel];
      return next;
    });
    listBroadcastsAction().then(setHistory);
    showToast("התפוצה נעצרה");
  }

  function resetWizard() {
    setActive(null);
    setStep(1);
    setChannel(null);
    setSelected(new Set());
    setSearch("");
    setTypeFilter("");
    setStatusFilter("");
    setRecipientError(false);
    setSubject("");
    setMessage("");
    setIsHtml(false);
    setBatchSize(20);
    setDelayMinutes(2);
    setSendError(null);
  }

  /* ------------------------------- render ------------------------------- */

  // Lee §1 QA — bypass only relaxes the step-1 connection requirement; the
  // §8.11 running-broadcast block and server-side send validation still hold.
  const bypassingConnection =
    qaBypass && step === 1 && !!channel && !channelConnected(channel);

  const canContinue =
    step === 1
      ? !!channel &&
        (channelConnected(channel) || qaBypass) &&
        !runningByChannel[channel]
      : step === 2
        ? selectedContacts.length > 0
        : step === 3
          ? message.trim() !== "" &&
            (channel !== "email" || subject.trim() !== "")
          : false;
  // Spec 8 §18 — step 2 with nobody selected stays pressable so it can say
  // why it won't continue; it still never advances.
  const noRecipients = step === 2 && selectedContacts.length === 0;

  return (
    <div className="flex h-full flex-col">
      <Toaster>
        {toast && (
          <Toast
            message={toast.message}
            variant={toast.variant}
            onDismiss={dismissToast}
          />
        )}
      </Toaster>

      {/* Page header */}
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 pb-6 pt-8 sm:gap-4 sm:px-8">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-[var(--color-fg)]">
            תפוצות
          </h1>
          <p className="mt-1 text-[14px] text-[var(--color-fg-muted)]">
            שליחת הודעות מרוכזת לאנשי הקשר — בוואטסאפ או באימייל, במנות
            מבוקרות
          </p>
        </div>
      </div>

      <div className="border-t border-[var(--color-border-soft)]" />

      <div className="scrollbar-modern min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto flex w-full max-w-[860px] flex-col gap-6">
          {loading ? (
            <BroadcastSkeleton />
          ) : active ? (
            <ActiveBroadcastPanel
              broadcast={active}
              onStop={stopActive}
              onNew={resetWizard}
            />
          ) : (
            <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white">
              {/* Stepper */}
              <div data-tour="broadcast-steps" className="flex items-center gap-1 border-b border-[var(--color-border-soft)] px-4 py-4 sm:gap-2 sm:px-6">
                {STEPS.map((s, i) => {
                  const done = step > s.n;
                  const current = step === s.n;
                  return (
                    <React.Fragment key={s.n}>
                      {i > 0 && (
                        // The connector now stretches to fill the row and
                        // colours in behind completed steps, so the strip reads
                        // as one progress track rather than four loose chips.
                        <span
                          aria-hidden
                          className={[
                            "h-[2px] min-w-3 flex-1 rounded-full transition-colors",
                            step >= s.n
                              ? "bg-[var(--color-primary-soft)]"
                              : "bg-[var(--color-border-soft)]",
                          ].join(" ")}
                        />
                      )}
                      <div className="flex shrink-0 items-center gap-2">
                        <span
                          className={[
                            "grid h-7 w-7 shrink-0 place-items-center rounded-full text-[13px] font-semibold transition-colors",
                            current
                              ? "bg-[var(--color-primary)] text-white ring-4 ring-[var(--color-primary-bg)]"
                              : done
                                ? "bg-[var(--color-primary-bg)] text-[var(--color-primary-accessible)]"
                                : "bg-[var(--color-bg-soft)] text-[var(--color-fg-subtle)]",
                          ].join(" ")}
                        >
                          {done ? (
                            <svg
                              width="13"
                              height="13"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="3"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden
                            >
                              <path d="M20 6 9 17l-5-5" />
                            </svg>
                          ) : (
                            s.n
                          )}
                        </span>
                        {/* Labels are hidden on the narrowest screens — four
                            Hebrew words plus their badges overflow a phone, and
                            the numbered badges alone still convey position. */}
                        <span
                          className={[
                            "hidden text-[13px] font-medium sm:inline",
                            current
                              ? "text-[var(--color-fg)]"
                              : "text-[var(--color-fg-muted)]",
                          ].join(" ")}
                        >
                          {s.label}
                        </span>
                      </div>
                    </React.Fragment>
                  );
                })}
              </div>

              <div className="px-4 py-6 sm:px-6">
                {step === 1 && (
                  <StepChannel
                    channel={channel}
                    onSelect={(c) => {
                      setChannel(c);
                      setSendError(null);
                    }}
                    wa={wa}
                    gmailConnected={gmailConnected}
                    gmailEmail={gmailEmail}
                    runningByChannel={runningByChannel}
                  />
                )}

                {step === 2 && channel && (
                  <StepRecipients
                    channel={channel}
                    contacts={filteredContacts}
                    isEligible={isEligible}
                    selected={selected}
                    onToggle={toggleContact}
                    allSelected={allFilteredSelected}
                    onToggleAll={toggleAll}
                    search={search}
                    onSearch={setSearch}
                    typeFilter={typeFilter}
                    onTypeFilter={setTypeFilter}
                    statusFilter={statusFilter}
                    onStatusFilter={setStatusFilter}
                    statusOptions={statusOptions}
                    groups={groups}
                    groupIndex={groupIndex}
                    onAddGroup={addGroupToSelection}
                    onRemoveGroup={removeGroupFromSelection}
                    onAddSelectionToGroup={(id) => void addSelectionToGroup(id)}
                    onManageGroups={() => setManageGroupsOpen(true)}
                    canEditGroups={canEditContacts}
                    onCreateGroup={() => {
                      // The dropdown row is always reachable — that is the
                      // point — so the "nothing selected" case is explained
                      // here rather than by a dialog that cannot do anything.
                      if (selectedContacts.length === 0) {
                        showToast({
                          message: "בחרו נמענים כדי לשמור אותם כקבוצה",
                          variant: "error",
                        });
                        return;
                      }
                      setGroupDialogOpen(true);
                    }}
                    groupBusy={groupBusy}
                    selectedCount={selectedContacts.length}
                    skippedCount={skippedCount}
                  />
                )}

                {step === 3 && channel && (
                  <StepComposer
                    channel={channel}
                    subject={subject}
                    onSubject={setSubject}
                    message={message}
                    onMessage={setMessage}
                    isHtml={isHtml}
                    onIsHtml={setIsHtml}
                  />
                )}

                {step === 4 && channel && (
                  <StepBatchAndSend
                    channel={channel}
                    recipientCount={selectedContacts.length}
                    batchSize={batchSize}
                    onBatchSize={setBatchSize}
                    delayMinutes={delayMinutes}
                    onDelayMinutes={setDelayMinutes}
                    batchCount={batchCount}
                    etaMinutes={etaMinutes}
                    etaFinish={etaFinish}
                    sendError={sendError}
                  />
                )}
              </div>

              {/* Footer nav */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)] px-4 py-4 sm:px-6">
                <button
                  type="button"
                  onClick={() => setStep((s) => (s > 1 ? ((s - 1) as Step) : s))}
                  disabled={step === 1}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[var(--color-border)] bg-white px-4 text-[13px] font-semibold text-[var(--color-fg)] transition-colors hover:border-[var(--color-fg-subtle)] hover:bg-[var(--color-bg-soft)] focus-visible:ring-2 focus-visible:ring-[var(--color-primary-soft)] disabled:invisible"
                >
                  {/* Chevrons follow the RTL direction of travel: back points
                      right (toward step 1, which sits on the right), continue
                      points left. Same pairing as the month nav in
                      CalendarView / DatePicker / NewDocumentDialog.
                      No `ltr:` variant — the app is RTL-only (`<html
                      dir="rtl">`), so it never matched and only made the
                      intended direction ambiguous to read. */}
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                  >
                    <path d="m9 18 6-6-6-6" />
                  </svg>
                  חזרה
                </button>

                {step === 1 && channel && runningByChannel[channel] && (
                  <p className="flex-1 px-4 text-[12px] font-medium text-[#B3261E]">
                    {RUNNING_MSG}
                  </p>
                )}

                {step < 4 ? (
                  <div className="flex flex-wrap items-center justify-end gap-3">
                    {bypassingConnection && (
                      <span className="rounded-full bg-[#FFF7E5] px-2.5 py-1 text-[11px] font-semibold text-[#92600A]">
                        מצב בדיקות — ללא חיבור
                      </span>
                    )}
                    {/* Spec 8 §18 — the selected count sits next to the
                        button; pressing it with nobody selected says why. */}
                    {step === 2 &&
                      (recipientError && noRecipients ? (
                        <p
                          role="alert"
                          className="text-[12.5px] font-semibold text-[#B3261E]"
                        >
                          {NO_RECIPIENTS_MSG}
                        </p>
                      ) : (
                        <span
                          aria-live="polite"
                          className="text-[12.5px] text-[var(--color-fg-muted)]"
                        >
                          נבחרו{" "}
                          <span className="font-semibold text-[var(--color-primary-accessible)]">
                            {selectedContacts.length}
                          </span>{" "}
                          נמענים
                        </span>
                      ))}
                    <button
                      type="button"
                      onClick={() => {
                        if (noRecipients) {
                          setRecipientError(true);
                          return;
                        }
                        setRecipientError(false);
                        setStep((s) => (s + 1) as Step);
                      }}
                      disabled={!canContinue && !noRecipients}
                      aria-disabled={!canContinue}
                      // Disabled state is a flat grey rather than a faded
                      // primary: a translucent purple button still reads as
                      // "the thing to press", and at 50% opacity its label
                      // dropped below the contrast floor.
                      className={[
                        "inline-flex h-10 items-center gap-1.5 rounded-full px-5 text-[13px] font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-[var(--color-primary-soft)] focus-visible:ring-offset-2",
                        canContinue
                          ? "bg-[var(--color-primary)] text-white shadow-[0_1px_2px_rgba(124,108,240,0.25)] hover:bg-[var(--color-primary-strong)]"
                          : "cursor-not-allowed bg-[var(--color-bg-soft)] text-[var(--color-fg-subtle)] ring-1 ring-inset ring-[var(--color-border)]",
                      ].join(" ")}
                    >
                      המשך
                      <svg
                        width="15"
                        height="15"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden
                      >
                        <path d="m15 18-6-6 6-6" />
                      </svg>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={send}
                    disabled={sending}
                    className="relative inline-flex h-10 items-center rounded-full bg-[var(--color-primary)] px-6 text-[13px] font-semibold text-white shadow-[0_1px_2px_rgba(124,108,240,0.25)] transition-colors hover:bg-[var(--color-primary-strong)] focus-visible:ring-2 focus-visible:ring-[var(--color-primary-soft)] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70"
                  >
                    <span className={sending ? "invisible" : ""}>
                      שליחת התפוצה
                    </span>
                    <ButtonSpinner loading={sending} />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* History */}
          {!loading && history.length > 0 && (
            <BroadcastHistory
              broadcasts={history}
              showToast={showToast}
              onRenamed={(id, title) =>
                setHistory((prev) =>
                  prev.map((b) => (b.id === id ? { ...b, subject: title } : b)),
                )
              }
            />
          )}
        </div>
      </div>

      {groupDialogOpen && (
        <NewGroupDialog
          count={selectedContacts.length}
          busy={groupBusy}
          onCreate={createGroupFromSelection}
          onClose={() => setGroupDialogOpen(false)}
        />
      )}

      {/* Spec 8 §17 — the Contacts screen's own group manager (rule-based
          groups, member picker, member lists), opened in place. */}
      {manageGroupsOpen && (
        <ContactGroupsDialog
          initialGroups={groups}
          statusOptions={statusOptions}
          contacts={contacts}
          onChanged={setGroups}
          onClose={() => {
            setManageGroupsOpen(false);
            // Members may have been added or removed inside; the group list
            // itself already arrived through onChanged.
            void getContactGroupMembershipsAction().then(setMemberships);
          }}
        />
      )}
    </div>
  );
}

/* ===========================================================================
 * Step 1 — channel cards + connect panels
 * ========================================================================= */

function StepChannel({
  channel,
  onSelect,
  wa,
  gmailConnected,
  gmailEmail,
  runningByChannel,
}: {
  channel: BroadcastChannel | null;
  onSelect: (c: BroadcastChannel) => void;
  wa: WhatsAppStatus | null;
  gmailConnected: boolean;
  gmailEmail: string;
  runningByChannel: Partial<Record<BroadcastChannel, Broadcast>>;
}) {
  const waConnected = !!wa?.connected;

  return (
    <div className="flex flex-col gap-5">
      <p className="text-[14px] text-[var(--color-fg-muted)]">
        באיזה ערוץ לשלוח את התפוצה?
      </p>

      {/* §8.2 — two large channel cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <ChannelCard
          title="וואטסאפ"
          subtitle="שליחת הודעות וואטסאפ מהמספר המחובר"
          selected={channel === "whatsapp"}
          connected={!!waConnected}
          running={!!runningByChannel.whatsapp}
          onClick={() => onSelect("whatsapp")}
        />
        <ChannelCard
          title="אימייל"
          subtitle={
            gmailConnected && gmailEmail
              ? `שליחה מ-${gmailEmail}`
              : "שליחת מיילים דרך חשבון Gmail מחובר"
          }
          selected={channel === "email"}
          connected={gmailConnected}
          running={!!runningByChannel.email}
          onClick={() => onSelect("email")}
        />
      </div>

      {/* WhatsApp connect — the shared QR panel, identical to the one on the
          integrations screen so there is one connect flow, not two. It renders
          the QR when disconnected and the status + ניתוק when connected. */}
      {channel === "whatsapp" && (
        <div className="rounded-2xl border border-[var(--color-border-soft)] bg-[var(--color-bg-soft)] p-5">
          <WahaConnectPanel heading="חיבור וואטסאפ" />
        </div>
      )}

      {/* Google connect — one Google connection powers email sending
          (and calendar sync). Routes through the unified Google OAuth. */}
      {channel === "email" && !gmailConnected && (
        <div className="flex items-center justify-between rounded-2xl border border-[var(--color-border-soft)] bg-[var(--color-bg-soft)] px-5 py-4">
          <p className="text-[13px] text-[var(--color-fg-muted)]">
            כדי לשלוח תפוצת מייל יש לחבר חשבון Google.
          </p>
          <a
            href="/api/integrations/google-calendar/connect?from=/dashboard/broadcast"
            className="shrink-0 rounded-full bg-[var(--color-primary)] px-5 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)]"
          >
            חיבור Google
          </a>
        </div>
      )}

      {channel === "email" && gmailConnected && (
        <div className="flex items-center gap-2 rounded-2xl border border-[var(--color-border-soft)] bg-[#F0FDF4] px-5 py-4">
          <span className="h-2.5 w-2.5 rounded-full bg-[#16A34A]" />
          <span className="text-[14px] font-semibold text-[#166534]">
            Google מחובר{gmailEmail ? ` (${gmailEmail})` : ""} ומוכן לשליחה
          </span>
        </div>
      )}
    </div>
  );
}

function ChannelCard({
  title,
  subtitle,
  selected,
  connected,
  running,
  onClick,
}: {
  title: string;
  subtitle: string;
  selected: boolean;
  connected: boolean;
  running: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "flex flex-col items-start gap-2 rounded-2xl border p-5 text-right transition-colors",
        selected
          ? "border-[var(--color-primary)] bg-[var(--color-primary-bg)]"
          : "border-[var(--color-border-soft)] bg-white hover:bg-[var(--color-bg-soft)]",
      ].join(" ")}
    >
      <div className="flex w-full items-center justify-between">
        <span className="text-[17px] font-bold text-[var(--color-fg)]">
          {title}
        </span>
        <span
          className={[
            "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold",
            connected
              ? "bg-[#DCFCE7] text-[#166534]"
              : "bg-[#FFE0E2] text-[#B3261E]",
          ].join(" ")}
        >
          <span
            className={[
              "h-1.5 w-1.5 rounded-full",
              connected ? "bg-[#16A34A]" : "bg-[#B3261E]",
            ].join(" ")}
          />
          {connected ? "מחובר" : "לא מחובר"}
        </span>
      </div>
      <span className="text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
        {subtitle}
      </span>
      {running && (
        <span className="rounded-full bg-[#E8EEFF] px-2.5 py-1 text-[11px] font-semibold text-[#2547D0]">
          תפוצה רצה כעת בערוץ זה
        </span>
      )}
    </button>
  );
}

/* ===========================================================================
 * Step 2 — recipients (§8.3 / §9.2)
 * ========================================================================= */

/** Search field with a leading glyph — the picker's primary way in, so it
 *  reads as a search box rather than as another text input. */
function SearchField({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="relative w-full sm:w-72">
      {/* `start-*` / `ps-*` are logical properties — they follow the document
          direction on their own, so no rtl: variants are needed here. */}
      <span className="pointer-events-none absolute inset-y-0 start-3 flex items-center text-[var(--color-fg-subtle)]">
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
      </span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="חיפוש לפי שם, טלפון או אימייל…"
        aria-label="חיפוש אנשי קשר"
        className="h-10 w-full rounded-xl border border-[var(--color-border)] bg-white ps-9 pe-8 text-[13px] text-[var(--color-fg)] outline-none transition-colors placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)] focus:ring-2 focus:ring-[var(--color-primary-bg)]"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="ניקוי חיפוש"
          className="absolute inset-y-0 end-1 grid w-7 place-items-center text-[13px] text-[var(--color-fg-subtle)] transition-colors hover:text-[var(--color-fg)]"
        >
          ✕
        </button>
      )}
    </div>
  );
}

function StepRecipients({
  channel,
  contacts,
  isEligible,
  selected,
  onToggle,
  allSelected,
  onToggleAll,
  search,
  onSearch,
  typeFilter,
  onTypeFilter,
  statusFilter,
  onStatusFilter,
  statusOptions,
  groups,
  groupIndex,
  onAddGroup,
  onRemoveGroup,
  onAddSelectionToGroup,
  onCreateGroup,
  onManageGroups,
  canEditGroups,
  groupBusy,
  selectedCount,
  skippedCount,
}: {
  channel: BroadcastChannel;
  contacts: BroadcastContact[];
  isEligible: (c: BroadcastContact) => boolean;
  selected: Set<string>;
  onToggle: (id: string) => void;
  allSelected: boolean;
  onToggleAll: () => void;
  search: string;
  onSearch: (v: string) => void;
  typeFilter: string;
  onTypeFilter: (v: string) => void;
  statusFilter: string;
  onStatusFilter: (v: string) => void;
  statusOptions: string[];
  groups: ContactGroup[];
  /** Eligible member ids per group (Spec 8 §17). */
  groupIndex: Map<string, string[]>;
  onAddGroup: (groupId: string) => void;
  onRemoveGroup: (groupId: string) => void;
  onAddSelectionToGroup: (groupId: string) => void;
  onCreateGroup: () => void;
  onManageGroups: () => void;
  canEditGroups: boolean;
  groupBusy: boolean;
  selectedCount: number;
  skippedCount: number;
}) {
  const eligibleCount = React.useMemo(
    () => contacts.filter(isEligible).length,
    [contacts, isEligible],
  );
  // "Select all" needs three states, not two: an empty box when nothing in the
  // current filter is picked, a tick when everything is, and a dash in between.
  // Without the middle state the header box silently lies about a partial
  // selection — the single most common state in this picker.
  const someSelected = React.useMemo(
    () => contacts.some((c) => isEligible(c) && selected.has(c.id)),
    [contacts, isEligible, selected],
  );
  const filtersActive = Boolean(typeFilter || statusFilter);

  // Spec 8 §18 — incremental rendering: mount the first RECIPIENT_STEP rows
  // and append more on scroll, so a 5,000-contact team doesn't mount 5,000
  // labelled checkboxes. Keyed on the (memoized) list identity, so a new
  // search/filter starts from the top again without an effect.
  const [render, setRender] = React.useState({
    list: contacts,
    limit: RECIPIENT_STEP,
  });
  const limit = render.list === contacts ? render.limit : RECIPIENT_STEP;
  const visibleContacts = contacts.slice(0, limit);
  const showMore = () =>
    setRender({ list: contacts, limit: limit + RECIPIENT_STEP });
  const onListScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (
      limit < contacts.length &&
      el.scrollTop + el.clientHeight >= el.scrollHeight - 200
    ) {
      showMore();
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[14px] text-[var(--color-fg-muted)]">
          בחרו קבוצה, סננו לפי סוג איש קשר או סטטוס, או בחרו אנשי קשר ידנית
        </p>
        <SearchField value={search} onChange={onSearch} />
      </div>

      {/* Spec 8 §17 — groups, without leaving the broadcast. Each row shows
          how many of its members can receive on this channel BEFORE adding,
          and adds or removes all of them in one step. Group upkeep (add the
          selection to an existing list, save it as a new list, rule-based
          groups, member lists) reuses the Contacts screen's own components;
          "אנשי קשר" stays the full management area (§15). */}
      <section className="rounded-xl border border-[var(--color-border-soft)]">
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--color-border-soft)] px-3 py-2.5">
          <span className="text-[13px] font-semibold text-[var(--color-fg)]">
            קבוצות
          </span>
          {groupBusy && <Spinner size={14} />}
          {canEditGroups && (
            <div className="ms-auto flex flex-wrap items-center gap-2">
              <AddToGroupMenu
                groups={groups}
                busy={groupBusy}
                placement="down"
                onAdd={onAddSelectionToGroup}
                onManage={onManageGroups}
              />
              <button
                type="button"
                onClick={onCreateGroup}
                disabled={groupBusy}
                title="שמירת הנמענים שנבחרו כקבוצה ידנית חדשה"
                className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--color-border)] bg-white px-3 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:opacity-60"
              >
                <PlusGlyph />
                קבוצה מהבחירה
              </button>
              <button
                type="button"
                onClick={onManageGroups}
                className="inline-flex h-9 items-center rounded-[8px] px-3 text-[13px] font-medium text-[var(--color-primary-accessible)] transition-colors hover:bg-[var(--color-primary-bg)]"
              >
                ניהול קבוצות
              </button>
            </div>
          )}
        </div>
        {groups.length === 0 ? (
          <p className="px-3 py-3 text-[12.5px] text-[var(--color-fg-muted)]">
            אין קבוצות עדיין. בחרו נמענים ושמרו אותם כקבוצה, או צרו קבוצה לפי
            כללים בניהול הקבוצות.
          </p>
        ) : (
          <ul className="scrollbar-modern max-h-[200px] overflow-y-auto">
            {groups.map((g) => {
              const ids = groupIndex.get(g.id) ?? [];
              let inSelection = 0;
              for (const id of ids) if (selected.has(id)) inSelection++;
              const allIn = ids.length > 0 && inSelection === ids.length;
              return (
                <li
                  key={g.id}
                  className="flex items-center gap-2 border-b border-[var(--color-border-soft)] px-3 py-2 last:border-b-0"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-medium text-[var(--color-fg)]">
                      {g.name}
                    </span>
                    <span className="block truncate text-[11.5px] text-[var(--color-fg-muted)]">
                      {g.kind === "dynamic" ? "לפי כללים" : "רשימה ידנית"} ·{" "}
                      {ids.length} נמענים כשירים
                      {g.memberCount > ids.length
                        ? ` מתוך ${g.memberCount}`
                        : ""}
                      {inSelection > 0 ? ` · ${inSelection} נבחרו` : ""}
                    </span>
                  </span>
                  {inSelection > 0 && (
                    <button
                      type="button"
                      onClick={() => onRemoveGroup(g.id)}
                      aria-label={`הסרת חברי הקבוצה ${g.name} מהבחירה`}
                      className="h-8 shrink-0 rounded-lg px-2.5 text-[12.5px] font-medium text-[#B3261E] transition-colors hover:bg-[#FFE0E2]"
                    >
                      הסרה
                    </button>
                  )}
                  {!allIn && (
                    <button
                      type="button"
                      onClick={() => onAddGroup(g.id)}
                      disabled={ids.length === 0}
                      aria-label={`הוספת חברי הקבוצה ${g.name} לבחירה`}
                      className="h-8 shrink-0 rounded-lg border border-[var(--color-primary)] px-2.5 text-[12.5px] font-semibold text-[var(--color-primary-accessible)] transition-colors hover:bg-[var(--color-primary-bg)] disabled:cursor-not-allowed disabled:border-[var(--color-border)] disabled:text-[var(--color-fg-subtle)] disabled:hover:bg-transparent"
                    >
                      הוספה
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Filters — visible labels (Spec 8 §18). `Dropdown`'s trigger is
          `w-full`, so each one is boxed: two columns on a phone, fixed
          widths from `sm` up. */}
      <div className="grid grid-cols-2 items-end gap-2 sm:flex sm:flex-wrap">
        <label className="block min-w-0 sm:w-[170px]">
          <span className="mb-1 block text-[12px] font-semibold text-[var(--color-fg-muted)]">
            סוג איש קשר
          </span>
          <Dropdown
            size="sm"
            ariaLabel="סוג איש קשר"
            value={typeFilter}
            onChange={onTypeFilter}
            options={[
              { value: "", label: "כל הסוגים" },
              ...CONTACT_TYPES.map((t) => ({ value: t.value, label: t.label })),
            ]}
          />
        </label>

        <label className="block min-w-0 sm:w-[170px]">
          <span className="mb-1 block text-[12px] font-semibold text-[var(--color-fg-muted)]">
            סטטוס
          </span>
          <Dropdown
            size="sm"
            ariaLabel="סטטוס"
            value={statusFilter}
            onChange={onStatusFilter}
            options={[
              { value: "", label: "כל הסטטוסים" },
              ...statusOptions.map((s) => ({ value: s, label: s })),
            ]}
          />
        </label>

        {filtersActive && (
          <button
            type="button"
            onClick={() => {
              onTypeFilter("");
              onStatusFilter("");
            }}
            className="col-span-2 justify-self-start rounded-full px-3 py-1.5 text-[12px] font-medium text-[var(--color-primary-accessible)] transition-colors hover:bg-[var(--color-primary-bg)]"
          >
            נקה סינון
          </button>
        )}
      </div>

      <div className="overflow-hidden rounded-xl border border-[var(--color-border)]">
        {/* Header row. The whole strip toggles, so the hit target is the full
            width rather than an 18px box. */}
        <button
          type="button"
          onClick={onToggleAll}
          disabled={eligibleCount === 0}
          className="flex w-full items-center gap-3 border-b border-[var(--color-border)] bg-[var(--color-bg-soft)] px-4 py-3 text-start transition-colors hover:bg-[#eef0f6] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <CheckBox
            checked={allSelected}
            indeterminate={someSelected && !allSelected}
            disabled={eligibleCount === 0}
            onChange={onToggleAll}
            ariaLabel="בחירת כל אנשי הקשר המוצגים"
          />
          <span className="text-[13px] font-semibold text-[var(--color-fg)]">
            בחירת כולם
          </span>
          <span className="text-[12px] text-[var(--color-fg-muted)]">
            ({eligibleCount})
          </span>
        </button>

        <div
          onScroll={onListScroll}
          className="scrollbar-modern max-h-[340px] overflow-y-auto"
        >
          {contacts.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <p className="text-[13px] font-medium text-[var(--color-fg)]">
                לא נמצאו אנשי קשר
              </p>
              <p className="mt-1 text-[12px] text-[var(--color-fg-muted)]">
                {search || filtersActive
                  ? "נסו לשנות את החיפוש או הסינון"
                  : "הוסיפו אנשי קשר כדי לשלוח תפוצה"}
              </p>
            </div>
          ) : (
            visibleContacts.map((c) => {
              const eligible = isEligible(c);
              const handle = channel === "whatsapp" ? c.phone : c.email;
              const isChecked = eligible && selected.has(c.id);
              return (
                <label
                  key={c.id}
                  className={[
                    "flex items-center gap-3 border-b border-[var(--color-border-soft)] px-4 py-3 transition-colors last:border-b-0",
                    !eligible
                      ? "cursor-not-allowed bg-[var(--color-bg-soft)]/60"
                      : isChecked
                        ? // A selected row is tinted and carries an accent bar
                          // on the inline-start edge, so a long list still
                          // reads at a glance without scanning every box.
                          // Box-shadow has no logical-direction form, hence the
                          // explicit rtl: override of the sign.
                          "cursor-pointer bg-[var(--color-primary-bg)] shadow-[inset_3px_0_0_0_var(--color-primary)] rtl:shadow-[inset_-3px_0_0_0_var(--color-primary)]"
                        : "cursor-pointer hover:bg-[var(--color-bg-soft)]",
                  ].join(" ")}
                >
                  <CheckBox
                    checked={isChecked}
                    disabled={!eligible}
                    onChange={() => onToggle(c.id)}
                    ariaLabel={`בחירת ${c.name}`}
                  />
                  <span
                    className={[
                      "min-w-0 flex-1 truncate text-[14px]",
                      eligible
                        ? "text-[var(--color-fg)]"
                        : "text-[var(--color-fg-subtle)]",
                    ].join(" ")}
                  >
                    {c.name}
                  </span>
                  {eligible ? (
                    <span
                      dir="ltr"
                      translate="no"
                      className="shrink-0 text-[12px] text-[var(--color-fg-muted)]"
                    >
                      {handle}
                    </span>
                  ) : (
                    // Reads as a reason the row is unavailable rather than as
                    // just another greyed-out value.
                    <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-[var(--color-fg-subtle)] ring-1 ring-[var(--color-border-soft)]">
                      {channel === "whatsapp" ? "ללא טלפון" : "ללא אימייל"}
                    </span>
                  )}
                </label>
              );
            })
          )}
          {limit < contacts.length && (
            <button
              type="button"
              onClick={showMore}
              className="w-full py-3 text-[12.5px] font-medium text-[var(--color-primary-accessible)] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              הצגת עוד ({contacts.length - limit})
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[14px] text-[var(--color-fg)]" aria-live="polite">
          נבחרו{" "}
          <span className="font-semibold text-[var(--color-primary-accessible)]">
            {selectedCount}
          </span>{" "}
          אנשי קשר
        </p>
        {skippedCount > 0 && (
          <p className="text-[12px] text-[var(--color-fg-muted)]">
            {skippedCount}{" "}
            {channel === "whatsapp"
              ? "אנשי קשר ללא מספר טלפון אינם ניתנים לבחירה"
              : "אנשי קשר ללא כתובת אימייל אינם ניתנים לבחירה"}
          </p>
        )}
      </div>
    </div>
  );
}

/* ===========================================================================
 * Step 3 — composer (§8.4 / §9.3)
 * ========================================================================= */

function StepComposer({
  channel,
  subject,
  onSubject,
  message,
  onMessage,
  isHtml,
  onIsHtml,
}: {
  channel: BroadcastChannel;
  subject: string;
  onSubject: (v: string) => void;
  message: string;
  onMessage: (v: string) => void;
  isHtml: boolean;
  onIsHtml: (v: boolean) => void;
}) {
  const composer = (
    <div className="flex flex-col gap-4">
      {channel === "email" && (
        <label className="block">
          <span className="mb-1 block text-[12px] font-semibold text-[var(--color-fg-muted)]">
            נושא
          </span>
          <input
            value={subject}
            onChange={(e) => onSubject(e.target.value)}
            placeholder="נושא ההודעה"
            className="w-full rounded-xl border border-[var(--color-border-soft)] bg-white px-3 py-2 text-[14px] text-[var(--color-fg)] outline-none transition-colors focus:border-[var(--color-primary)]"
          />
        </label>
      )}

      <div>
        <div className="mb-1 flex items-center justify-between">
          <span className="text-[12px] font-semibold text-[var(--color-fg-muted)]">
            {channel === "email" ? "תוכן ההודעה" : "הודעת הוואטסאפ"}
          </span>
          {channel === "email" && (
            <button
              type="button"
              onClick={() => onIsHtml(!isHtml)}
              aria-pressed={isHtml}
              className={[
                "rounded-full border px-3 py-1 text-[11px] font-bold transition-colors",
                isHtml
                  ? "border-[var(--color-primary)] bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
                  : "border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
              ].join(" ")}
            >
              HTML
            </button>
          )}
        </div>
        <textarea
          value={message}
          onChange={(e) => onMessage(e.target.value)}
          rows={10}
          dir={channel === "email" && isHtml ? "ltr" : "rtl"}
          placeholder={
            channel === "email" && isHtml
              ? "<html>…</html>"
              : "כתוב כאן את ההודעה שתישלח לכל הנמענים…"
          }
          className={[
            "w-full resize-y rounded-xl border border-[var(--color-border-soft)] bg-white px-3 py-2 text-[14px] text-[var(--color-fg)] outline-none transition-colors focus:border-[var(--color-primary)]",
            channel === "email" && isHtml ? "font-mono text-[13px]" : "",
          ].join(" ")}
        />
        {channel === "email" && isHtml && (
          <p className="mt-1 text-[12px] text-[var(--color-fg-muted)]">
            מצב HTML — התוכן יישלח כפי שהוא, ללא עיבוד נוסף (§9.3)
          </p>
        )}
      </div>
    </div>
  );

  // Client request (2026-08-17) — see the message as the recipient will.
  // WhatsApp only: an email preview would have to render HTML and is a
  // different problem.
  if (channel !== "whatsapp") return composer;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_260px]">
      {composer}
      <WhatsAppPreview message={message} />
    </div>
  );
}

/**
 * A phone-shaped preview of the outgoing broadcast.
 *
 * Bubble colour, alignment and the timestamp row are copied from the WhatsApp
 * inbox in this app rather than invented, so the preview and the real thread
 * agree with each other.
 */
function WhatsAppPreview({ message }: { message: string }) {
  const body = message.trim();
  const now = new Date().toLocaleTimeString("he-IL", {
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div className="lg:sticky lg:top-2">
      <span className="mb-1 block text-[12px] font-semibold text-[var(--color-fg-muted)]">
        כך ההודעה תיראה
      </span>

      <div className="overflow-hidden rounded-[26px] border-[6px] border-[#111b21] bg-[#111b21] shadow-[0_10px_28px_rgba(15,17,21,0.18)]">
        {/* Header — a generic recipient, since a broadcast has many. */}
        <div className="flex items-center gap-2 bg-[#075E54] px-3 py-2.5 text-white">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/25 text-[12px] font-bold">
            ?
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px] font-semibold">
              איש קשר
            </span>
            <span className="block text-[10.5px] text-white/70">מקוון</span>
          </span>
        </div>

        <div
          className="min-h-[240px] bg-[#ECE5DD] px-2.5 py-3"
          // The faint doodle texture of a real chat, drawn rather than fetched
          // so the preview has no network dependency.
          style={{
            backgroundImage:
              "radial-gradient(rgba(0,0,0,0.045) 1px, transparent 1px)",
            backgroundSize: "14px 14px",
          }}
        >
          {body ? (
            // `justify-start` is the RIGHT edge under RTL, matching how the
            // inbox places our own messages.
            <div className="flex justify-start">
              <div className="max-w-[85%] rounded-2xl rounded-tr-md bg-[#DCF8C6] px-3 py-2 text-[13px] leading-relaxed text-[var(--color-fg)] shadow-[0_1px_1px_rgba(15,17,21,0.10)]">
                <span className="whitespace-pre-wrap break-words">
                  <FormattedMessage text={body} />
                </span>
                <span className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-[#667781]">
                  {now}
                  <BlueTicks />
                </span>
              </div>
            </div>
          ) : (
            <p className="pt-16 text-center text-[12px] text-[#667781]">
              ההודעה תופיע כאן
            </p>
          )}
        </div>
      </div>

      <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--color-fg-muted)]">
        תצוגה מקדימה בלבד. עיצוב טקסט:{" "}
        <span className="font-mono">*מודגש*</span>,{" "}
        <span className="font-mono">_נטוי_</span>,{" "}
        <span className="font-mono">~קו חוצה~</span>
      </p>
    </div>
  );
}

/** Renders WhatsApp's inline markup the way the recipient will see it. */
function FormattedMessage({ text }: { text: string }) {
  return (
    <>
      {parseWhatsAppMarkup(text).map((seg, i) => (
        <span
          key={i}
          className={[
            seg.bold ? "font-bold" : "",
            seg.italic ? "italic" : "",
            seg.strike ? "line-through" : "",
            seg.mono ? "font-mono text-[12px]" : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {seg.text}
        </span>
      ))}
    </>
  );
}

function BlueTicks() {
  return (
    <svg width="15" height="11" viewBox="0 0 16 11" fill="none" aria-hidden="true">
      <path
        d="M1 5.5 4 8.5 9.5 2M6 5.5 9 8.5 14.5 2"
        stroke="#53BDEB"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/* ===========================================================================
 * Step 4 — batch config + warning + ETA + send (§8.5–§8.8)
 * ========================================================================= */

function StepBatchAndSend({
  channel,
  recipientCount,
  batchSize,
  onBatchSize,
  delayMinutes,
  onDelayMinutes,
  batchCount,
  etaMinutes,
  etaFinish,
  sendError,
}: {
  channel: BroadcastChannel;
  recipientCount: number;
  batchSize: number;
  onBatchSize: (v: number) => void;
  delayMinutes: number;
  onDelayMinutes: (v: number) => void;
  batchCount: number;
  etaMinutes: number;
  etaFinish: string;
  sendError: string | null;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-[12px] font-semibold text-[var(--color-fg-muted)]">
            נמענים במנה
          </span>
          <input
            type="number"
            min={1}
            value={batchSize}
            onChange={(e) =>
              onBatchSize(Math.max(1, Number(e.target.value) || 1))
            }
            className="w-full rounded-xl border border-[var(--color-border-soft)] bg-white px-3 py-2 text-[14px] text-[var(--color-fg)] outline-none transition-colors focus:border-[var(--color-primary)]"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[12px] font-semibold text-[var(--color-fg-muted)]">
            השהייה בין מנות (דקות)
          </span>
          <input
            type="number"
            min={0}
            value={delayMinutes}
            onChange={(e) =>
              onDelayMinutes(Math.max(0, Number(e.target.value) || 0))
            }
            className="w-full rounded-xl border border-[var(--color-border-soft)] bg-white px-3 py-2 text-[14px] text-[var(--color-fg)] outline-none transition-colors focus:border-[var(--color-primary)]"
          />
        </label>
      </div>

      {/* §8.7 — unofficial-API warning (WhatsApp only) */}
      {channel === "whatsapp" ? (
        <div className="rounded-xl bg-[#FFF7E5] px-4 py-3 text-[13px] leading-relaxed text-[#92600A]">
          <p className="font-bold">שימו לב — API לא רשמי</p>
          <p>
            השליחה מתבצעת דרך API לא רשמי של וואטסאפ. שליחת כמויות גדולות של
            הודעות מהר מדי עלולה לגרום לחסימת המספר שלך. מומלץ להשתמש במנות
            קטנות ובהשהיות ארוכות בין המנות.
          </p>
        </div>
      ) : (
        <div className="rounded-xl bg-[var(--color-bg-soft)] px-4 py-3 text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
          מומלץ לשלוח במנות מתונות כדי לשמור על מוניטין השליחה של תיבת המייל.
        </div>
      )}

      {/* §8.8 — live ETA */}
      <div className="rounded-xl border border-[var(--color-border-soft)] bg-white px-4 py-3">
        <div className="grid grid-cols-2 gap-2 text-[13px] text-[var(--color-fg)] sm:grid-cols-4">
          <div>
            <p className="text-[12px] text-[var(--color-fg-muted)]">נמענים</p>
            <p className="font-bold">{recipientCount}</p>
          </div>
          <div>
            <p className="text-[12px] text-[var(--color-fg-muted)]">מנות</p>
            <p className="font-bold">{batchCount}</p>
          </div>
          <div>
            <p className="text-[12px] text-[var(--color-fg-muted)]">
              משך משוער
            </p>
            <p className="font-bold">
              {etaMinutes <= 1 ? "כדקה" : `${etaMinutes} דקות`}
            </p>
          </div>
          <div>
            <p className="text-[12px] text-[var(--color-fg-muted)]">
              סיום משוער
            </p>
            <p className="font-bold" dir="ltr">
              {etaFinish}
            </p>
          </div>
        </div>
        <p className="mt-2 text-[12px] text-[var(--color-fg-muted)]">
          משך משוער: {etaMinutes <= 1 ? "פחות מדקה" : `${etaMinutes} דקות`}{" "}
          &middot; סיום משוער בסביבות {etaFinish}
        </p>
      </div>

      {sendError && (
        <p className="rounded-lg bg-[#FFE0E2] px-3 py-2 text-[12px] font-medium text-[var(--color-fg)]">
          {sendError}
        </p>
      )}
    </div>
  );
}

/* ===========================================================================
 * Active broadcast panel (§8.9 / §8.10 / §8.11)
 * ========================================================================= */

function ActiveBroadcastPanel({
  broadcast,
  onStop,
  onNew,
}: {
  broadcast: Broadcast;
  onStop: () => Promise<void>;
  onNew: () => void;
}) {
  const [stopping, setStopping] = React.useState(false);
  const b = broadcast;
  const done = b.sentCount + b.failedCount;
  const pct = b.totalCount > 0 ? Math.round((done / b.totalCount) * 100) : 0;
  const totalBatches = Math.max(1, Math.ceil(b.totalCount / b.batchSize));
  const currentBatch = Math.min(
    totalBatches,
    Math.floor(done / b.batchSize) + 1,
  );
  const remainingBatches = Math.max(0, Math.ceil((b.totalCount - done) / b.batchSize));
  const finishAt =
    b.status === "running"
      ? fmtTime(
          new Date(
            new Date(b.nextBatchAt).getTime() +
              Math.max(0, remainingBatches - 1) * b.batchDelaySeconds * 1000,
          ),
        )
      : null;
  const chip = STATUS_CHIP[b.status];

  return (
    <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
            תפוצת {b.channel === "whatsapp" ? "וואטסאפ" : "אימייל"}
          </h2>
          <span
            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${chip.cls}`}
          >
            {chip.label}
          </span>
        </div>
        {b.status === "running" ? (
          <button
            type="button"
            onClick={async () => {
              setStopping(true);
              await onStop();
              setStopping(false);
            }}
            disabled={stopping}
            className="relative rounded-full bg-[#DC2626] px-5 py-2 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-70"
          >
            <span className={stopping ? "invisible" : ""}>עצירת התפוצה</span>
            <ButtonSpinner loading={stopping} />
          </button>
        ) : (
          <button
            type="button"
            onClick={onNew}
            className="rounded-full bg-[var(--color-primary)] px-5 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)]"
          >
            תפוצה חדשה
          </button>
        )}
      </div>

      {/* Progress bar */}
      <div className="mt-5">
        <div className="h-3 w-full overflow-hidden rounded-full bg-[var(--color-bg-soft)]">
          <div
            className={[
              "h-full rounded-full transition-[width] duration-500",
              b.status === "failed" ? "bg-[#DC2626]" : "bg-[var(--color-primary)]",
            ].join(" ")}
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[13px] text-[var(--color-fg)]">
          <span className="font-semibold">
            {b.sentCount} מתוך {b.totalCount} הודעות נשלחו
          </span>
          <span className="text-[var(--color-fg-muted)]">
            מנה {currentBatch} מתוך {totalBatches}
          </span>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px] text-[var(--color-fg-muted)]">
        {finishAt && <span>סיום משוער בסביבות {finishAt}</span>}
        {b.failedCount > 0 && (
          <span className="font-semibold text-[#B3261E]">
            {b.failedCount} שליחות נכשלו
          </span>
        )}
        {b.lastError && b.status === "failed" && (
          <span className="text-[#B3261E]">{b.lastError}</span>
        )}
        {b.completedAt && <span>הסתיימה: {fmtDateTime(b.completedAt)}</span>}
      </div>

      {b.status === "running" && (
        <p className="mt-4 rounded-lg bg-[var(--color-bg-soft)] px-3 py-2 text-[12px] text-[var(--color-fg-muted)]">
          {RUNNING_MSG}
        </p>
      )}
    </div>
  );
}

/* ===========================================================================
 * History
 * ========================================================================= */

/**
 * Client request (2026-08-17): "can you make the history visible? I want an eye
 * icon so I can see the msg that I sent + option to rename title".
 *
 * The history row used to show only the channel, the date and the counts, so a
 * list of WhatsApp broadcasts was indistinguishable row to row — you could see
 * that you sent something, never what. Everything needed to answer that was
 * already loaded with the list (`message`, `recipients`); it just was not
 * rendered anywhere.
 */
/** Spec 8 §18 — recipient rows mounted per scroll step. */
const RECIPIENT_STEP = 150;

/** Matches the shape `useToast` exposes. */
type ShowToast = (arg: string | { message: string; variant?: "error" }) => void;

function BroadcastHistory({
  broadcasts,
  onRenamed,
  showToast,
}: {
  broadcasts: Broadcast[];
  onRenamed: (id: string, title: string) => void;
  showToast: ShowToast;
}) {
  const [viewing, setViewing] = React.useState<Broadcast | null>(null);
  const [renaming, setRenaming] = React.useState<Broadcast | null>(null);

  return (
    <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white">
      <h3 className="border-b border-[var(--color-border-soft)] px-6 py-4 text-[15px] font-bold text-[var(--color-fg)]">
        תפוצות אחרונות
      </h3>
      <div>
        {broadcasts.map((b) => {
          const chip = STATUS_CHIP[b.status];
          return (
            <div
              key={b.id}
              className="flex flex-wrap items-center gap-3 border-b border-[var(--color-border-soft)] px-6 py-3 last:border-b-0"
            >
              <span className="w-20 shrink-0 text-[13px] font-semibold text-[var(--color-fg)]">
                {b.channel === "whatsapp" ? "וואטסאפ" : "אימייל"}
              </span>

              {/* The title, when one has been given. Falling back to the first
                  words of the message keeps every row identifiable even before
                  anyone renames anything — which is the actual complaint. */}
              <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--color-fg)]">
                {b.subject.trim() || messagePreview(b.message)}
              </span>

              <span className="shrink-0 text-[13px] text-[var(--color-fg-muted)]">
                {fmtDateTime(b.createdAt)}
              </span>
              <span className="shrink-0 text-[13px] text-[var(--color-fg)]">
                {b.sentCount}/{b.totalCount} נשלחו
              </span>
              {b.failedCount > 0 && (
                <span className="shrink-0 text-[12px] font-semibold text-[#B3261E]">
                  {b.failedCount} נכשלו
                </span>
              )}
              <span
                className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${chip.cls}`}
              >
                {chip.label}
              </span>

              <span className="flex shrink-0 items-center gap-1">
                <IconAction
                  label="צפייה בהודעה"
                  onClick={() => setViewing(b)}
                >
                  <EyeIcon size={16} />
                </IconAction>
                <IconAction label="שינוי שם" onClick={() => setRenaming(b)}>
                  <RenameGlyph />
                </IconAction>
              </span>
            </div>
          );
        })}
      </div>

      {viewing && (
        <BroadcastDetailDialog
          broadcast={viewing}
          onClose={() => setViewing(null)}
        />
      )}
      {renaming && (
        <RenameBroadcastDialog
          broadcast={renaming}
          onClose={() => setRenaming(null)}
          onRenamed={onRenamed}
          showToast={showToast}
        />
      )}
    </div>
  );
}

/** First line of the message, trimmed — a stand-in title for unnamed sends. */
function messagePreview(message: string): string {
  const line = message.trim().split("\n")[0]?.trim() ?? "";
  if (!line) return "ללא תוכן";
  return line.length > 60 ? `${line.slice(0, 60)}…` : line;
}

function IconAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="grid h-8 w-8 place-items-center rounded-lg text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
    >
      {children}
    </button>
  );
}

function PlusGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/** Name-only dialog for saving the current recipient selection as a group. */
function NewGroupDialog({
  count,
  busy,
  onCreate,
  onClose,
}: {
  count: number;
  busy: boolean;
  onCreate: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = React.useState("");
  const trimmed = name.trim();

  return (
    <DialogShell title="קבוצה חדשה" onClose={onClose}>
      <Field
        label="שם הקבוצה"
        hint={`${count} הנמענים שנבחרו יישמרו בקבוצה.`}
      >
        <input
          autoFocus
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && trimmed && !busy) onCreate(trimmed);
          }}
          placeholder="לדוגמה: לקוחות תל אביב"
          className="h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-3 text-[13.5px] text-[var(--color-fg)] outline-none transition-colors focus:border-[var(--color-primary)]"
        />
      </Field>
      <div className="mt-5 flex justify-start gap-2">
        <button
          type="button"
          onClick={() => onCreate(trimmed)}
          disabled={!trimmed || busy}
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-[13px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          <ButtonSpinner loading={busy} />
          יצירה
        </button>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="h-10 rounded-xl border border-[var(--color-border)] px-4 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
        >
          ביטול
        </button>
      </div>
    </DialogShell>
  );
}

function RenameGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

/** §— the "eye": exactly what went out, and to whom. */
function BroadcastDetailDialog({
  broadcast: b,
  onClose,
}: {
  broadcast: Broadcast;
  onClose: () => void;
}) {
  const chip = STATUS_CHIP[b.status];
  return (
    <DialogShell title={b.subject.trim() || "פרטי התפוצה"} onClose={onClose}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-[var(--color-fg-muted)]">
          <span
            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${chip.cls}`}
          >
            {chip.label}
          </span>
          <span>{b.channel === "whatsapp" ? "וואטסאפ" : "אימייל"}</span>
          <span>·</span>
          <span>{fmtDateTime(b.createdAt)}</span>
          <span>·</span>
          <span>
            {b.sentCount}/{b.totalCount} נשלחו
          </span>
          {b.failedCount > 0 && (
            <span className="font-semibold text-[#B3261E]">
              {b.failedCount} נכשלו
            </span>
          )}
        </div>

        {b.channel === "email" && b.subject.trim() && (
          <Field label="נושא">
            <p className="text-[13.5px] text-[var(--color-fg)]">{b.subject}</p>
          </Field>
        )}

        <Field label="ההודעה שנשלחה">
          {/* `whitespace-pre-wrap` so the message reads exactly as it was sent —
              line breaks are meaningful in a WhatsApp broadcast. */}
          <p className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-[var(--color-bg-soft)] px-3 py-2.5 text-[13.5px] leading-relaxed text-[var(--color-fg)]">
            {b.message.trim() || "—"}
          </p>
        </Field>

        <Field label={`נמענים (${b.recipients.length})`}>
          <ul className="max-h-48 space-y-1 overflow-y-auto rounded-xl bg-[var(--color-bg-soft)] px-3 py-2.5">
            {b.recipients.length === 0 && (
              <li className="text-[13px] text-[var(--color-fg-muted)]">
                לא נשמרה רשימת נמענים.
              </li>
            )}
            {b.recipients.map((r) => (
              <li
                key={r.id}
                className="flex items-center justify-between gap-3 text-[13px]"
              >
                <span className="truncate text-[var(--color-fg)]">
                  {r.name || "—"}
                </span>
                <span
                  dir="ltr"
                  className="shrink-0 font-mono text-[12px] text-[var(--color-fg-muted)]"
                >
                  {b.channel === "whatsapp" ? r.phone : r.email}
                </span>
              </li>
            ))}
          </ul>
        </Field>

        {b.lastError && (
          <Field label="שגיאה אחרונה">
            <p className="rounded-xl bg-[#fdeaea] px-3 py-2 text-[13px] text-[#b42318]">
              {b.lastError}
            </p>
          </Field>
        )}
      </div>
    </DialogShell>
  );
}

function RenameBroadcastDialog({
  broadcast: b,
  onClose,
  onRenamed,
  showToast,
}: {
  broadcast: Broadcast;
  onClose: () => void;
  onRenamed: (id: string, title: string) => void;
  showToast: ShowToast;
}) {
  const [title, setTitle] = React.useState(b.subject);
  const [busy, setBusy] = React.useState(false);

  const save = async () => {
    setBusy(true);
    const next = title.trim().slice(0, BROADCAST_TITLE_MAX);
    const res = await renameBroadcastAction(b.id, next);
    setBusy(false);
    if (res.error) {
      showToast({ message: res.error, variant: "error" });
      return;
    }
    // Update in place rather than refetching the whole history for one field.
    onRenamed(b.id, next);
    showToast("השם עודכן");
    onClose();
  };

  return (
    <DialogShell title="שינוי שם התפוצה" onClose={onClose}>
      <Field label="שם" hint={`עד ${BROADCAST_TITLE_MAX} תווים. גלוי לך בלבד.`}>
        <input
          autoFocus
          value={title}
          maxLength={BROADCAST_TITLE_MAX}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !busy) void save();
          }}
          placeholder={messagePreview(b.message)}
          className="h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-3 text-[13.5px] text-[var(--color-fg)] outline-none transition-colors focus:border-[var(--color-primary)]"
        />
      </Field>
      <div className="mt-5 flex justify-start gap-2">
        <button
          type="button"
          onClick={save}
          disabled={busy}
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-[13px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          <ButtonSpinner loading={busy} />
          שמירה
        </button>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="h-10 rounded-xl border border-[var(--color-border)] px-4 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
        >
          ביטול
        </button>
      </div>
    </DialogShell>
  );
}

/** Shared chrome for the two history dialogs. */
function DialogShell({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        dir="rtl"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card max-h-[85vh] w-[min(560px,100%)] overflow-y-auto rounded-2xl bg-white p-5 shadow-[0_12px_32px_rgba(15,17,21,0.16)]"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <h3 className="text-[15px] font-bold text-[var(--color-fg)]">
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגירה"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <span className="mb-1.5 block text-[12.5px] font-semibold text-[var(--color-fg-muted)]">
        {label}
      </span>
      {children}
      {hint && (
        <span className="mt-1 block text-[11.5px] text-[var(--color-fg-muted)]">
          {hint}
        </span>
      )}
    </div>
  );
}
