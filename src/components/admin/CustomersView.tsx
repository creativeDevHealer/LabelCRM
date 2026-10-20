"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { setTestWorkspaceAction } from "@/app/admin/actions";
import {
  AdminButton,
  AdminCard,
  AdminTable,
  ErrorState,
  InfoTip,
  Pill,
  Select,
  Td,
  TextInput,
  Th,
  Tr,
  formatDate,
  formatNumber,
  formatRelative,
} from "@/components/admin/AdminUi";
import { HEALTH_TONE } from "@/components/admin/AdminDashboard";
import {
  HEALTH_LABEL,
  STATUS_HELP,
  STATUS_LABEL,
  WORKSPACE_STATUS_LABEL,
} from "@/lib/superadmin/types";
import type {
  CustomerRow,
  CustomerStatus,
  HealthStatus,
} from "@/lib/superadmin/types";

/* ========================================================================== */
/* §20 — column definitions                                                   */
/* ========================================================================== */

type ColumnKey =
  | "company"
  | "owner"
  | "email"
  | "phone"
  | "users"
  | "plan"
  | "status"
  | "workspaceStatus"
  | "registered"
  | "trialEnds"
  | "subscriptionStart"
  | "cancelled"
  | "lastActivity"
  | "contacts"
  | "ai"
  | "whatsapp"
  | "health";

const COLUMNS: { key: ColumnKey; label: string; defaultOn: boolean }[] = [
  { key: "company", label: "שם החברה", defaultOn: true },
  { key: "owner", label: "בעל החשבון", defaultOn: true },
  { key: "email", label: "אימייל", defaultOn: true },
  { key: "phone", label: "טלפון", defaultOn: false },
  { key: "users", label: "מספר משתמשים", defaultOn: true },
  { key: "plan", label: "חבילה", defaultOn: true },
  { key: "status", label: "סטטוס מנוי", defaultOn: true },
  { key: "workspaceStatus", label: "סטטוס חשבון", defaultOn: false },
  { key: "registered", label: "תאריך הרשמה", defaultOn: true },
  { key: "trialEnds", label: "סיום ניסיון", defaultOn: false },
  { key: "subscriptionStart", label: "תחילת מנוי", defaultOn: false },
  { key: "cancelled", label: "תאריך ביטול", defaultOn: false },
  { key: "lastActivity", label: "פעילות אחרונה", defaultOn: true },
  { key: "contacts", label: "מספר אנשי קשר", defaultOn: false },
  { key: "ai", label: "שימוש ב-AI", defaultOn: false },
  { key: "whatsapp", label: "WhatsApp מחובר", defaultOn: false },
  { key: "health", label: "בריאות", defaultOn: true },
];

const STATUSES: CustomerStatus[] = [
  "trial",
  "paying",
  "cancelled",
  "free",
  "expired",
];
const HEALTHS: HealthStatus[] = ["healthy", "attention", "at_risk"];

const ACTIVITY_OPTIONS = [
  { value: "", label: "הכל" },
  { value: "today", label: "היום" },
  { value: "last7", label: "7 ימים אחרונים" },
  { value: "inactive7", label: "לא פעיל 7 ימים" },
  { value: "inactive14", label: "לא פעיל 14 ימים" },
  { value: "inactive30", label: "לא פעיל 30 ימים" },
] as const;

type SortKey = ColumnKey;

