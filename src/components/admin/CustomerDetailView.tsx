"use client";

import * as React from "react";
import {
  AdminButton,
  AdminCard,
  AdminModal,
  AdminTable,
  ErrorState,
  Field,
  Pill,
  Select,
  Td,
  TextArea,
  TextInput,
  Th,
  Tr,
  formatDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  formatRelative,
} from "@/components/admin/AdminUi";
import { HEALTH_TONE } from "@/components/admin/AdminDashboard";
import { statusTone } from "@/components/admin/CustomersView";
import {
  cancelSubscriptionAction,
  changeOwnerAction,
  changePlanAction,
  enterWorkspaceAction,
  extendTrialAction,
  setTestWorkspaceAction,
  setWorkspaceStatusAction,
  updateCustomerAction,
} from "@/app/admin/actions";
import {
  HEALTH_LABEL,
  RISK_REASON_LABEL,
  STATUS_LABEL,
  WORKSPACE_STATUS_LABEL,
  auditActionLabel,
} from "@/lib/superadmin/types";
import type { CustomerStatus } from "@/lib/superadmin/types";
import type { CustomerDetail } from "@/lib/superadmin/customer-detail";

const TABS = [
  { key: "overview", label: "סקירה" },
  { key: "users", label: "משתמשים" },
  { key: "subscription", label: "מנוי" },
  { key: "usage", label: "שימוש" },
  { key: "admin", label: "פעילות אדמין" },
] as const;

type TabKey = (typeof TABS)[number]["key"];

/** Which confirmation dialog is open. §26 — every sensitive action confirms. */
type Dialog =
  | null
  | { kind: "edit" }
  | { kind: "enter"; mode: "view" | "admin" }
  | { kind: "extend_trial" }
  | { kind: "change_plan" }
  | { kind: "cancel" }
  | { kind: "disable" }
  | { kind: "enable" }
  | { kind: "change_owner" };

