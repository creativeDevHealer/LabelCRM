"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AdminButton,
  AdminCard,
  AdminTable,
  Pill,
  Select,
  Td,
  TextInput,
  Th,
  Tr,
  formatDateTime,
} from "@/components/admin/AdminUi";
import { ChangeSummary } from "@/components/admin/CustomerDetailView";
import { AUDIT_ACTION_LABEL, auditActionLabel } from "@/lib/superadmin/types";
import type { AuditEntry, LoginAttempt } from "@/lib/superadmin/types";

const STAGE_LABEL: Record<string, string> = {
  whitelist: "בדיקת הרשאה",
  code_sent: "שליחת קוד",
  verify: "אימות קוד",
  signout: "יציאה",
};

export function AuditView({
  entries,
  logins,
  admins,
  filters,
}: {
  entries: AuditEntry[];
  logins: LoginAttempt[];
  admins: string[];
  filters: {
    adminEmail?: string;
    action?: string;
    from?: string;
    to?: string;
  };
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [tab, setTab] = React.useState<"actions" | "logins">("actions");
  const [draft, setDraft] = React.useState({
    admin: filters.adminEmail ?? "",
    action: filters.action ?? "",
    from: filters.from ?? "",
    to: filters.to ?? "",
  });

  const apply = () => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(draft)) if (v) q.set(k, v);
    router.push(q.toString() ? `${pathname}?${q}` : pathname);
  };

  const clear = () => {
    setDraft({ admin: "", action: "", from: "", to: "" });
    router.push(pathname);
  };

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-[20px] font-semibold">יומן פעילות</h1>
        <p className="mt-0.5 text-[12px] text-[var(--color-fg-muted)]">
          כל פעולה משמעותית שבוצעה על ידי מנהלי Label, וכל ניסיון כניסה לאזור
          הניהול.
        </p>
      </header>

      <div className="flex gap-1 border-b border-[var(--color-border)]">
        {(
          [
            { key: "actions", label: "פעולות אדמין" },
            { key: "logins", label: "היסטוריית כניסות" },
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            aria-current={tab === t.key ? "page" : undefined}
            className={`border-b-2 px-3 py-2 text-[13px] font-medium transition-colors ${
              tab === t.key
                ? "border-[var(--color-primary)] text-[var(--color-primary-accessible)]"
                : "border-transparent text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "actions" && (
        <>
          <AdminCard title="סינון">
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
              <Select
                value={draft.admin}
                onChange={(e) => setDraft({ ...draft, admin: e.target.value })}
                aria-label="אדמין"
              >
                <option value="">כל האדמינים</option>
                {admins.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </Select>

              <Select
                value={draft.action}
                onChange={(e) => setDraft({ ...draft, action: e.target.value })}
                aria-label="פעולה"
              >
                <option value="">כל הפעולות</option>
                {Object.entries(AUDIT_ACTION_LABEL).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </Select>

              <TextInput
                type="date"
                value={draft.from}
                onChange={(e) => setDraft({ ...draft, from: e.target.value })}
                aria-label="מתאריך"
              />
              <TextInput
                type="date"
                value={draft.to}
                onChange={(e) => setDraft({ ...draft, to: e.target.value })}
                aria-label="עד תאריך"
              />

              <div className="flex gap-2">
                <AdminButton variant="primary" onClick={apply}>
                  סינון
                </AdminButton>
                <AdminButton onClick={clear}>ניקוי</AdminButton>
              </div>
            </div>
          </AdminCard>

          <AdminCard>
            <AdminTable
              empty="לא נמצאו תוצאות התואמות לסינון."
              head={
                <>
                  <Th>תאריך ושעה</Th>
                  <Th>אדמין</Th>
                  <Th>חברה</Th>
                  <Th>פעולה</Th>
                  <Th>אובייקט</Th>
                  <Th>פרטים</Th>
                </>
              }
            >
              {entries.map((e) => (
                <Tr key={e.id}>
                  <Td>{formatDateTime(e.createdAt)}</Td>
                  <Td>
                    <span translate="no">{e.adminEmail || "—"}</span>
                  </Td>
                  <Td>
                    {e.teamId ? (
                      <Link
                        href={`/admin/customers/${e.teamId}`}
                        className="text-[var(--color-primary-accessible)] hover:underline"
                      >
                        {e.teamName || e.teamId}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </Td>
                  <Td>{auditActionLabel(e.action)}</Td>
                  <Td>
                    {e.objectType ? (
                      <span className="text-[12px]">
                        {e.objectType}
                        {e.objectId && (
                          <span className="block text-[var(--color-fg-subtle)]">
                            {e.objectId.slice(0, 8)}
                          </span>
                        )}
                      </span>
                    ) : (
                      "—"
                    )}
                  </Td>
                  <Td>
                    <ChangeSummary before={e.beforeValue} after={e.afterValue} />
                  </Td>
                </Tr>
              ))}
            </AdminTable>
          </AdminCard>
        </>
      )}

      {tab === "logins" && (
        <AdminCard
          title="היסטוריית כניסות"
          tooltip="כל ניסיון כניסה לאזור הניהול — מוצלח או נכשל — כולל כתובת IP, דפדפן ומכשיר. ניסיונות שנחסמו בבדיקת ההרשאה מעידים על ניסיון גישה לא מורשה."
        >
          <AdminTable
            empty="אין ניסיוני כניסה להצגה."
            head={
              <>
                <Th>תאריך ושעה</Th>
                <Th>אימייל</Th>
                <Th>שלב</Th>
                <Th>תוצאה</Th>
                <Th>שיטת אימות</Th>
                <Th>כתובת IP</Th>
                <Th>דפדפן / מכשיר</Th>
                <Th>סיבה</Th>
              </>
            }
          >
            {logins.map((l) => (
              <Tr key={l.id}>
                <Td>{formatDateTime(l.createdAt)}</Td>
                <Td>
                  <span translate="no">{l.email || "—"}</span>
                </Td>
                <Td>{STAGE_LABEL[l.stage] ?? l.stage}</Td>
                <Td>
                  <Pill tone={l.success ? "green" : "red"}>
                    {l.success ? "הצלחה" : "כישלון"}
                  </Pill>
                </Td>
                <Td>{l.method === "sms" ? "SMS" : "דוא״ל"}</Td>
                <Td>
                  <span translate="no" dir="ltr">
                    {l.ipAddress || "—"}
                  </span>
                </Td>
                <Td>
                  {[l.browser, l.device].filter(Boolean).join(" / ") || "—"}
                </Td>
                <Td>
                  <span className="text-[12px] text-[var(--color-fg-muted)]">
                    {l.reason || "—"}
                  </span>
                </Td>
              </Tr>
            ))}
          </AdminTable>
        </AdminCard>
      )}
    </div>
  );
}
