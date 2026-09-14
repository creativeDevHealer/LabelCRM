"use client";

import * as React from "react";
import {
  analyzeLeadWebhookSampleAction,
  approveLeadWebhookMappingAction,
  createLeadWebhookAction,
  deleteLeadWebhookAction,
  listLeadWebhooksAction,
  renameLeadWebhookAction,
  resetLeadWebhookForReanalysisAction,
  setLeadWebhookPausedAction,
  type LeadWebhook,
  type MappingProposal,
} from "@/app/dashboard/integrations/webhook-actions";
import { Dropdown, type DropdownOption } from "@/components/ui/Dropdown";
import { ButtonSpinner, Spinner } from "@/components/ui/Spinner";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  fetchContactsViewPreferences,
  mergeCustomFieldDefs,
  readCachedContactsViewPreferences,
  resolveContactsViewUserId,
  saveContactsViewPreferences,
  type CustomFieldDef,
} from "@/lib/contacts-view-prefs";
import {
  leadWebhooksState,
  type IntegrationState,
} from "@/lib/db/integrations-catalog";

/* ===========================================================================
 * LeadWebhooksPanel — Lee brief §8. Rendered inside the
 * IntegrationDetailDialog config pane for the "lead-webhooks" entry.
 *
 * Flow, deliberately ultra-simple for non-technical users:
 *   1. Create a webhook (one per landing page / campaign) → copy its URL.
 *   2. Paste the URL into the landing-page form settings.
 *   3. Send ONE test lead → the AI proposes a field mapping → the user
 *      approves it in the MappingReviewDialog → the webhook goes active
 *      and every subsequent lead becomes a contact.
 * ========================================================================= */

export function LeadWebhooksPanel({
  onStateChange,
}: {
  /** Fires with the card state derived from the current webhook list. */
  onStateChange?: (state: IntegrationState) => void;
}) {
  const [webhooks, setWebhooks] = React.useState<LeadWebhook[] | null>(null);
  const [siteUrl, setSiteUrl] = React.useState("");
  const [name, setName] = React.useState("");
  const [creating, setCreating] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [mappingFor, setMappingFor] = React.useState<LeadWebhook | null>(null);

  const refresh = React.useCallback(async () => {
    setRefreshing(true);
    const res = await listLeadWebhooksAction();
    setWebhooks(res.webhooks);
    setSiteUrl(res.siteUrl);
    setRefreshing(false);
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  // Keep the integrations-grid card in step with the list — creating,
  // approving, pausing or deleting a webhook updates its pill without a
  // page reload.
  const derivedState = webhooks
    ? leadWebhooksState(webhooks.map((w) => w.status))
    : null;
  React.useEffect(() => {
    if (derivedState) onStateChange?.(derivedState);
  }, [derivedState, onStateChange]);

  const replaceOne = (next: LeadWebhook) =>
    setWebhooks((prev) =>
      prev ? prev.map((w) => (w.id === next.id ? next : w)) : prev,
    );

  const create = async () => {
    setError(null);
    setCreating(true);
    const res = await createLeadWebhookAction(name.trim() || "Webhook חדש");
    setCreating(false);
    if (res.error || !res.data) {
      setError(res.error ?? "יצירת ה-Webhook נכשלה");
      return;
    }
    setName("");
    setWebhooks((prev) => [res.data as LeadWebhook, ...(prev ?? [])]);
  };

  return (
    <div className="text-right">
      {/* ---------- Step-by-step explainer ---------- */}
      <h4 className="text-[16px] font-bold text-[var(--color-fg)]">
        איך זה עובד?
      </h4>
      <ol className="mt-3 space-y-2.5">
        <ExplainerStep n={1} icon={<LinkGlyph />}>
          צור Webhook והעתק את הכתובת
        </ExplainerStep>
        <ExplainerStep n={2} icon={<PasteGlyph />}>
          הדבק אותה בהגדרות הטופס של דף הנחיתה
        </ExplainerStep>
        <ExplainerStep n={3} icon={<SparkleGlyph />}>
          שלח ליד בדיקה אחד — וה-AI יזהה את השדות אוטומטית
        </ExplainerStep>
      </ol>

      {/* ---------- Create ---------- */}
      <div className="mt-5 flex items-center gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !creating) void create();
          }}
          placeholder="לדוגמה: קמפיין קיץ"
          className="h-10 w-full min-w-0 flex-1 rounded-xl bg-white px-3 text-[13px] text-[var(--color-fg)] outline-none ring-1 ring-[var(--color-border-soft)] placeholder:text-[var(--color-fg-subtle)] focus:ring-1 focus:ring-[var(--color-primary)]"
        />
        <button
          type="button"
          onClick={() => void create()}
          disabled={creating}
          aria-busy={creating || undefined}
          className="relative inline-flex h-10 shrink-0 items-center justify-center rounded-xl bg-[#0F1115] px-4 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          <span className={creating ? "invisible" : ""}>צור Webhook</span>
          <ButtonSpinner loading={creating} />
        </button>
      </div>

      {error && (
        <p className="mt-2 text-[12.5px] font-medium text-[#FF2056]">{error}</p>
      )}

      {/* ---------- List ---------- */}
      {webhooks === null && (
        <ul className="mt-4 space-y-2.5">
          {Array.from({ length: 2 }).map((_, i) => (
            <li
              key={i}
              className="rounded-2xl bg-white p-3.5 ring-1 ring-[var(--color-border-soft)]"
            >
              <Skeleton width="55%" height={13} className="mb-2" />
              <Skeleton width="80%" height={11} />
            </li>
          ))}
        </ul>
      )}

      {webhooks !== null && webhooks.length === 0 && (
        <p className="mt-4 rounded-xl bg-white p-3 text-[12.5px] text-[var(--color-fg-muted)] ring-1 ring-[var(--color-border-soft)]">
          עדיין אין Webhooks. צור את הראשון למעלה — זה לוקח פחות מדקה.
        </p>
      )}

      {webhooks !== null && webhooks.length > 0 && (
        <ul className="mt-4 space-y-2.5">
          {webhooks.map((w) => (
            <WebhookRow
              key={w.id}
              webhook={w}
              url={`${siteUrl}/api/webhooks/lead/${w.token}`}
              refreshing={refreshing}
              onRefresh={() => void refresh()}
              onChanged={replaceOne}
              onDeleted={(id) =>
                setWebhooks((prev) =>
                  prev ? prev.filter((x) => x.id !== id) : prev,
                )
              }
              onReviewMapping={() => setMappingFor(w)}
            />
          ))}
        </ul>
      )}

      {mappingFor && (
        <MappingReviewDialog
          webhook={mappingFor}
          onClose={() => setMappingFor(null)}
          onActivated={(next) => {
            replaceOne(next);
          }}
        />
      )}
    </div>
  );
}