export function CustomersView({
  customers,
  plans,
  initialHealth,
}: {
  customers: CustomerRow[];
  plans: string[];
  initialHealth?: string;
}) {
  const [search, setSearch] = React.useState("");
  const [statuses, setStatuses] = React.useState<Set<CustomerStatus>>(new Set());
  const [healths, setHealths] = React.useState<Set<HealthStatus>>(() =>
    HEALTHS.includes(initialHealth as HealthStatus)
      ? new Set([initialHealth as HealthStatus])
      : new Set(),
  );
  const [plan, setPlan] = React.useState("");
  const [activity, setActivity] = React.useState("");
  const [whatsapp, setWhatsapp] = React.useState("");
  const [ai, setAi] = React.useState("");
  const [minUsers, setMinUsers] = React.useState("");
  const [registeredFrom, setRegisteredFrom] = React.useState("");
  const [registeredTo, setRegisteredTo] = React.useState("");
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  // Test / internal workspaces are hidden unless asked for; they are already
  // left out of every number on the dashboard.
  const [showTest, setShowTest] = React.useState(false);
  // One-click marking from the list. Applied optimistically so the row leaves
  // at once; the refresh then brings the server's view of it.
  const router = useRouter();
  const [flips, setFlips] = React.useState<Map<string, boolean>>(new Map());
  const [markError, setMarkError] = React.useState<string | null>(null);
  const isTest = React.useCallback(
    (c: CustomerRow) => flips.get(c.teamId) ?? c.isTest,
    [flips],
  );
  const markTest = async (c: CustomerRow) => {
    const next = !isTest(c);
    setMarkError(null);
    setFlips((m) => new Map(m).set(c.teamId, next));
    const res = await setTestWorkspaceAction(c.teamId, next);
    if (res.error) {
      setMarkError(res.error);
      setFlips((m) => {
        const copy = new Map(m);
        copy.delete(c.teamId);
        return copy;
      });
      return;
    }
    router.refresh();
  };
  const testCount = React.useMemo(
    () => customers.filter(isTest).length,
    [customers, isTest],
  );
  const [columnsOpen, setColumnsOpen] = React.useState(false);
  const [visible, setVisible] = React.useState<Set<ColumnKey>>(
    () => new Set(COLUMNS.filter((c) => c.defaultOn).map((c) => c.key)),
  );
  const [sort, setSort] = React.useState<{ key: SortKey; asc: boolean }>({
    key: "registered",
    asc: false,
  });

  const DAY = 86_400_000;

  const rows = React.useMemo(() => {
    const term = search.trim().toLowerCase();
    const now = Date.now();

    const filtered = customers.filter((c) => {
      if (isTest(c) && !showTest) return false;
      if (statuses.size && !statuses.has(c.status)) return false;
      if (healths.size && !healths.has(c.health)) return false;
      if (plan && c.plan !== plan) return false;
      if (whatsapp === "connected" && !c.whatsappConnected) return false;
      if (whatsapp === "not_connected" && c.whatsappConnected) return false;
      if (ai === "yes" && !c.aiUsed) return false;
      if (ai === "no" && c.aiUsed) return false;
      if (minUsers && c.userCount < Number(minUsers)) return false;
      if (registeredFrom && c.registeredAt < registeredFrom) return false;
      if (registeredTo && c.registeredAt > `${registeredTo}T23:59:59.999Z`) {
        return false;
      }

      if (activity) {
        const days = c.lastActivityAt
          ? (now - Date.parse(c.lastActivityAt)) / DAY
          : Infinity;
        if (activity === "today" && days > 1) return false;
        if (activity === "last7" && days > 7) return false;
        if (activity === "inactive7" && days <= 7) return false;
        if (activity === "inactive14" && days <= 14) return false;
        if (activity === "inactive30" && days <= 30) return false;
      }

      if (term) {
        const hay = [
          c.companyName,
          c.ownerName,
          c.ownerEmail,
          c.ownerPhone,
          c.teamId,
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });

    const value = (c: CustomerRow, key: SortKey): string | number => {
      switch (key) {
        case "company":
          return c.companyName;
        case "owner":
          return c.ownerName;
        case "email":
          return c.ownerEmail;
        case "phone":
          return c.ownerPhone;
        case "users":
          return c.userCount;
        case "plan":
          return c.plan;
        case "status":
          return c.status;
        case "workspaceStatus":
          return c.workspaceStatus;
        case "registered":
          return c.registeredAt;
        case "trialEnds":
          return c.trialEndsAt ?? "";
        case "subscriptionStart":
          return c.subscriptionStartedAt ?? "";
        case "cancelled":
          return c.cancelledAt ?? "";
        case "lastActivity":
          // Never-active sorts as the oldest possible date rather than as an
          // empty string, so "least recently active" puts them first.
          return c.lastActivityAt ?? "0000";
        case "contacts":
          return c.contactsCount;
        case "ai":
          return c.aiUsed ? 1 : 0;
        case "whatsapp":
          return c.whatsappConnected ? 1 : 0;
        case "health":
          return { at_risk: 0, attention: 1, healthy: 2 }[c.health];
      }
    };

    return [...filtered].sort((a, b) => {
      const av = value(a, sort.key);
      const bv = value(b, sort.key);
      const cmp =
        typeof av === "number" && typeof bv === "number"
          ? av - bv
          : String(av).localeCompare(String(bv), "he");
      return sort.asc ? cmp : -cmp;
    });
  }, [
    customers,
    search,
    statuses,
    healths,
    plan,
    activity,
    whatsapp,
    ai,
    minUsers,
    registeredFrom,
    registeredTo,
    sort,
    showTest,
    isTest,
  ]);

  const toggle = <T,>(set: Set<T>, value: T, apply: (s: Set<T>) => void) => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    apply(next);
  };

  const clearFilters = () => {
    setStatuses(new Set());
    setHealths(new Set());
    setPlan("");
    setActivity("");
    setWhatsapp("");
    setAi("");
    setMinUsers("");
    setRegisteredFrom("");
    setRegisteredTo("");
    setSearch("");
  };

  const activeFilters =
    statuses.size +
    healths.size +
    (plan ? 1 : 0) +
    (activity ? 1 : 0) +
    (whatsapp ? 1 : 0) +
    (ai ? 1 : 0) +
    (minUsers ? 1 : 0) +
    (registeredFrom ? 1 : 0) +
    (registeredTo ? 1 : 0);

  const show = (k: ColumnKey) => visible.has(k);

  const sortable = (key: SortKey, label: string, help?: string) => (
    <Th>
      <span className="inline-flex items-center gap-1.5">
        <button
          type="button"
          onClick={() =>
            setSort((s) => ({ key, asc: s.key === key ? !s.asc : true }))
          }
          className="inline-flex items-center gap-1 hover:text-[var(--color-fg)]"
        >
          {label}
          {sort.key === key && <span aria-hidden>{sort.asc ? "▲" : "▼"}</span>}
        </button>
        {help && <InfoTip text={help} />}
      </span>
    </Th>
  );

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold">לקוחות</h1>
          <p className="mt-0.5 text-[12px] text-[var(--color-fg-muted)]">
            {formatNumber(rows.length)} מתוך{" "}
            {formatNumber(customers.length - (showTest ? 0 : testCount))} חברות
            {!showTest && testCount > 0 && (
              <> · {formatNumber(testCount)} חשבונות בדיקה מוסתרים</>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <TextInput
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="חיפוש…"
            aria-label="חיפוש לקוחות"
            className="w-48"
          />
          <AdminButton
            variant={filtersOpen || activeFilters ? "primary" : "secondary"}
            onClick={() => setFiltersOpen((v) => !v)}
          >
            סינון{activeFilters > 0 ? ` (${activeFilters})` : ""}
          </AdminButton>
          <AdminButton onClick={() => setColumnsOpen((v) => !v)}>
            עמודות
          </AdminButton>
          {testCount > 0 && (
            <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--color-border)] px-3 text-[12px]">
              <input
                type="checkbox"
                checked={showTest}
                onChange={(e) => setShowTest(e.target.checked)}
              />
              הצג חשבונות בדיקה
            </label>
          )}
        </div>
      </header>

      {markError && <ErrorState message={markError} />}

      {columnsOpen && (
        <AdminCard title="עמודות מוצגות">
          <div className="flex flex-wrap gap-2">
            {COLUMNS.map((c) => (
              <label
                key={c.key}
                className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-border)] px-2.5 py-1.5 text-[12px]"
              >
                <input
                  type="checkbox"
                  checked={show(c.key)}
                  onChange={() => toggle(visible, c.key, setVisible)}
                />
                {c.label}
              </label>
            ))}
          </div>
        </AdminCard>
      )}

      {filtersOpen && (
        <AdminCard
          title="סינון"
          action={
            <AdminButton variant="ghost" onClick={clearFilters}>
              ניקוי
            </AdminButton>
          }
        >
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <FilterGroup label="סטטוס">
              <div className="flex flex-wrap gap-1.5">
                {STATUSES.map((s) => (
                  <Chip
                    key={s}
                    active={statuses.has(s)}
                    onClick={() => toggle(statuses, s, setStatuses)}
                  >
                    {STATUS_LABEL[s]}
                  </Chip>
                ))}
              </div>
            </FilterGroup>

            <FilterGroup label="בריאות">
              <div className="flex flex-wrap gap-1.5">
                {HEALTHS.map((h) => (
                  <Chip
                    key={h}
                    active={healths.has(h)}
                    onClick={() => toggle(healths, h, setHealths)}
                  >
                    {HEALTH_LABEL[h]}
                  </Chip>
                ))}
              </div>
            </FilterGroup>

            <FilterGroup label="חבילה">
              <Select value={plan} onChange={(e) => setPlan(e.target.value)}>
                <option value="">הכל</option>
                {plans.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </Select>
            </FilterGroup>

            <FilterGroup label="פעילות אחרונה">
              <Select
                value={activity}
                onChange={(e) => setActivity(e.target.value)}
              >
                {ACTIVITY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </FilterGroup>

            <FilterGroup label="WhatsApp">
              <Select
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
              >
                <option value="">הכל</option>
                <option value="connected">מחובר</option>
                <option value="not_connected">לא מחובר</option>
              </Select>
            </FilterGroup>

            <FilterGroup label="שימוש ב-AI">
              <Select value={ai} onChange={(e) => setAi(e.target.value)}>
                <option value="">הכל</option>
                <option value="yes">כן</option>
                <option value="no">לא</option>
              </Select>
            </FilterGroup>

            <FilterGroup label="מספר משתמשים (מינימום)">
              <TextInput
                type="number"
                min={0}
                value={minUsers}
                onChange={(e) => setMinUsers(e.target.value)}
              />
            </FilterGroup>

            <FilterGroup label="תאריך הרשמה — מ">
              <TextInput
                type="date"
                value={registeredFrom}
                onChange={(e) => setRegisteredFrom(e.target.value)}
              />
            </FilterGroup>

            <FilterGroup label="תאריך הרשמה — עד">
              <TextInput
                type="date"
                value={registeredTo}
                onChange={(e) => setRegisteredTo(e.target.value)}
              />
            </FilterGroup>
          </div>
        </AdminCard>
      )}

      <AdminCard>
        <AdminTable
          empty={
            activeFilters || search
              ? "לא נמצאו תוצאות התואמות לסינון."
              : "אין נתונים להצגה."
          }
          head={
            <>
              {show("company") && sortable("company", "שם החברה")}
              {show("owner") && sortable("owner", "בעל החשבון")}
              {show("email") && <Th>אימייל</Th>}
              {show("phone") && <Th>טלפון</Th>}
              {show("users") && sortable("users", "משתמשים")}
              {show("plan") && sortable("plan", "חבילה")}
              {show("status") && sortable("status", "סטטוס מנוי", STATUS_HELP)}
              {show("workspaceStatus") && <Th>סטטוס חשבון</Th>}
              {show("registered") && sortable("registered", "תאריך הרשמה")}
              {show("trialEnds") && sortable("trialEnds", "סיום ניסיון")}
              {show("subscriptionStart") &&
                sortable("subscriptionStart", "תחילת מנוי")}
              {show("cancelled") && sortable("cancelled", "תאריך ביטול")}
              {show("lastActivity") && sortable("lastActivity", "פעילות אחרונה")}
              {show("contacts") && sortable("contacts", "אנשי קשר")}
              {show("ai") && <Th>AI</Th>}
              {show("whatsapp") && <Th>WhatsApp</Th>}
              {show("health") && sortable("health", "בריאות")}
              <Th>פעולות</Th>
            </>
          }
        >
          {rows.map((c) => (
            <Tr key={c.teamId}>
              {show("company") && (
                <Td>
                  <Link
                    href={`/admin/customers/${c.teamId}`}
                    className="font-medium text-[var(--color-primary-accessible)] hover:underline"
                  >
                    {c.companyName}
                  </Link>
                  {isTest(c) && (
                    <span className="ms-2 rounded-full bg-[var(--color-bg-soft)] px-2 py-0.5 text-[11px] text-[var(--color-fg-muted)]">
                      בדיקה
                    </span>
                  )}
                </Td>
              )}
              {show("owner") && <Td>{c.ownerName || "—"}</Td>}
              {show("email") && (
                <Td>
                  <span translate="no">{c.ownerEmail || "—"}</span>
                </Td>
              )}
              {show("phone") && (
                <Td>
                  <span translate="no" dir="ltr">
                    {c.ownerPhone || "—"}
                  </span>
                </Td>
              )}
              {show("users") && <Td>{formatNumber(c.userCount)}</Td>}
              {show("plan") && <Td>{c.plan || "—"}</Td>}
              {show("status") && (
                <Td>
                  <Pill tone={statusTone(c.status)}>{STATUS_LABEL[c.status]}</Pill>
                </Td>
              )}
              {show("workspaceStatus") && (
                <Td>
                  <Pill tone={c.workspaceStatus === "disabled" ? "red" : "neutral"}>
                    {WORKSPACE_STATUS_LABEL[c.workspaceStatus]}
                  </Pill>
                </Td>
              )}
              {show("registered") && <Td>{formatDate(c.registeredAt)}</Td>}
              {show("trialEnds") && <Td>{formatDate(c.trialEndsAt)}</Td>}
              {show("subscriptionStart") && (
                <Td>{formatDate(c.subscriptionStartedAt)}</Td>
              )}
              {show("cancelled") && <Td>{formatDate(c.cancelledAt)}</Td>}
              {show("lastActivity") && <Td>{formatRelative(c.lastActivityAt)}</Td>}
              {show("contacts") && <Td>{formatNumber(c.contactsCount)}</Td>}
              {show("ai") && <Td>{c.aiUsed ? "כן" : "לא"}</Td>}
              {show("whatsapp") && <Td>{c.whatsappConnected ? "מחובר" : "—"}</Td>}
              {show("health") && (
                <Td>
                  <Pill tone={HEALTH_TONE[c.health]}>{HEALTH_LABEL[c.health]}</Pill>
                </Td>
              )}
              <Td>
                <Link
                  href={`/admin/customers/${c.teamId}`}
                  className="text-[12px] text-[var(--color-primary-accessible)] hover:underline"
                >
                  פתיחה
                </Link>
                <button
                  type="button"
                  onClick={() => void markTest(c)}
                  className="ms-3 text-[12px] text-[var(--color-fg-muted)] hover:text-[var(--color-fg)] hover:underline"
                >
                  {isTest(c) ? "לקוח אמיתי" : "סמן כבדיקה"}
                </button>
              </Td>
            </Tr>
          ))}
        </AdminTable>
      </AdminCard>
    </div>
  );
}

export function statusTone(
  status: CustomerStatus,
): "green" | "violet" | "red" | "neutral" | "amber" {
  switch (status) {
    case "paying":
      return "green";
    case "trial":
      return "violet";
    case "cancelled":
      return "red";
    case "expired":
      return "amber";
    default:
      return "neutral";
  }
}

function FilterGroup({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <p className="mb-1.5 text-[12px] font-medium text-[var(--color-fg-muted)]">
        {label}
      </p>
      {children}
    </div>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors ${
        active
          ? "bg-[var(--color-primary)] text-white"
          : "border border-[var(--color-border)] bg-white text-[var(--color-fg)] hover:bg-[var(--color-bg-soft)]"
      }`}
    >
      {children}
    </button>
  );
}
