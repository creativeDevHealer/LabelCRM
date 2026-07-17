"use client";

/* eslint-disable @next/next/no-img-element */

import * as React from "react";
import { ButtonSpinner, Spinner } from "@/components/ui/Spinner";
import { Skeleton } from "@/components/ui/Skeleton";
import { Toast, Toaster, useToast } from "@/components/ui/Toast";
import type { Broadcast, BroadcastChannel } from "@/lib/db/broadcasts";
import {
  saveWhatsAppCredentialsAction,
  connectWhatsAppAction,
  whatsAppStatusAction,
  disconnectWhatsAppAction,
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
 *   Step 1 — channel choice (§8.2) + connect panels (§8.1 Green API / Gmail)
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
  const [instanceId, setInstanceId] = React.useState("");
  const [apiToken, setApiToken] = React.useState("");
  const [savingCreds, setSavingCreds] = React.useState(false);
  const [credsError, setCredsError] = React.useState<string | null>(null);

  // Lee §1 — one-click partner connect: true from the button click until the
  // QR arrives (fresh instances boot for ~10-30s), bounded by a ~90s timeout.
  const [connectingWa, setConnectingWa] = React.useState(false);
  const [connectError, setConnectError] = React.useState<string | null>(null);
  const connectStartedAt = React.useRef<number | null>(null);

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
    step === 1 &&
    channel === "whatsapp" &&
    !!wa?.configured &&
    wa.state !== "authorized";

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

  // Lee §1 — resolve the "מכין את החיבור" phase: stop once the QR is ready
  // (or the scan already completed), or give up after ~90s of polling.
  React.useEffect(() => {
    if (!connectingWa || !wa) return;
    if (wa.state === "authorized" || (wa.state === "notAuthorized" && wa.qr)) {
      setConnectingWa(false);
      connectStartedAt.current = null;
      return;
    }
    if (
      connectStartedAt.current !== null &&
      Date.now() - connectStartedAt.current > 90_000
    ) {
      setConnectingWa(false);
      connectStartedAt.current = null;
      setConnectError("הכנת החיבור מתעכבת — נסה שוב בעוד רגע");
    }
  }, [connectingWa, wa]);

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
    c === "whatsapp" ? wa?.state === "authorized" : gmailConnected;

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

  async function saveCreds() {
    setCredsError(null);
    setSavingCreds(true);
    const res = await saveWhatsAppCredentialsAction({ instanceId, apiToken });
    setSavingCreds(false);
    if (res.error) {
      setCredsError(res.error);
      return;
    }
    if (res.status) setWa(res.status);
  }

  // Lee §1 — one-click connect (partner mode): mint the instance server-side,
  // then let the 4s status poll surface the QR once the instance boots.
  async function connectWa() {
    setConnectError(null);
    setConnectingWa(true);
    connectStartedAt.current = Date.now();
    const res = await connectWhatsAppAction();
    if (res.error) {
      setConnectingWa(false);
      connectStartedAt.current = null;
      setConnectError(res.error);
      return;
    }
    if (res.status) setWa(res.status);
  }

  async function disconnectWa() {
    const res = await disconnectWhatsAppAction();
    if (res.error) {
      showToast({ message: res.error, variant: "error" });
      return;
    }
    setWa((prev) => ({
      configured: false,
      state: "disconnected",
      qr: null,
      partnerMode: prev?.partnerMode ?? false,
    }));
    setInstanceId("");
    setApiToken("");
    setConnectingWa(false);
    setConnectError(null);
    connectStartedAt.current = null;
    showToast("חיבור ה-WhatsApp נותק");
  }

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
              <div className="flex flex-wrap items-center gap-2 border-b border-[var(--color-border-soft)] px-4 py-4 sm:px-6">
                {STEPS.map((s, i) => (
                  <React.Fragment key={s.n}>
                    {i > 0 && (
                      <span className="h-px w-6 bg-[var(--color-border-soft)]" />
                    )}
                    <div className="flex items-center gap-2">
                      <span
                        className={[
                          "grid h-7 w-7 place-items-center rounded-full text-[13px] font-semibold",
                          step === s.n
                            ? "bg-[var(--color-primary)] text-white"
                            : step > s.n
                              ? "bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
                              : "bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)]",
                        ].join(" ")}
                      >
                        {s.n}
                      </span>
                      <span
                        className={[
                          "text-[13px] font-medium",
                          step === s.n
                            ? "text-[var(--color-fg)]"
                            : "text-[var(--color-fg-muted)]",
                        ].join(" ")}
                      >
                        {s.label}
                      </span>
                    </div>
                  </React.Fragment>
                ))}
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
                    instanceId={instanceId}
                    apiToken={apiToken}
                    onInstanceId={setInstanceId}
                    onApiToken={setApiToken}
                    savingCreds={savingCreds}
                    credsError={credsError}
                    onSaveCreds={saveCreds}
                    onDisconnectWa={disconnectWa}
                    connectingWa={connectingWa}
                    connectError={connectError}
                    onConnectWa={connectWa}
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
                  className="rounded-full border border-[var(--color-border-soft)] bg-white px-4 py-2 text-[13px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-white disabled:invisible"
                >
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
                      className="rounded-full bg-[var(--color-primary)] px-5 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      המשך
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={send}
                    disabled={sending}
                    className="relative rounded-full bg-[var(--color-primary)] px-6 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:cursor-not-allowed disabled:opacity-70"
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
  instanceId,
  apiToken,
  onInstanceId,
  onApiToken,
  savingCreds,
  credsError,
  onSaveCreds,
  onDisconnectWa,
  connectingWa,
  connectError,
  onConnectWa,
}: {
  channel: BroadcastChannel | null;
  onSelect: (c: BroadcastChannel) => void;
  wa: WhatsAppStatus | null;
  gmailConnected: boolean;
  gmailEmail: string;
  runningByChannel: Partial<Record<BroadcastChannel, Broadcast>>;
  instanceId: string;
  apiToken: string;
  onInstanceId: (v: string) => void;
  onApiToken: (v: string) => void;
  savingCreds: boolean;
  credsError: string | null;
  onSaveCreds: () => void;
  onDisconnectWa: () => void;
  connectingWa: boolean;
  connectError: string | null;
  onConnectWa: () => void;
}) {
  const waConnected = wa?.state === "authorized";

  return (
    <div className="flex flex-col gap-5">
      <p className="text-[14px] text-[var(--color-fg-muted)]">
        באיזה ערוץ לשלוח את התפוצה?
      </p>

      {/* §8.2 — two large channel cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <ChannelCard
          title="WhatsApp"
          subtitle="שליחת הודעות וואטסאפ דרך Green API"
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

      {/* §8.1 — WhatsApp (Green API) connect panel */}
      {channel === "whatsapp" && !waConnected && (
        <div className="rounded-2xl border border-[var(--color-border-soft)] bg-[var(--color-bg-soft)] p-5">
          <h3 className="text-[15px] font-bold text-[var(--color-fg)]">
            חיבור WhatsApp
          </h3>

          {/* Lee §1 — partner mode: one-click connect instead of manual
              Instance ID / API Token credentials. */}
          {wa?.partnerMode ? (
            wa.state === "notAuthorized" && wa.qr ? (
              <div className="mt-3 flex flex-col items-center gap-3 text-center">
                <p className="text-[13px] text-[var(--color-fg-muted)]">
                  סרוק עם WhatsApp בטלפון: הגדרות ← מכשירים מקושרים ← קישור
                  מכשיר
                </p>
                <img
                  src={`data:image/png;base64,${wa.qr}`}
                  alt="WhatsApp QR"
                  className="h-56 w-56 rounded-xl border border-[var(--color-border-soft)] bg-white p-2"
                />
                <p className="text-[12px] text-[var(--color-fg-muted)]">
                  ממתין לסריקה… הסטטוס מתעדכן אוטומטית
                </p>
                <button
                  type="button"
                  onClick={onDisconnectWa}
                  className="text-[12px] font-semibold text-[var(--color-fg-muted)] underline hover:text-[var(--color-fg)]"
                >
                  ביטול והתחלה מחדש
                </button>
              </div>
            ) : connectingWa ||
              (wa.configured && wa.state !== "blocked") ? (
              <div className="mt-3 flex flex-col items-center gap-3 py-4 text-center">
                <Spinner size={24} label="מכין את החיבור" />
                <p className="text-[14px] font-semibold text-[var(--color-fg)]">
                  מכין את החיבור...
                </p>
                <p className="text-[12px] text-[var(--color-fg-muted)]">
                  יצירת החיבור עשויה לקחת עד כדקה — קוד ה-QR יופיע כאן
                  אוטומטית
                </p>
              </div>
            ) : (
              <div className="mt-3 flex flex-col gap-3">
                <p className="text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
                  לחיצה אחת יוצרת את החיבור — לאחר מכן פשוט סרוק קוד QR
                  מהטלפון.
                </p>
                {wa.state === "blocked" && (
                  <p className="rounded-lg bg-[#FFE0E2] px-3 py-2 text-[12px] font-medium text-[var(--color-fg)]">
                    החיבור הקודם נחסם ב-Green API — נתק ונסה להתחבר מחדש.
                  </p>
                )}
                {connectError && (
                  <p className="rounded-lg bg-[#FFE0E2] px-3 py-2 text-[12px] font-medium text-[var(--color-fg)]">
                    {connectError}
                  </p>
                )}
                <button
                  type="button"
                  onClick={onConnectWa}
                  className="w-full rounded-xl bg-[var(--color-primary)] px-6 py-3 text-[15px] font-bold text-white transition-colors hover:bg-[var(--color-primary-strong)]"
                >
                  חיבור WhatsApp
                </button>
                {wa.configured && (
                  <button
                    type="button"
                    onClick={onDisconnectWa}
                    className="self-center text-[12px] font-semibold text-[var(--color-fg-muted)] underline hover:text-[var(--color-fg)]"
                  >
                    ניתוק החיבור הקיים
                  </button>
                )}
              </div>
            )
          ) : !wa?.configured ||
          wa.state === "disconnected" ||
          wa.state === "blocked" ||
          wa.state === "unknown" ? (
            <div className="mt-3 flex flex-col gap-3">
              <p className="text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
                יש להזין את פרטי המופע (Instance) מחשבון{" "}
                <a
                  href="https://green-api.com"
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold text-[var(--color-primary)] underline"
                >
                  green-api.com
                </a>
                . לאחר השמירה יוצג קוד QR לסריקה מאפליקציית WhatsApp.
              </p>
              {wa?.configured && wa.state === "blocked" && (
                <p className="rounded-lg bg-[#FFE0E2] px-3 py-2 text-[12px] font-medium text-[var(--color-fg)]">
                  המופע חסום ב-Green API — בדוק את החשבון או הזן פרטים חדשים.
                </p>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-[12px] font-semibold text-[var(--color-fg-muted)]">
                    Instance ID
                  </span>
                  <input
                    value={instanceId}
                    onChange={(e) => onInstanceId(e.target.value)}
                    dir="ltr"
                    placeholder="1101123456"
                    className="w-full rounded-xl border border-[var(--color-border-soft)] bg-white px-3 py-2 text-[14px] text-[var(--color-fg)] outline-none transition-colors focus:border-[var(--color-primary)]"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[12px] font-semibold text-[var(--color-fg-muted)]">
                    API Token
                  </span>
                  <input
                    value={apiToken}
                    onChange={(e) => onApiToken(e.target.value)}
                    dir="ltr"
                    type="password"
                    placeholder="••••••••••••"
                    className="w-full rounded-xl border border-[var(--color-border-soft)] bg-white px-3 py-2 text-[14px] text-[var(--color-fg)] outline-none transition-colors focus:border-[var(--color-primary)]"
                  />
                </label>
              </div>
              {credsError && (
                <p className="rounded-lg bg-[#FFE0E2] px-3 py-2 text-[12px] font-medium text-[var(--color-fg)]">
                  {credsError}
                </p>
              )}
              <div>
                <button
                  type="button"
                  onClick={onSaveCreds}
                  disabled={savingCreds}
                  className="relative rounded-full bg-[var(--color-primary)] px-5 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:cursor-not-allowed disabled:opacity-70"
                >
                  <span className={savingCreds ? "invisible" : ""}>
                    שמירה והתחברות
                  </span>
                  <ButtonSpinner loading={savingCreds} />
                </button>
              </div>
              <p className="text-[12px] text-[var(--color-fg-muted)]">
                חיבור בלחיצה אחת (ללא הזנת פרטים) זמין עם חשבון שותף של Green
                API.
              </p>
            </div>
          ) : (
            /* configured, waiting for scan / starting */
            <div className="mt-3 flex flex-col items-center gap-3 text-center">
              {wa.state === "notAuthorized" && wa.qr ? (
                <>
                  <p className="text-[13px] text-[var(--color-fg-muted)]">
                    סרוק את הקוד מאפליקציית WhatsApp: הגדרות ← מכשירים מקושרים
                    ← קישור מכשיר
                  </p>
                  <img
                    src={`data:image/png;base64,${wa.qr}`}
                    alt="WhatsApp QR"
                    className="h-56 w-56 rounded-xl border border-[var(--color-border-soft)] bg-white p-2"
                  />
                  <p className="text-[12px] text-[var(--color-fg-muted)]">
                    ממתין לסריקה… הסטטוס מתעדכן אוטומטית
                  </p>
                </>
              ) : (
                <p className="text-[13px] text-[var(--color-fg-muted)]">
                  המופע מופעל… ממתין לחיבור
                </p>
              )}
              <button
                type="button"
                onClick={onDisconnectWa}
                className="text-[12px] font-semibold text-[var(--color-fg-muted)] underline hover:text-[var(--color-fg)]"
              >
                ניתוק והזנת פרטים אחרים
              </button>
            </div>
          )}
        </div>
      )}

      {/* WhatsApp connected — clear indicator + disconnect */}
      {channel === "whatsapp" && waConnected && (
        <div className="flex items-center justify-between rounded-2xl border border-[var(--color-border-soft)] bg-[#F0FDF4] px-5 py-4">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-[#16A34A]" />
            <span className="text-[14px] font-semibold text-[#166534]">
              WhatsApp מחובר ומוכן לשליחה
            </span>
          </div>
          <button
            type="button"
            onClick={onDisconnectWa}
            className="rounded-full border border-[var(--color-border-soft)] bg-white px-4 py-1.5 text-[12px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            ניתוק
          </button>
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

const SELECT_CLS =
  "rounded-xl border border-[var(--color-border-soft)] bg-white px-3 py-2 text-[13px] text-[var(--color-fg)] outline-none transition-colors focus:border-[var(--color-primary)]";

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
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[14px] text-[var(--color-fg-muted)]">
          בחר קבוצה, סנן לפי סוג/סטטוס, או בחר אנשי קשר ידנית
        </p>
        <input
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="חיפוש לפי שם, טלפון או אימייל…"
          className="w-64 rounded-xl border border-[var(--color-border-soft)] bg-white px-3 py-2 text-[13px] text-[var(--color-fg)] outline-none transition-colors focus:border-[var(--color-primary)]"
        />
      </div>

      {/* Segment controls — a whole group in one action, plus type/status
          filters that scope the "select all" below. */}
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="בחר קבוצה"
          value=""
          disabled={groupBusy || groups.length === 0}
          onChange={(e) => {
            if (e.target.value) onSelectGroup(e.target.value);
            e.target.value = "";
          }}
          className={SELECT_CLS}
        >
          <option value="">
            {groupBusy
              ? "טוען קבוצה…"
              : groups.length === 0
                ? "אין קבוצות שמורות"
                : "➕ הוסף קבוצה לבחירה…"}
          </option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name} ({g.memberCount})
            </option>
          ))}
        </select>

        <select
          aria-label="סנן לפי סוג"
          value={typeFilter}
          onChange={(e) => onTypeFilter(e.target.value)}
          className={SELECT_CLS}
        >
          <option value="">כל הסוגים</option>
          {CONTACT_TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>

        <select
          aria-label="סנן לפי סטטוס"
          value={statusFilter}
          onChange={(e) => onStatusFilter(e.target.value)}
          className={SELECT_CLS}
        >
          <option value="">כל הסטטוסים</option>
          {statusOptions.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        {(typeFilter || statusFilter) && (
          <button
            type="button"
            onClick={() => {
              onTypeFilter("");
              onStatusFilter("");
            }}
            className="rounded-full px-3 py-1.5 text-[12px] font-medium text-[var(--color-primary)] hover:underline"
          >
            נקה סינון
          </button>
        )}
      </div>

      <div className="overflow-hidden rounded-xl border border-[var(--color-border-soft)]">
        <label className="flex cursor-pointer items-center gap-3 border-b border-[var(--color-border-soft)] bg-[var(--color-bg-soft)] px-4 py-2.5">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={onToggleAll}
            className="h-4 w-4 accent-[var(--color-primary)]"
          />
          <span className="text-[13px] font-semibold text-[var(--color-fg)]">
            בחירת כולם
          </span>
        </label>

        <div className="scrollbar-modern max-h-[340px] overflow-y-auto">
          {contacts.length === 0 ? (
            <p className="px-4 py-8 text-center text-[13px] text-[var(--color-fg-muted)]">
              לא נמצאו אנשי קשר
            </p>
          ) : (
            contacts.map((c) => {
              const eligible = isEligible(c);
              const handle = channel === "whatsapp" ? c.phone : c.email;
              return (
                <label
                  key={c.id}
                  className={[
                    "flex items-center gap-3 border-b border-[var(--color-border-soft)] px-4 py-2.5 last:border-b-0",
                    eligible
                      ? "cursor-pointer hover:bg-[var(--color-bg-soft)]"
                      : "cursor-not-allowed opacity-45",
                  ].join(" ")}
                >
                  <input
                    type="checkbox"
                    disabled={!eligible}
                    checked={eligible && selected.has(c.id)}
                    onChange={() => onToggle(c.id)}
                    className="h-4 w-4 accent-[var(--color-primary)]"
                  />
                  <span className="min-w-0 flex-1 truncate text-[14px] text-[var(--color-fg)]">
                    {c.name}
                  </span>
                  <span
                    dir="ltr"
                    className="shrink-0 text-[12px] text-[var(--color-fg-muted)]"
                  >
                    {eligible
                      ? handle
                      : channel === "whatsapp"
                        ? "ללא טלפון"
                        : "ללא אימייל"}
                  </span>
                </label>
              );
            })
          )}
        </div>
      </div>

      <div className="flex items-center justify-between">
        <p className="text-[14px] font-semibold text-[var(--color-fg)]">
          נבחרו {selectedCount} אנשי קשר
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