function ExplainerStep({
  n,
  icon,
  children,
}: {
  n: number;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  // DOM order: number badge first → RTL start (visual right), then the
  // icon, then the text. Reads right-to-left as [①] [icon] [text].
  return (
    <li className="flex items-center justify-start gap-2.5">
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#0F1115] text-[11px] font-bold text-white">
        {n}
      </span>
      <span
        aria-hidden="true"
        className="grid h-5 w-5 shrink-0 place-items-center text-[var(--color-primary-strong)]"
      >
        {icon}
      </span>
      <span className="text-[12.5px] leading-relaxed text-[var(--color-fg)]">
        {children}
      </span>
    </li>
  );
}

/* ===========================================================================
 * Single webhook row
 * ========================================================================= */

const STATUS_META: Record<
  LeadWebhook["status"],
  { label: string; cls: string }
> = {
  awaiting_sample: {
    label: "ממתין לליד בדיקה",
    cls: "bg-[#FFF4C8] text-[#8A6500]",
  },
  awaiting_mapping: {
    label: "ממתין לאישור מיפוי",
    cls: "bg-[#DBEAFE] text-[#1D4ED8]",
  },
  active: { label: "פעיל", cls: "bg-[#DCFCE7] text-[#166534]" },
  paused: {
    label: "מושהה",
    cls: "bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)]",
  },
};

/** Hebrew short date, e.g. "16 ביולי". Null-safe for lastActivityAt. */
function shortDate(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toLocaleDateString("he-IL", {
    day: "numeric",
    month: "short",
  });
}

function WebhookRow({
  webhook,
  url,
  refreshing,
  onRefresh,
  onChanged,
  onDeleted,
  onReviewMapping,
}: {
  webhook: LeadWebhook;
  url: string;
  refreshing: boolean;
  onRefresh: () => void;
  onChanged: (next: LeadWebhook) => void;
  onDeleted: (id: string) => void;
  onReviewMapping: () => void;
}) {
  const [busy, setBusy] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [confirmReset, setConfirmReset] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [draftName, setDraftName] = React.useState(webhook.name);
  const [rowError, setRowError] = React.useState<string | null>(null);

  const meta = STATUS_META[webhook.status];

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setRowError("ההעתקה נכשלה — העתק ידנית");
    }
  };

  const saveName = async () => {
    const next = draftName.trim();
    setEditing(false);
    if (!next || next === webhook.name) {
      setDraftName(webhook.name);
      return;
    }
    setBusy(true);
    const res = await renameLeadWebhookAction(webhook.id, next);
    setBusy(false);
    if (res.error || !res.data) {
      setRowError(res.error ?? "שינוי השם נכשל");
      setDraftName(webhook.name);
      return;
    }
    setRowError(null);
    onChanged(res.data);
  };

  const setPaused = async (paused: boolean) => {
    setBusy(true);
    setRowError(null);
    const res = await setLeadWebhookPausedAction(webhook.id, paused);
    setBusy(false);
    if (res.error || !res.data) {
      setRowError(res.error ?? "העדכון נכשל");
      return;
    }
    onChanged(res.data);
  };

  const resetForReanalysis = async () => {
    setBusy(true);
    setRowError(null);
    const res = await resetLeadWebhookForReanalysisAction(webhook.id);
    setBusy(false);
    setConfirmReset(false);
    if (res.error || !res.data) {
      setRowError(res.error ?? "העדכון נכשל");
      return;
    }
    onChanged(res.data);
  };

  const remove = async () => {
    setBusy(true);
    setRowError(null);
    const res = await deleteLeadWebhookAction(webhook.id);
    setBusy(false);
    if (res.error) {
      setRowError(res.error);
      setConfirmDelete(false);
      return;
    }
    onDeleted(webhook.id);
  };

  const created = shortDate(webhook.createdAt);
  const lastActivity = shortDate(webhook.lastActivityAt);

  return (
    <li className="rounded-2xl bg-white p-3.5 ring-1 ring-[var(--color-border-soft)]">
      {/* Name (inline-editable) + status chip */}
      <div className="flex items-center justify-between gap-2">
        {editing ? (
          <input
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onBlur={() => void saveName()}
            onKeyDown={(e) => {
              if (e.key === "Enter") void saveName();
              if (e.key === "Escape") {
                setDraftName(webhook.name);
                setEditing(false);
              }
            }}
            autoFocus
            className="h-8 min-w-0 flex-1 rounded-lg bg-[var(--color-bg-soft)] px-2 text-[13px] font-semibold text-[var(--color-fg)] outline-none ring-1 ring-[var(--color-primary)]"
          />
        ) : (
          <button
            type="button"
            onClick={() => setEditing(true)}
            title="לחץ לשינוי שם"
            className="group/name inline-flex min-w-0 flex-1 items-center justify-start gap-1.5 text-right"
          >
            <span className="truncate text-[13.5px] font-bold text-[var(--color-fg)]">
              {webhook.name}
            </span>
            <span
              aria-hidden="true"
              className="shrink-0 text-[var(--color-fg-subtle)] opacity-0 transition-opacity group-hover/name:opacity-100"
            >
              <PencilGlyph />
            </span>
          </button>
        )}
        <span
          className={[
            "inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-[11px] font-semibold",
            meta.cls,
          ].join(" ")}
        >
          {meta.label}
        </span>
      </div>

      {/* Meta line — leads count + dates */}
      <p className="mt-1.5 text-[11px] text-[var(--color-fg-muted)]">
        {webhook.leadsCount} לידים
        {created && <> · נוצר {created}</>}
        {lastActivity && <> · פעילות אחרונה {lastActivity}</>}
      </p>

      {/* Copy-URL — the main thing a user does with a webhook */}
      <button
        type="button"
        onClick={() => void copyUrl()}
        title={url}
        className="mt-2.5 flex w-full items-center justify-between gap-2 rounded-xl bg-[var(--color-bg-soft)] px-2.5 py-2 text-[11.5px] transition-colors hover:bg-[var(--color-border-soft)]"
      >
        <span
          className={[
            "inline-flex shrink-0 items-center gap-1 font-semibold",
            copied
              ? "text-[#166534]"
              : "text-[var(--color-primary-strong)]",
          ].join(" ")}
        >
          {copied ? <CheckGlyph /> : <CopyGlyph />}
          {copied ? "הועתק!" : "העתק כתובת"}
        </span>
        <span
          dir="ltr"
          className="min-w-0 flex-1 truncate text-left font-mono text-[var(--color-fg-muted)]"
        >
          {url}
        </span>
      </button>

      {/* Connected landing-page URL — shown once a lead reveals it (item 7). */}
      {webhook.sourceUrl && (
        <div className="mt-2 flex items-center gap-1.5 px-0.5 text-[11px] text-[var(--color-fg-muted)]">
          <span className="shrink-0 text-[var(--color-fg-subtle)]">
            <GlobeGlyph />
          </span>
          <span className="shrink-0">מקור:</span>
          <a
            href={webhook.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            dir="ltr"
            title={webhook.sourceUrl}
            className="min-w-0 flex-1 truncate text-left text-[var(--color-primary-strong)] hover:underline"
          >
            {webhook.sourceUrl}
          </a>
        </div>
      )}

      {/* Awaiting-sample hint + refresh */}
      {webhook.status === "awaiting_sample" && (
        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl bg-[#FFF4C8]/50 px-2.5 py-2">
          <p className="text-[11.5px] text-[#8A6500]">
            ממתין לליד בדיקה... שלח ליד אחד מדף הנחיתה
          </p>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="shrink-0 text-[11.5px] font-semibold text-[var(--color-primary-strong)] hover:underline disabled:opacity-50"
          >
            {refreshing ? "בודק..." : "רענן"}
          </button>
        </div>
      )}

      {/* Actions row */}
      <div className="mt-2.5 flex flex-wrap items-center justify-start gap-1.5">
        {webhook.status === "awaiting_mapping" && (
          <button
            type="button"
            onClick={onReviewMapping}
            disabled={busy}
            className="rounded-lg bg-[#0F1115] px-3 py-1.5 text-[11.5px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            בדוק מיפוי
          </button>
        )}

        {webhook.status === "active" && (
          <>
            <button
              type="button"
              onClick={() => void setPaused(true)}
              disabled={busy}
              className="rounded-lg bg-[var(--color-bg-soft)] px-3 py-1.5 text-[11.5px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-border-soft)] disabled:opacity-50"
            >
              השהה
            </button>
            <button
              type="button"
              onClick={() =>
                confirmReset ? void resetForReanalysis() : setConfirmReset(true)
              }
              disabled={busy}
              className={[
                "rounded-lg px-3 py-1.5 text-[11.5px] font-semibold transition-colors disabled:opacity-50",
                confirmReset
                  ? "bg-[#FFF4C8] text-[#8A6500]"
                  : "bg-[var(--color-bg-soft)] text-[var(--color-fg)] hover:bg-[var(--color-border-soft)]",
              ].join(" ")}
            >
              {confirmReset ? "אשר ניתוח מחדש" : "נתח מחדש"}
            </button>
          </>
        )}

        {webhook.status === "paused" && (
          <button
            type="button"
            onClick={() => void setPaused(false)}
            disabled={busy}
            className="rounded-lg bg-[#0F1115] px-3 py-1.5 text-[11.5px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            הפעל מחדש
          </button>
        )}

        {/* Delete — two-click confirm */}
        <button
          type="button"
          onClick={() => (confirmDelete ? void remove() : setConfirmDelete(true))}
          onBlur={() => setConfirmDelete(false)}
          disabled={busy}
          className={[
            "ms-auto rounded-lg px-3 py-1.5 text-[11.5px] font-semibold transition-colors disabled:opacity-50",
            confirmDelete
              ? "bg-[#FF2056] text-white"
              : "text-[#FF2056] hover:bg-[#FFE0E2]",
          ].join(" ")}
        >
          {confirmDelete ? "בטוח? מחק" : "מחק"}
        </button>
      </div>

      {confirmReset && (
        <p className="mt-1.5 text-[11px] leading-relaxed text-[#8A6500]">
          שים לב: הליד הבא שיתקבל ייקלט כליד בדיקה לצורך ניתוח מחדש של השדות.
        </p>
      )}

      {rowError && (
        <p className="mt-1.5 text-[11.5px] font-medium text-[#FF2056]">
          {rowError}
        </p>
      )}
    </li>
  );
}

/* ===========================================================================
 * Mapping review dialog — inner modal above the integration dialog.
 * Calls the AI analysis on open, shows the proposal as an editable
 * table, and activates the webhook on approve.
 * ========================================================================= */

const BASE_TARGET_OPTIONS: DropdownOption[] = [
  { value: "fullName", label: "שם מלא" },
  { value: "firstName", label: "שם פרטי" },
  { value: "lastName", label: "שם משפחה" },
  { value: "phone", label: "טלפון" },
  { value: "email", label: "אימייל" },
  { value: "company", label: "חברה" },
];

type MappingRow = MappingProposal["fields"][number];

/** Local flatten mirroring the server — reconstructs sample values from the
 *  stored payload when a proposal was already computed on arrival. */
function flattenLocal(
  payload: Record<string, unknown>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (v == null) continue;
    if (typeof v === "object" && !Array.isArray(v)) {
      for (const [k2, v2] of Object.entries(v as Record<string, unknown>)) {
        if (v2 == null || typeof v2 === "object") continue;
        out[`${k}.${k2}`] = String(v2);
      }
    } else if (!Array.isArray(v)) {
      out[k] = String(v);
    }
  }
  return out;
}

