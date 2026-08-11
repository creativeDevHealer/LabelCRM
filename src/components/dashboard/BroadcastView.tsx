"use client";

import * as React from "react";
import { ButtonSpinner } from "@/components/ui/Spinner";
import { Skeleton } from "@/components/ui/Skeleton";
import { Toast, Toaster, useToast } from "@/components/ui/Toast";
import { Dropdown } from "@/components/ui/Dropdown";
import { CheckBox } from "@/components/ui/Checkbox";
import { WahaConnectPanel } from "@/components/dashboard/WahaConnectPanel";
import type { Broadcast, BroadcastChannel } from "@/lib/db/broadcasts";
import {
  whatsAppStatusAction,
  listBroadcastContactsAction,
  createBroadcastAction,
  getRunningBroadcastAction,
  getBroadcastStatusAction,
  listBroadcastsAction,
  stopBroadcastAction,
  type WhatsAppStatus,
  type BroadcastContact,
} from "@/app/dashboard/broadcast/actions";
import {
  listContactGroupsAction,
  listContactStatusesAction,
  resolveGroupContactsAction,
} from "@/app/dashboard/contacts/group-actions";
import type { ContactGroup } from "@/lib/db/contact-groups-types";
import { CONTACT_TYPES } from "@/lib/db/contact-types";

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
      const [status, list, runningWa, runningEmail, past, grps, statuses] =
        await Promise.all([
          whatsAppStatusAction(),
          listBroadcastContactsAction(),
          getRunningBroadcastAction("whatsapp"),
          getRunningBroadcastAction("email"),
          listBroadcastsAction(),
          listContactGroupsAction(),
          listContactStatusesAction(),
        ]);
      if (cancelled) return;
      setWa(status);
      setContacts(list);
      setHistory(past);
      setGroups(grps);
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

  const filteredContacts = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return contacts.filter((c) => {
      if (typeFilter && c.type !== typeFilter) return false;
      if (statusFilter && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q)
      );
    });
  }, [contacts, search, typeFilter, statusFilter]);

  const eligibleFiltered = filteredContacts.filter(isEligible);
  const skippedCount = contacts.length - contacts.filter(isEligible).length;

  const selectedContacts = contacts.filter(
    (c) => selected.has(c.id) && isEligible(c),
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

  // Pull a whole group/segment into the selection. Membership is resolved
  // server-side (static list or dynamic rule), then filtered to recipients
  // eligible for the current channel (phone / email present).
  async function selectGroup(groupId: string) {
    if (!groupId || !channel) return;
    setGroupBusy(true);
    const members = await resolveGroupContactsAction(groupId);
    setGroupBusy(false);
    const eligibleIds = members
      .filter((m) => (channel === "whatsapp" ? m.phone.trim() : m.email.trim()))
      .map((m) => m.id);
    const group = groups.find((g) => g.id === groupId);
    if (eligibleIds.length === 0) {
      showToast({
        message: `אין נמענים כשירים בקבוצה${group ? ` "${group.name}"` : ""}`,
        variant: "error",
      });
      return;
    }
    setSelected((prev) => new Set([...prev, ...eligibleIds]));
    showToast(
      `נוספו ${eligibleIds.length} נמענים${group ? ` מהקבוצה "${group.name}"` : ""}`,
    );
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
              <div className="flex items-center gap-1 border-b border-[var(--color-border-soft)] px-4 py-4 sm:gap-2 sm:px-6">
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
                    onSelectGroup={selectGroup}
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
                  <div className="flex items-center gap-3">
                    {bypassingConnection && (
                      <span className="rounded-full bg-[#FFF7E5] px-2.5 py-1 text-[11px] font-semibold text-[#92600A]">
                        מצב בדיקות — ללא חיבור
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setStep((s) => (s + 1) as Step)}
                      disabled={!canContinue}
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
            <BroadcastHistory broadcasts={history} />
          )}
        </div>
      </div>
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
          title="WhatsApp"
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
          <WahaConnectPanel heading="חיבור WhatsApp" />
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
  onSelectGroup,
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
  onSelectGroup: (groupId: string) => void;
  groupBusy: boolean;
  selectedCount: number;
  skippedCount: number;
}) {
  const eligibleCount = contacts.filter(isEligible).length;
  // "Select all" needs three states, not two: an empty box when nothing in the
  // current filter is picked, a tick when everything is, and a dash in between.
  // Without the middle state the header box silently lies about a partial
  // selection — the single most common state in this picker.
  const someSelected = contacts.some((c) => isEligible(c) && selected.has(c.id));
  const filtersActive = Boolean(typeFilter || statusFilter);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[14px] text-[var(--color-fg-muted)]">
          בחר קבוצה, סנן לפי סוג/סטטוס, או בחר אנשי קשר ידנית
        </p>
        <SearchField value={search} onChange={onSearch} />
      </div>

      {/* Segment controls — a whole group in one action, plus type/status
          filters that scope the "select all" below.
          These were native <select> elements, which rendered the browser's own
          chevron on the wrong side under RTL and ignored the app's form
          styling entirely. `Dropdown` is the same control the contacts,
          documents and settings screens already use. */}
      <div className="flex flex-wrap items-center gap-2">
        {/* `Dropdown`'s trigger is `w-full`, so each one is boxed to a fixed
            width — otherwise they stretch to the row and the filter bar
            becomes three full-width slabs. */}
        <div className="w-[190px] shrink-0">
          <Dropdown
            size="sm"
            ariaLabel="הוסף קבוצה לבחירה"
            // Always renders the placeholder: picking a group is an ACTION (it
            // adds that group's contacts to the selection) rather than a value
            // this control holds, so it resets itself every time.
            value=""
            onChange={(v) => v && onSelectGroup(v)}
            disabled={groupBusy || groups.length === 0}
            placeholder={
              groupBusy
                ? "טוען קבוצה…"
                : groups.length === 0
                  ? "אין קבוצות שמורות"
                  : "הוסף קבוצה"
            }
            options={groups.map((g) => ({
              value: g.id,
              label: g.name,
              hint: String(g.memberCount),
            }))}
          />
        </div>

        <div className="w-[150px] shrink-0">
          <Dropdown
            size="sm"
            ariaLabel="סנן לפי סוג"
            value={typeFilter}
            onChange={onTypeFilter}
            options={[
              { value: "", label: "כל הסוגים" },
              ...CONTACT_TYPES.map((t) => ({ value: t.value, label: t.label })),
            ]}
          />
        </div>

        <div className="w-[150px] shrink-0">
          <Dropdown
            size="sm"
            ariaLabel="סנן לפי סטטוס"
            value={statusFilter}
            onChange={onStatusFilter}
            options={[
              { value: "", label: "כל הסטטוסים" },
              ...statusOptions.map((s) => ({ value: s, label: s })),
            ]}
          />
        </div>

        {filtersActive && (
          <button
            type="button"
            onClick={() => {
              onTypeFilter("");
              onStatusFilter("");
            }}
            className="rounded-full px-3 py-1.5 text-[12px] font-medium text-[var(--color-primary-accessible)] transition-colors hover:bg-[var(--color-primary-bg)]"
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

        <div className="scrollbar-modern max-h-[340px] overflow-y-auto">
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
            contacts.map((c) => {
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
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[14px] text-[var(--color-fg)]">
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
  return (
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
            השליחה מתבצעת דרך API לא רשמי של WhatsApp. שליחת כמויות גדולות של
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
            תפוצת {b.channel === "whatsapp" ? "WhatsApp" : "אימייל"}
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

function BroadcastHistory({ broadcasts }: { broadcasts: Broadcast[] }) {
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
              <span className="w-20 text-[13px] font-semibold text-[var(--color-fg)]">
                {b.channel === "whatsapp" ? "וואטסאפ" : "אימייל"}
              </span>
              <span className="text-[13px] text-[var(--color-fg-muted)]">
                {fmtDateTime(b.createdAt)}
              </span>
              <span className="flex-1" />
              <span className="text-[13px] text-[var(--color-fg)]">
                {b.sentCount}/{b.totalCount} נשלחו
              </span>
              {b.failedCount > 0 && (
                <span className="text-[12px] font-semibold text-[#B3261E]">
                  {b.failedCount} נכשלו
                </span>
              )}
              <span
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${chip.cls}`}
              >
                {chip.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