export function CustomerDetailView({ detail }: { detail: CustomerDetail }) {
  const { customer: c } = detail;
  const [tab, setTab] = React.useState<TabKey>("overview");
  const [dialog, setDialog] = React.useState<Dialog>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  // Every action shares the same shape — run, surface an error, or close. This
  // wrapper keeps that consistent instead of repeating it eight times.
  const run = async (fn: () => Promise<{ error?: string } | void>) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fn();
      if (res && "error" in res && res.error) {
        setError(res.error);
        return;
      }
      setDialog(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* §22 — header. */}
      <AdminCard>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[20px] font-semibold">{c.companyName}</h1>
              <Pill tone={statusTone(c.status)}>{STATUS_LABEL[c.status]}</Pill>
              <Pill tone={HEALTH_TONE[c.health]}>{HEALTH_LABEL[c.health]}</Pill>
              {c.workspaceStatus === "disabled" && (
                <Pill tone="red">{WORKSPACE_STATUS_LABEL.disabled}</Pill>
              )}
              {c.isTest && <Pill tone="neutral">חשבון בדיקה</Pill>}
            </div>
            <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-[13px] sm:grid-cols-2 xl:grid-cols-3">
              <Row label="בעל החשבון" value={c.ownerName || "—"} />
              <Row label="אימייל" value={c.ownerEmail || "—"} noTranslate />
              <Row label="טלפון" value={c.ownerPhone || "—"} noTranslate ltr />
              <Row label="חבילה" value={c.plan || "—"} />
              <Row label="תאריך הרשמה" value={formatDate(c.registeredAt)} />
              <Row label="פעילות אחרונה" value={formatRelative(c.lastActivityAt)} />
            </dl>
          </div>

          {/* §22 — main buttons. */}
          <div className="flex flex-wrap gap-2">
            <AdminButton onClick={() => setDialog({ kind: "enter", mode: "view" })}>
              צפייה במערכת
            </AdminButton>
            <AdminButton
              variant="primary"
              onClick={() => setDialog({ kind: "enter", mode: "admin" })}
            >
              כניסה כאדמין
            </AdminButton>
            <AdminButton onClick={() => setDialog({ kind: "edit" })}>
              עריכת חשבון
            </AdminButton>
          </div>
        </div>

        {c.workspaceStatus === "disabled" && detail.disabledReason && (
          <p className="mt-4 rounded-xl bg-[#fdeaea] px-3 py-2 text-[12px] text-[#b42318]">
            סיבת ההשבתה: {detail.disabledReason}
          </p>
        )}
      </AdminCard>

      {error && !dialog && <ErrorState message={error} />}

      {/* §25 — tabs. */}
      <div className="flex gap-1 overflow-x-auto border-b border-[var(--color-border)]">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            aria-current={tab === t.key ? "page" : undefined}
            className={`whitespace-nowrap border-b-2 px-3 py-2 text-[13px] font-medium transition-colors ${
              tab === t.key
                ? "border-[var(--color-primary)] text-[var(--color-primary-accessible)]"
                : "border-transparent text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <AdminCard title="פרטי החברה">
            <dl className="grid gap-y-2 text-[13px]">
              <Row label="מזהה חברה" value={c.teamId} noTranslate />
              <Row label="מספר משתמשים" value={formatNumber(c.userCount)} />
              <Row label="מספר אנשי קשר" value={formatNumber(c.contactsCount)} />
              <Row label="שימוש ב-AI" value={c.aiUsed ? "כן" : "לא"} />
              <Row
                label="WhatsApp"
                value={c.whatsappConnected ? "מחובר" : "לא מחובר"}
              />
              <Row label="סיבת סיכון" value={RISK_REASON_LABEL[c.riskReason]} />
            </dl>
          </AdminCard>

          {/* §26 — sensitive actions, each behind a confirmation. */}
          <AdminCard title="פעולות ניהול">
            <div className="flex flex-wrap gap-2">
              <AdminButton onClick={() => setDialog({ kind: "extend_trial" })}>
                הארכת ניסיון
              </AdminButton>
              <AdminButton onClick={() => setDialog({ kind: "change_plan" })}>
                שינוי חבילה
              </AdminButton>
              <AdminButton onClick={() => setDialog({ kind: "change_owner" })}>
                החלפת בעל חשבון
              </AdminButton>
              <AdminButton
                variant="danger"
                onClick={() => setDialog({ kind: "cancel" })}
                disabled={!detail.subscription?.willRenew}
              >
                ביטול מנוי
              </AdminButton>
              {c.workspaceStatus === "active" ? (
                <AdminButton
                  variant="danger"
                  onClick={() => setDialog({ kind: "disable" })}
                >
                  השבתת חברה
                </AdminButton>
              ) : (
                <AdminButton onClick={() => setDialog({ kind: "enable" })}>
                  הפעלת חברה
                </AdminButton>
              )}
            </div>
            <p className="mt-3 text-[12px] text-[var(--color-fg-muted)]">
              כל הפעולות נרשמות ביומן הפעילות.
            </p>
          </AdminCard>

          <AdminCard title="חשבון בדיקה">
            <p className="text-[13px]">
              {c.isTest
                ? c.testOverride === true
                  ? "סומן ידנית כחשבון בדיקה."
                  : "זוהה אוטומטית כחשבון פנימי: בעל החשבון הוא מנהל מערכת או כתובת של הצוות."
                : c.testOverride === false
                  ? "סומן ידנית כלקוח אמיתי."
                  : "לקוח אמיתי — נספר בכל המדדים."}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <AdminButton
                disabled={busy}
                onClick={() =>
                  run(() => setTestWorkspaceAction(c.teamId, !c.isTest))
                }
              >
                {c.isTest ? "סמן כלקוח אמיתי" : "סמן כחשבון בדיקה"}
              </AdminButton>
              {c.testOverride !== null && (
                <AdminButton
                  disabled={busy}
                  onClick={() => run(() => setTestWorkspaceAction(c.teamId, null))}
                >
                  חזרה לזיהוי אוטומטי
                </AdminButton>
              )}
            </div>
            <p className="mt-3 text-[12px] text-[var(--color-fg-muted)]">
              חשבונות בדיקה לא נספרים בלוח הבקרה, במשפך, בהכנסות ובאנליטיקה, ומוסתרים
              מרשימת הלקוחות. שום מידע לא נמחק.
            </p>
          </AdminCard>
        </div>
      )}

      {tab === "users" && (
        <AdminCard title="משתמשים">
          <AdminTable
            empty="אין משתמשים להצגה."
            head={
              <>
                <Th>שם</Th>
                <Th>אימייל</Th>
                <Th>תפקיד</Th>
                <Th>סטטוס</Th>
                <Th>תאריך הצטרפות</Th>
                <Th>כניסה אחרונה</Th>
              </>
            }
          >
            {detail.users.map((u) => (
              <Tr key={u.userId}>
                <Td>{u.name || "—"}</Td>
                <Td>
                  <span translate="no">{u.email || "—"}</span>
                </Td>
                <Td>{u.role}</Td>
                <Td>{u.status}</Td>
                <Td>{formatDate(u.joinedAt)}</Td>
                <Td>{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "—"}</Td>
              </Tr>
            ))}
          </AdminTable>
        </AdminCard>
      )}

      {tab === "subscription" && (
        <AdminCard title="מנוי">
          {detail.subscription ? (
            <dl className="grid gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2">
              <Row label="חבילה" value={detail.subscription.plan || "—"} />
              <Row
                label="סטטוס"
                value={STATUS_LABEL[detail.subscription.status as CustomerStatus]}
              />
              <Row
                label="מחיר"
                value={
                  detail.subscription.price === null
                    ? "—"
                    : formatMoney(
                        detail.subscription.price,
                        detail.subscription.currency,
                      )
                }
              />
              <Row
                label="תחילת ניסיון"
                value={formatDate(detail.subscription.trialStart)}
              />
              <Row
                label="סיום ניסיון"
                value={formatDate(detail.subscription.trialEnd)}
              />
              <Row
                label="תחילת מנוי"
                value={formatDate(detail.subscription.subscriptionStart)}
              />
              <Row
                label="חידוש הבא"
                value={formatDate(detail.subscription.nextRenewal)}
              />
              <Row
                label="תאריך ביטול"
                value={formatDate(detail.subscription.cancelledAt)}
              />
            </dl>
          ) : (
            <p className="py-6 text-center text-[13px] text-[var(--color-fg-muted)]">
              לחברה זו אין מנוי.
            </p>
          )}
        </AdminCard>
      )}

      {tab === "usage" && (
        <AdminCard title="שימוש">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
            <Stat label="אנשי קשר" value={detail.usage.contacts} />
            <Stat label="פייפליינים" value={detail.usage.pipelineItems} />
            <Stat label="משימות" value={detail.usage.tasks} />
            <Stat label="מסמכים" value={detail.usage.documents} />
            <Stat label="הודעות WhatsApp" value={detail.usage.whatsappMessages} />
            <Stat label="בקשות AI" value={detail.usage.aiRequests} />
            <div className="rounded-xl bg-[var(--color-bg-soft)] px-3 py-2.5">
              <p className="text-[11px] text-[var(--color-fg-muted)]">
                פעילות אחרונה
              </p>
              <p className="mt-0.5 text-[15px] font-semibold">
                {formatRelative(detail.usage.lastActivityAt)}
              </p>
            </div>
          </div>
        </AdminCard>
      )}

      {tab === "admin" && (
        <div className="space-y-4">
          <AdminCard
            title="פעולות אדמין"
            tooltip="כל הפעולות שביצעו מנהלי Label על חברה זו, כולל ערך לפני ואחרי כאשר רלוונטי."
          >
            <AdminTable
              empty="לא בוצעו פעולות אדמין על חברה זו."
              head={
                <>
                  <Th>תאריך ושעה</Th>
                  <Th>אדמין</Th>
                  <Th>פעולה</Th>
                  <Th>אובייקט</Th>
                  <Th>פרטים</Th>
                </>
              }
            >
              {detail.adminActivity.map((a) => (
                <Tr key={a.id}>
                  <Td>{formatDateTime(a.createdAt)}</Td>
                  <Td>
                    <span translate="no">{a.adminEmail}</span>
                  </Td>
                  <Td>{auditActionLabel(a.action)}</Td>
                  <Td>{a.objectType || "—"}</Td>
                  <Td>
                    <ChangeSummary before={a.beforeValue} after={a.afterValue} />
                  </Td>
                </Tr>
              ))}
            </AdminTable>
          </AdminCard>

          <AdminCard
            title="כניסות למערכת הלקוח"
            tooltip="כל פעם שמנהל Label נכנס למערכת של הלקוח — במצב צפייה בלבד או במצב אדמין מלא."
          >
            <AdminTable
              empty="לא בוצעו כניסות למערכת הלקוח."
              head={
                <>
                  <Th>אדמין</Th>
                  <Th>מצב</Th>
                  <Th>כניסה</Th>
                  <Th>יציאה</Th>
                </>
              }
            >
              {detail.workspaceVisits.map((v) => (
                <Tr key={v.id}>
                  <Td>
                    <span translate="no">{v.adminEmail || "—"}</span>
                  </Td>
                  <Td>
                    <Pill tone={v.mode === "admin" ? "amber" : "neutral"}>
                      {v.mode === "admin" ? "אדמין מלא" : "צפייה בלבד"}
                    </Pill>
                  </Td>
                  <Td>{formatDateTime(v.startedAt)}</Td>
                  <Td>{v.endedAt ? formatDateTime(v.endedAt) : "פעיל"}</Td>
                </Tr>
              ))}
            </AdminTable>
          </AdminCard>
        </div>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* Dialogs                                                             */}
      {/* ------------------------------------------------------------------ */}

      {dialog?.kind === "enter" && (
        <EnterWorkspaceDialog
          companyName={c.companyName}
          mode={dialog.mode}
          busy={busy}
          error={error}
          onClose={() => setDialog(null)}
          onConfirm={() =>
            run(() => enterWorkspaceAction(c.teamId, dialog.mode))
          }
        />
      )}

      {dialog?.kind === "edit" && (
        <EditCustomerDialog
          detail={detail}
          busy={busy}
          error={error}
          onClose={() => setDialog(null)}
          onSave={(edit) => run(() => updateCustomerAction(c.teamId, edit))}
        />
      )}

      {dialog?.kind === "extend_trial" && (
        <ExtendTrialDialog
          currentEnd={detail.subscription?.trialEnd ?? null}
          busy={busy}
          error={error}
          onClose={() => setDialog(null)}
          onConfirm={(days) => run(() => extendTrialAction(c.teamId, days))}
        />
      )}

      {dialog?.kind === "change_plan" && (
        <ChangePlanDialog
          currentPlan={detail.subscription?.plan ?? ""}
          currentAmount={detail.subscription?.price ?? null}
          busy={busy}
          error={error}
          onClose={() => setDialog(null)}
          onConfirm={(plan, amount) =>
            run(() => changePlanAction(c.teamId, plan, amount))
          }
        />
      )}

      {dialog?.kind === "change_owner" && (
        <ChangeOwnerDialog
          users={detail.users}
          busy={busy}
          error={error}
          onClose={() => setDialog(null)}
          onConfirm={(userId) => run(() => changeOwnerAction(c.teamId, userId))}
        />
      )}

      {dialog?.kind === "cancel" && (
        <ConfirmDialog
          title="ביטול מנוי"
          body={`המנוי של ${c.companyName} לא יחודש. הגישה תישאר פעילה עד סוף התקופה ששולמה. הפעולה תירשם ביומן הפעילות.`}
          confirmLabel="ביטול המנוי"
          busy={busy}
          error={error}
          onClose={() => setDialog(null)}
          onConfirm={() => run(() => cancelSubscriptionAction(c.teamId))}
        />
      )}

      {dialog?.kind === "disable" && (
        <DisableWorkspaceDialog
          companyName={c.companyName}
          busy={busy}
          error={error}
          onClose={() => setDialog(null)}
          onConfirm={(reason) =>
            run(() => setWorkspaceStatusAction(c.teamId, "disabled", reason))
          }
        />
      )}

      {dialog?.kind === "enable" && (
        <ConfirmDialog
          title="הפעלת חברה"
          body={`החברה ${c.companyName} תחזור לפעילות מלאה.`}
          confirmLabel="הפעלה"
          busy={busy}
          error={error}
          onClose={() => setDialog(null)}
          onConfirm={() => run(() => setWorkspaceStatusAction(c.teamId, "active"))}
        />
      )}
    </div>
  );
}

/* ========================================================================== */
/* Dialogs                                                                    */
/* ========================================================================== */

/** §23 / §24 — the pre-entry confirmation. */
function EnterWorkspaceDialog({
  companyName,
  mode,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  companyName: string;
  mode: "view" | "admin";
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <AdminModal
      title={mode === "admin" ? "כניסה כאדמין" : "צפייה במערכת"}
      onClose={onClose}
      footer={
        <>
          <AdminButton variant="primary" onClick={onConfirm} disabled={busy}>
            {busy ? "רגע…" : "אישור כניסה"}
          </AdminButton>
          <AdminButton onClick={onClose} disabled={busy}>
            ביטול
          </AdminButton>
        </>
      }
    >
      <p className="text-[13px] leading-relaxed text-[var(--color-fg)]">
        {mode === "admin"
          ? `אתה עומד להיכנס למערכת של ${companyName}. כל פעולה שתבצע תישמר ביומן הפעילות.`
          : `אתה עומד לצפות במערכת של ${companyName} במצב צפייה בלבד. לא ניתן יהיה לשנות נתונים.`}
      </p>
      {mode === "view" && (
        <p className="mt-3 rounded-xl bg-[var(--color-bg-soft)] px-3 py-2 text-[12px] text-[var(--color-fg-muted)]">
          מצב צפייה נאכף ברמת בסיס הנתונים — כל ניסיון שינוי ייחסם.
        </p>
      )}
      {error && <p className="mt-3 text-[13px] text-[var(--color-error)]">{error}</p>}
    </AdminModal>
  );
}

/** §26 — the editable administrative fields. */
function EditCustomerDialog({
  detail,
  busy,
  error,
  onClose,
  onSave,
}: {
  detail: CustomerDetail;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (edit: {
    businessName: string;
    ownerName: string;
    ownerEmail: string;
    ownerPhone: string;
  }) => void;
}) {
  const [businessName, setBusinessName] = React.useState(
    detail.customer.companyName,
  );
  const [ownerName, setOwnerName] = React.useState(detail.customer.ownerName);
  const [ownerEmail, setOwnerEmail] = React.useState(detail.customer.ownerEmail);
  const [ownerPhone, setOwnerPhone] = React.useState(detail.customer.ownerPhone);

  return (
    <AdminModal
      title="עריכת חשבון"
      onClose={onClose}
      footer={
        <>
          <AdminButton
            variant="primary"
            disabled={busy}
            onClick={() =>
              onSave({ businessName, ownerName, ownerEmail, ownerPhone })
            }
          >
            {busy ? "שומר…" : "שמירה"}
          </AdminButton>
          <AdminButton onClick={onClose} disabled={busy}>
            ביטול
          </AdminButton>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="שם העסק">
          <TextInput
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
          />
        </Field>
        <Field label="שם בעל החשבון">
          <TextInput
            value={ownerName}
            onChange={(e) => setOwnerName(e.target.value)}
          />
        </Field>
        <Field
          label="אימייל בעל החשבון"
          hint="שינוי כתובת הדוא״ל משנה גם את כתובת הכניסה למערכת."
        >
          <TextInput
            type="email"
            dir="ltr"
            value={ownerEmail}
            onChange={(e) => setOwnerEmail(e.target.value)}
          />
        </Field>
        <Field label="טלפון בעל החשבון">
          <TextInput
            dir="ltr"
            value={ownerPhone}
            onChange={(e) => setOwnerPhone(e.target.value)}
          />
        </Field>
      </div>
      {error && <p className="mt-3 text-[13px] text-[var(--color-error)]">{error}</p>}
    </AdminModal>
  );
}

function ExtendTrialDialog({
  currentEnd,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  currentEnd: string | null;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (days: number) => void;
}) {
  const [days, setDays] = React.useState("14");

  return (
    <AdminModal
      title="הארכת ניסיון"
      onClose={onClose}
      footer={
        <>
          <AdminButton
            variant="primary"
            disabled={busy}
            onClick={() => onConfirm(Number(days))}
          >
            {busy ? "מאריך…" : "אישור הארכה"}
          </AdminButton>
          <AdminButton onClick={onClose} disabled={busy}>
            ביטול
          </AdminButton>
        </>
      }
    >
      <p className="mb-3 text-[13px] text-[var(--color-fg-muted)]">
        סיום הניסיון הנוכחי: {formatDate(currentEnd)}
      </p>
      <Field label="מספר ימים להארכה">
        <TextInput
          type="number"
          min={1}
          max={365}
          value={days}
          onChange={(e) => setDays(e.target.value)}
        />
      </Field>
      {error && <p className="mt-3 text-[13px] text-[var(--color-error)]">{error}</p>}
    </AdminModal>
  );
}

function ChangePlanDialog({
  currentPlan,
  currentAmount,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  currentPlan: string;
  currentAmount: number | null;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (plan: string, amount: number | null) => void;
}) {
  const [plan, setPlan] = React.useState(currentPlan);
  const [amount, setAmount] = React.useState(
    currentAmount === null ? "" : String(currentAmount),
  );

  return (
    <AdminModal
      title="שינוי חבילה"
      onClose={onClose}
      footer={
        <>
          <AdminButton
            variant="primary"
            disabled={busy || !plan.trim()}
            onClick={() =>
              onConfirm(plan.trim(), amount === "" ? null : Number(amount))
            }
          >
            {busy ? "שומר…" : "אישור שינוי"}
          </AdminButton>
          <AdminButton onClick={onClose} disabled={busy}>
            ביטול
          </AdminButton>
        </>
      }
    >
      <div className="space-y-3">
        <Field
          label="מזהה חבילה"
          hint={`החבילה הנוכחית: ${currentPlan || "—"}`}
        >
          <TextInput
            dir="ltr"
            value={plan}
            onChange={(e) => setPlan(e.target.value)}
          />
        </Field>
        <Field
          label="סכום חיוב"
          hint="השאירו ריק כדי לא לשנות את הסכום. שינוי כאן אינו מחייב את הלקוח מחדש."
        >
          <TextInput
            type="number"
            min={0}
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
      </div>
      {error && <p className="mt-3 text-[13px] text-[var(--color-error)]">{error}</p>}
    </AdminModal>
  );
}

function ChangeOwnerDialog({
  users,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  users: CustomerDetail["users"];
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (userId: string) => void;
}) {
  const candidates = users.filter((u) => !u.isOwner);
  const [userId, setUserId] = React.useState(candidates[0]?.userId ?? "");

  return (
    <AdminModal
      title="החלפת בעל חשבון"
      onClose={onClose}
      footer={
        <>
          <AdminButton
            variant="primary"
            disabled={busy || !userId}
            onClick={() => onConfirm(userId)}
          >
            {busy ? "משנה…" : "אישור החלפה"}
          </AdminButton>
          <AdminButton onClick={onClose} disabled={busy}>
            ביטול
          </AdminButton>
        </>
      }
    >
      {candidates.length === 0 ? (
        <p className="text-[13px] text-[var(--color-fg-muted)]">
          אין משתמשים נוספים בחברה זו. יש להזמין משתמש לפני החלפת הבעלות.
        </p>
      ) : (
        <Field
          label="בעל החשבון החדש"
          hint="ניתן לבחור רק משתמש שכבר חבר בחברה."
        >
          <Select value={userId} onChange={(e) => setUserId(e.target.value)}>
            {candidates.map((u) => (
              <option key={u.userId} value={u.userId}>
                {[u.name, u.email].filter(Boolean).join(" — ") || u.userId}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {error && <p className="mt-3 text-[13px] text-[var(--color-error)]">{error}</p>}
    </AdminModal>
  );
}

function DisableWorkspaceDialog({
  companyName,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  companyName: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = React.useState("");

  return (
    <AdminModal
      title="השבתת חברה"
      onClose={onClose}
      footer={
        <>
          <AdminButton
            variant="primary"
            disabled={busy}
            onClick={() => onConfirm(reason.trim())}
          >
            {busy ? "משבית…" : "אישור השבתה"}
          </AdminButton>
          <AdminButton onClick={onClose} disabled={busy}>
            ביטול
          </AdminButton>
        </>
      }
    >
      <p className="mb-3 text-[13px] leading-relaxed">
        החברה {companyName} תסומן כמושבתת. הפעולה תירשם ביומן הפעילות.
      </p>
      <Field label="סיבת ההשבתה" hint="נשמר ביומן הפעילות לצורך תיעוד.">
        <TextArea value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {error && <p className="mt-3 text-[13px] text-[var(--color-error)]">{error}</p>}
    </AdminModal>
  );
}

function ConfirmDialog({
  title,
  body,
  confirmLabel,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <AdminModal
      title={title}
      onClose={onClose}
      footer={
        <>
          <AdminButton variant="primary" onClick={onConfirm} disabled={busy}>
            {busy ? "רגע…" : confirmLabel}
          </AdminButton>
          <AdminButton onClick={onClose} disabled={busy}>
            ביטול
          </AdminButton>
        </>
      }
    >
      <p className="text-[13px] leading-relaxed">{body}</p>
      {error && <p className="mt-3 text-[13px] text-[var(--color-error)]">{error}</p>}
    </AdminModal>
  );
}

/* ========================================================================== */
/* Small pieces                                                               */
/* ========================================================================== */

function Row({
  label,
  value,
  noTranslate,
  ltr,
}: {
  label: string;
  value: string;
  noTranslate?: boolean;
  ltr?: boolean;
}) {
  return (
    <div className="flex gap-2">
      <dt className="shrink-0 text-[var(--color-fg-muted)]">{label}:</dt>
      <dd
        className="min-w-0 truncate font-medium"
        translate={noTranslate ? "no" : undefined}
        dir={ltr ? "ltr" : undefined}
      >
        {value}
      </dd>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl bg-[var(--color-bg-soft)] px-3 py-2.5">
      <p className="text-[11px] text-[var(--color-fg-muted)]">{label}</p>
      <p className="mt-0.5 text-[17px] font-semibold">{formatNumber(value)}</p>
    </div>
  );
}

/**
 * §34 — "Before → After". Renders only the keys that actually changed, so a
 * plan change reads `plan: Basic → Pro` rather than dumping the whole row.
 */
export function ChangeSummary({
  before,
  after,
}: {
  before: unknown;
  after: unknown;
}) {
  const b = (before ?? {}) as Record<string, unknown>;
  const a = (after ?? {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter(
    (k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]),
  );
  if (keys.length === 0) return <span>—</span>;

  return (
    <ul className="space-y-0.5">
      {keys.map((k) => (
        <li key={k} className="text-[12px]">
          <span className="text-[var(--color-fg-muted)]">{k}: </span>
          <span dir="ltr" className="inline-block">
            {formatValue(b[k])} → {formatValue(a[k])}
          </span>
        </li>
      ))}
    </ul>
  );
}

function formatValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "כן" : "לא";
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v)) {
    return formatDate(v);
  }
  return String(v);
}