const NEW_FIELD = "__new__";

function MappingReviewDialog({
  webhook,
  onClose,
  onActivated,
}: {
  webhook: LeadWebhook;
  onClose: () => void;
  onActivated: (next: LeadWebhook) => void;
}) {
  const [rows, setRows] = React.useState<MappingRow[] | null>(null);
  const [existingDefs, setExistingDefs] = React.useState<CustomFieldDef[]>([]);
  const [columnOrder, setColumnOrder] = React.useState<string[] | undefined>();
  const [userId, setUserId] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [approving, setApproving] = React.useState(false);
  const [done, setDone] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      const uid = await resolveContactsViewUserId();
      if (cancelled) return;
      setUserId(uid);
      const prefs =
        readCachedContactsViewPreferences(uid) ??
        (await fetchContactsViewPreferences(uid));
      if (cancelled) return;
      const defs = prefs?.customFields ?? [];
      setExistingDefs(defs);
      setColumnOrder(prefs?.columnOrder);

      // Prefer the proposal already computed the moment the lead arrived
      // (item 10) — the review is then instant, no spinner.
      const stored = webhook.fieldMapping?.fields;
      if (stored && stored.length) {
        const flat = flattenLocal(webhook.samplePayload ?? {});
        setRows(
          stored.map((f) => ({
            source: f.source,
            target: f.target,
            sample: flat[f.source] ?? "",
            customLabel: f.customLabel,
          })),
        );
        return;
      }
      // Fallback — analyze on demand (older webhooks / arrival analysis failed).
      const res = await analyzeLeadWebhookSampleAction({
        webhookId: webhook.id,
        existingCustomFields: defs.map((d) => ({ id: d.id, label: d.label })),
      });
      if (cancelled) return;
      if (res.error || !res.proposal) {
        setError(res.error ?? "ניתוח הליד נכשל");
        return;
      }
      setRows(res.proposal.fields);
    })();
    return () => {
      cancelled = true;
    };
  }, [webhook.id, webhook.fieldMapping, webhook.samplePayload]);

  const existingIds = React.useMemo(
    () => new Set(existingDefs.map((d) => d.id)),
    [existingDefs],
  );
  // A custom target the user is creating fresh (not an existing definition).
  const isNewCustom = React.useCallback(
    (target: string) =>
      target.startsWith("custom:") && !existingIds.has(target.slice(7)),
    [existingIds],
  );

  // Dropdown options: built-in fields + existing custom fields + any new
  // custom fields already placed on rows + "create new" + ignore.
  const options = React.useMemo<DropdownOption[]>(() => {
    const opts: DropdownOption[] = [...BASE_TARGET_OPTIONS];
    const seen = new Set<string>();
    for (const d of existingDefs) {
      const value = `custom:${d.id}`;
      if (seen.has(value)) continue;
      seen.add(value);
      opts.push({ value, label: `שדה קיים: ${d.label}` });
    }
    for (const r of rows ?? []) {
      if (!r.target.startsWith("custom:") || seen.has(r.target)) continue;
      seen.add(r.target);
      opts.push({
        value: r.target,
        label: `שדה חדש: ${r.customLabel?.trim() || r.source}`,
      });
    }
    opts.push({ value: NEW_FIELD, label: "➕ צור שדה חדש" });
    opts.push({ value: "ignore", label: "התעלם" });
    return opts;
  }, [existingDefs, rows]);

  const setRowTarget = (idx: number, v: string) =>
    setRows((prev) =>
      prev
        ? prev.map((row, i) => {
            if (i !== idx) return row;
            if (v === NEW_FIELD) {
              // Fresh custom field — random ascii id, blank label to fill in.
              const id = `f${Math.random().toString(36).slice(2, 8)}`;
              return { ...row, target: `custom:${id}`, customLabel: "" };
            }
            return { ...row, target: v };
          })
        : prev,
    );

  const setRowLabel = (idx: number, label: string) =>
    setRows((prev) =>
      prev
        ? prev.map((row, i) =>
            i === idx ? { ...row, customLabel: label } : row,
          )
        : prev,
    );

  const approve = async () => {
    if (!rows) return;
    setApproving(true);
    setError(null);

    // Persist any brand-new custom-field definitions so the contacts grid
    // shows the new column with the chosen name (item 13). The field id ==
    // the mapping's `custom:<id>` slug, which is also the key the ingestion
    // endpoint writes into the contact's custom_fields.
    const newDefs: CustomFieldDef[] = [];
    const seenNew = new Set<string>();
    for (const r of rows) {
      if (!isNewCustom(r.target)) continue;
      const id = r.target.slice("custom:".length);
      if (seenNew.has(id)) continue;
      seenNew.add(id);
      newDefs.push({
        id,
        label: r.customLabel?.trim() || r.source,
        type: "text",
      });
    }
    if (newDefs.length) {
      const merged = mergeCustomFieldDefs(existingDefs, newDefs);
      await saveContactsViewPreferences(userId, {
        customFields: merged,
        columnOrder,
      });
    }

    const res = await approveLeadWebhookMappingAction(webhook.id, {
      fields: rows.map((r) => ({ source: r.source, target: r.target })),
    });
    setApproving(false);
    if (res.error || !res.data) {
      setError(res.error ?? "האישור נכשל");
      return;
    }
    onActivated(res.data);
    setDone(true);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      dir="rtl"
      onClick={(e) => {
        if (e.target === e.currentTarget && !approving) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex max-h-[85vh] w-full max-w-[640px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        {/* Header — title at RTL start (visual right), X at RTL end. */}
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-4 py-4 sm:px-6">
          <h2 className="text-[16px] font-bold text-[var(--color-fg)]">
            אישור מיפוי שדות — {webhook.name}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={approving}
            aria-label="סגור"
            className="grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)] disabled:opacity-50"
          >
            <XGlyph />
          </button>
        </div>

        <div className="scrollbar-modern flex-1 overflow-y-auto px-4 py-5 sm:px-6">
          {/* ---------- Success ---------- */}
          {done && (
            <div className="py-6 text-center">
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[#DCFCE7] text-[#166534]">
                <CheckGlyph size={22} />
              </span>
              <p className="mt-3 text-[15px] font-bold text-[var(--color-fg)]">
                ה-Webhook פעיל!
              </p>
              <p className="mt-1 text-[13px] text-[var(--color-fg-muted)]">
                כל ליד חדש יהפוך לאיש קשר.
              </p>
            </div>
          )}

          {/* ---------- Loading ---------- */}
          {!done && rows === null && !error && (
            <div className="flex items-center justify-center gap-3 py-10">
              <Spinner size={20} label="מנתח" />
              <p className="text-[13.5px] font-semibold text-[var(--color-fg)]">
                ה-AI מנתח את הליד...
              </p>
            </div>
          )}

          {/* ---------- Error ---------- */}
          {!done && error && (
            <p className="rounded-lg bg-[#FFE0E2] px-3 py-2 text-[12.5px] font-medium text-[var(--color-fg)]">
              {error}
            </p>
          )}

          {/* ---------- Proposal table ---------- */}
          {!done && rows !== null && (
            <>
              <p className="text-[12.5px] leading-relaxed text-[var(--color-fg-muted)]">
                ה-AI זיהה את השדות הבאים מתוך ליד הבדיקה. שייך כל שדה לשדה
                קיים ב-CRM, בחר &quot;➕ צור שדה חדש&quot; כדי ליצור שדה מותאם,
                או &quot;התעלם&quot; — ואשר כדי להפעיל את ה-Webhook.
              </p>

              {/* Header row — hidden on mobile where each card shows
                  its own inline labels instead. */}
              <div className="mt-4 hidden gap-2 px-1 text-[11px] font-semibold text-[var(--color-fg-muted)] sm:grid sm:grid-cols-[1.1fr_1fr_1.2fr]">
                <span>שדה בטופס</span>
                <span>ערך לדוגמה</span>
                <span>ישויך אל</span>
              </div>

              <ul className="mt-1.5 space-y-1.5">
                {rows.map((r, idx) => (
                  <li
                    key={r.source}
                    className="grid grid-cols-1 gap-1 rounded-xl bg-[var(--color-bg-soft)]/60 p-2 sm:grid-cols-[1.1fr_1fr_1.2fr] sm:items-center sm:gap-2"
                  >
                    <span className="text-[10.5px] font-semibold text-[var(--color-fg-muted)] sm:hidden">
                      שדה בטופס
                    </span>
                    <span
                      dir="ltr"
                      title={r.source}
                      className="truncate text-left font-mono text-[11.5px] text-[var(--color-fg)]"
                    >
                      {r.source}
                    </span>
                    <span className="mt-1 text-[10.5px] font-semibold text-[var(--color-fg-muted)] sm:hidden">
                      ערך לדוגמה
                    </span>
                    <span
                      dir="auto"
                      title={r.sample}
                      className="truncate text-[12px] text-[var(--color-fg-muted)]"
                    >
                      {r.sample}
                    </span>
                    <span className="mt-1 text-[10.5px] font-semibold text-[var(--color-fg-muted)] sm:hidden">
                      ישויך אל
                    </span>
                    <div className="flex flex-col gap-1">
                      <Dropdown
                        size="sm"
                        value={r.target}
                        onChange={(v) => setRowTarget(idx, v)}
                        options={options}
                        ariaLabel={`שיוך עבור ${r.source}`}
                        className="bg-white ring-1 ring-[var(--color-border-soft)]"
                      />
                      {isNewCustom(r.target) && (
                        <input
                          value={r.customLabel ?? ""}
                          onChange={(e) => setRowLabel(idx, e.target.value)}
                          placeholder="שם השדה החדש"
                          dir="auto"
                          className="h-8 rounded-lg bg-white px-2 text-[12px] outline-none ring-1 ring-[var(--color-primary)] placeholder:text-[var(--color-fg-subtle)]"
                        />
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)] px-4 py-4 sm:px-6">
          <button
            type="button"
            onClick={onClose}
            disabled={approving}
            className="rounded-full border border-[var(--color-border-soft)] bg-white px-4 py-2 text-[13px] font-semibold text-[var(--color-fg)] transition-colors disabled:opacity-50"
          >
            {done ? "סגור" : "ביטול"}
          </button>
          {!done && rows !== null && (
            <button
              type="button"
              onClick={() => void approve()}
              disabled={approving}
              aria-busy={approving || undefined}
              className="relative rounded-full bg-[var(--color-primary)] px-5 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:cursor-not-allowed disabled:opacity-70"
            >
              <span className={approving ? "invisible" : ""}>אשר והפעל</span>
              <ButtonSpinner loading={approving} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------------------- Glyphs ---------------------- */

function glyphProps(size = 14) {
  return {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "1.8",
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
}

function LinkGlyph() {
  return (
    <svg {...glyphProps()}>
      <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
      <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
    </svg>
  );
}

function PasteGlyph() {
  return (
    <svg {...glyphProps()}>
      <rect x="8" y="2" width="8" height="4" rx="1" />
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
    </svg>
  );
}

function SparkleGlyph() {
  return (
    <svg {...glyphProps()}>
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" />
    </svg>
  );
}

function CopyGlyph() {
  return (
    <svg {...glyphProps(12)}>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function CheckGlyph({ size = 12 }: { size?: number }) {
  return (
    <svg {...glyphProps(size)} strokeWidth="2.2">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function PencilGlyph() {
  return (
    <svg {...glyphProps(11)}>
      <path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
    </svg>
  );
}

function XGlyph() {
  return (
    <svg {...glyphProps(16)} strokeWidth="2">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

function GlobeGlyph() {
  return (
    <svg {...glyphProps(12)}>
      <circle cx="12" cy="12" r="10" />
      <path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20" />
    </svg>
  );
}
