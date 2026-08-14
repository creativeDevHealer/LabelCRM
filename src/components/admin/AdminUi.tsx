"use client";

import * as React from "react";

/**
 * Shared presentation primitives for the Super Admin console.
 *
 * §1 asks the console to reuse "the existing Label UI components as much as
 * possible … The Super Admin should feel like: Label – Admin Mode". The
 * customer app's tables and cards are welded into 1,800-line view components
 * (ContactsView, DashboardView) that carry their own data fetching, drag-drop
 * and filter state — importing those would drag the CRM's domain model into the
 * console. So this module rebuilds the same visual language from the same
 * design tokens (`--color-border`, `--color-primary`, the 16px card radius, the
 * 13px table type) as small, reusable pieces.
 *
 * Everything here is RTL-first and Hebrew-labelled per §2.
 */

/* ========================================================================== */
/* Cards                                                                      */
/* ========================================================================== */

export function AdminCard({
  title,
  tooltip,
  action,
  children,
  className = "",
}: {
  title?: string;
  /** §11 — every metric block carries an info icon explaining it. */
  tooltip?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-2xl border border-[var(--color-border)] bg-white p-5 ${className}`}
    >
      {(title || action) && (
        <header className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            {title && (
              <h2 className="text-[15px] font-semibold text-[var(--color-fg)]">
                {title}
              </h2>
            )}
            {tooltip && <InfoTip text={tooltip} />}
          </div>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

/**
 * §11 — the metric explainer.
 *
 * Opens on hover AND on click: hover alone is unreachable on the phones §37
 * requires the dashboard to work on, and a tooltip explaining how churn is
 * calculated is exactly the thing someone reads on a phone.
 */
export function InfoTip({ text }: { text: string }) {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();

  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label="הסבר על המדד"
        aria-describedby={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
        onBlur={() => setOpen(false)}
        className="grid h-4 w-4 place-items-center rounded-full border border-[var(--color-border)] text-[10px] font-bold text-[var(--color-fg-muted)] transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-primary-accessible)]"
      >
        i
      </button>
      {open && (
        <span
          id={id}
          role="tooltip"
          className="absolute top-6 z-30 w-60 rounded-xl bg-[var(--color-fg)] px-3 py-2 text-[12px] leading-relaxed text-white shadow-lg ltr:left-0 rtl:right-0"
        >
          {text}
        </span>
      )}
    </span>
  );
}

/* ========================================================================== */
/* KPI cards (§10)                                                            */
/* ========================================================================== */

export function KpiGrid({ children }: { children: React.ReactNode }) {
  // §38 — two cards per row on a phone, scaling up to four on desktop.
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
      {children}
    </div>
  );
}

export function KpiCard({
  label,
  value,
  tooltip,
  delta,
  tone = "neutral",
}: {
  label: string;
  value: string;
  tooltip: string;
  /** Period-over-period change, already formatted (e.g. "+12%"). */
  delta?: string;
  tone?: "neutral" | "good" | "bad";
}) {
  const deltaColor =
    tone === "good"
      ? "text-[var(--color-success)]"
      : tone === "bad"
        ? "text-[var(--color-error)]"
        : "text-[var(--color-fg-muted)]";

  return (
    <div className="rounded-2xl border border-[var(--color-border)] bg-white p-4">
      <div className="mb-2 flex items-start justify-between gap-1">
        <span className="text-[12px] font-medium text-[var(--color-fg-muted)]">
          {label}
        </span>
        <InfoTip text={tooltip} />
      </div>
      <div className="flex items-baseline gap-2">
        <span className="text-[24px] font-semibold leading-none text-[var(--color-fg)]">
          {value}
        </span>
        {delta && (
          <span className={`text-[12px] font-medium ${deltaColor}`}>{delta}</span>
        )}
      </div>
    </div>
  );
}

/* ========================================================================== */
/* Tables (§20, §27, §33, §34)                                                */
/* ========================================================================== */

/**
 * §38 — "Responsive cards or horizontal scrolling". Wide admin tables scroll
 * horizontally inside their own container so the page body never does.
 */
export function AdminTable({
  head,
  children,
  empty,
}: {
  head: React.ReactNode;
  children: React.ReactNode;
  /** Rendered instead of the body when there are no rows (§44). */
  empty?: string;
}) {
  const hasRows = React.Children.count(children) > 0;
  return (
    <div className="scrollbar-modern -mx-5 overflow-x-auto px-5">
      <table className="w-full min-w-[720px] border-collapse text-[13px]">
        <thead>
          <tr className="border-b border-[var(--color-border)]">{head}</tr>
        </thead>
        <tbody>
          {hasRows ? (
            children
          ) : (
            <tr>
              <td
                colSpan={99}
                className="py-10 text-center text-[13px] text-[var(--color-fg-muted)]"
              >
                {empty ?? "אין נתונים להצגה."}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Tailwind scans source for literal class names, so the alignment classes have
 *  to appear whole rather than as `text-${align}`. */
const ALIGN = {
  start: "text-start",
  end: "text-end",
  center: "text-center",
} as const;

export function Th({
  children,
  align = "start",
}: {
  children?: React.ReactNode;
  align?: "start" | "end" | "center";
}) {
  return (
    <th
      className={`whitespace-nowrap px-3 py-2.5 text-[12px] font-medium text-[var(--color-fg-muted)] ${ALIGN[align]}`}
      scope="col"
    >
      {children}
    </th>
  );
}

export function Td({
  children,
  align = "start",
  className = "",
}: {
  children?: React.ReactNode;
  align?: "start" | "end" | "center";
  className?: string;
}) {
  return (
    <td
      className={`px-3 py-2.5 text-[13px] text-[var(--color-fg)] ${ALIGN[align]} ${className}`}
    >
      {children}
    </td>
  );
}

export function Tr({
  children,
  onClick,
}: {
  children: React.ReactNode;
  onClick?: () => void;
}) {
  return (
    <tr
      onClick={onClick}
      className={`border-b border-[var(--color-border-soft)] ${
        onClick ? "cursor-pointer transition-colors hover:bg-[var(--color-bg-soft)]" : ""
      }`}
    >
      {children}
    </tr>
  );
}

/* ========================================================================== */
/* Status pills                                                               */
/* ========================================================================== */

export type PillTone = "neutral" | "green" | "amber" | "red" | "violet" | "blue";

const PILL_TONES: Record<PillTone, string> = {
  neutral: "bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)]",
  green: "bg-[#e8f8f0] text-[#0f7a4a]",
  amber: "bg-[#fef3e2] text-[#96590d]",
  red: "bg-[#fdeaea] text-[#b42318]",
  violet: "bg-[var(--color-primary-bg)] text-[var(--color-primary-accessible)]",
  blue: "bg-[#e8f4fd] text-[#0b5f9e]",
};

export function Pill({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: PillTone;
}) {
  return (
    <span
      className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-medium ${PILL_TONES[tone]}`}
    >
      {children}
    </span>
  );
}

/* ========================================================================== */
/* Buttons                                                                    */
/* ========================================================================== */

/**
 * The console's compact button. Deliberately not `@/components/ui/Button`:
 * that one is 52px tall and full-width by default — right for an auth form,
 * far too heavy for a toolbar with six controls in a row.
 */
export function AdminButton({
  variant = "secondary",
  className = "",
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
}) {
  const styles = {
    primary:
      "bg-[var(--color-primary)] text-white hover:bg-[var(--color-primary-strong)]",
    secondary:
      "border border-[var(--color-border)] bg-white text-[var(--color-fg)] hover:bg-[var(--color-bg-soft)]",
    ghost: "text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]",
    danger: "border border-[#f3c3c0] bg-white text-[#b42318] hover:bg-[#fdeaea]",
  }[variant];

  // Same override trap as `control()` above: a baked-in `h-9` cannot be beaten
  // by appending `h-11`, because Tailwind orders same-property utilities by
  // stylesheet position rather than by their order in the attribute. Drop each
  // default only when the caller supplies its counterpart.
  const has = (re: RegExp) => re.test(className);
  const base = [
    "inline-flex items-center justify-center gap-1.5 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60",
    has(/(^|\s)h-\S/) ? "" : "h-9",
    has(/(^|\s)rounded-\S/) ? "" : "rounded-[10px]",
    has(/(^|\s)px-\S/) ? "" : "px-3.5",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button {...rest} className={`${base} ${styles} ${className}`} />
  );
}

/* ========================================================================== */
/* Form fields                                                                */
/* ========================================================================== */

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-[var(--color-fg)]">
        {label}
      </span>
      {children}
      {hint && (
        <span className="mt-1 block text-[12px] text-[var(--color-fg-muted)]">
          {hint}
        </span>
      )}
    </label>
  );
}

const CONTROL =
  "h-10 rounded-[10px] border border-[var(--color-border)] bg-white px-3 text-[13px] text-[var(--color-fg)] outline-none transition-colors focus:border-[var(--color-primary)]";

/**
 * Compose the control classes, defaulting to full width.
 *
 * `w-full` used to live inside CONTROL, which made it impossible to override:
 * Tailwind resolves two utilities that set the same property by their order in
 * the generated stylesheet, NOT by their order in the class attribute. So
 * `class="w-full w-40"` still rendered full width, and every caller that passed
 * a width — the dashboard's custom date range, the customers search box — was
 * silently stretched to fill its row.
 *
 * Now the default is only applied when the caller has not supplied a width of
 * their own.
 */
function control(extra = ""): string {
  const callerSetsWidth = /(^|\s)(w-|min-w-|max-w-)\S/.test(extra);
  return `${CONTROL}${callerSetsWidth ? "" : " w-full"} ${extra}`;
}

export function TextInput(
  props: React.InputHTMLAttributes<HTMLInputElement>,
) {
  return <input {...props} className={control(props.className)} />;
}

export function TextArea(
  props: React.TextareaHTMLAttributes<HTMLTextAreaElement>,
) {
  return (
    <textarea
      {...props}
      className={`min-h-24 w-full rounded-[10px] border border-[var(--color-border)] bg-white px-3 py-2 text-[13px] leading-relaxed text-[var(--color-fg)] outline-none transition-colors focus:border-[var(--color-primary)] ${props.className ?? ""}`}
    />
  );
}

export function Select({
  children,
  ...rest
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...rest} className={control(rest.className)}>
      {children}
    </select>
  );
}

/* ========================================================================== */
/* States (§44)                                                               */
/* ========================================================================== */

export function EmptyState({ message }: { message: string }) {
  return (
    <p className="py-10 text-center text-[13px] text-[var(--color-fg-muted)]">
      {message}
    </p>
  );
}

export function ErrorState({
  message = "לא הצלחנו לטעון את הנתונים. נסו שוב.",
}: {
  message?: string;
}) {
  return (
    <p className="rounded-xl bg-[#fdeaea] px-4 py-3 text-[13px] text-[#b42318]">
      {message}
    </p>
  );
}

/**
 * "These activity figures can't see that far back."
 *
 * Every active-workspace / active-user / DAU-WAU-MAU number is computed from
 * `analytics_events`, which only started recording when this console shipped.
 * Ask for a range that begins earlier and the uncovered days contribute zero —
 * the arithmetic is right, the history simply isn't there. Unlabelled, that
 * zero reads as "our customers stopped using the product", which is the exact
 * wrong conclusion.
 *
 * Renders nothing once the range is fully covered, so it retires itself as
 * history accumulates instead of becoming permanent furniture.
 */
export function TrackingCoverageNote({
  trackingSince,
  rangeFrom,
}: {
  /** ISO timestamp of the earliest recorded event, or null if none. */
  trackingSince: string | null;
  /** Inclusive YYYY-MM-DD start of the selected range. */
  rangeFrom: string;
}) {
  if (!trackingSince) return null;
  // Compare on the date, not the instant: a range starting the same day the
  // first event landed is "covered" for this purpose.
  const startedOn = trackingSince.slice(0, 10);
  if (startedOn <= rangeFrom) return null;

  return (
    <p className="rounded-xl bg-[var(--color-bg-soft)] px-3 py-2 text-[12px] leading-relaxed text-[var(--color-fg-muted)]">
      נתוני הפעילות נאספים מ-{formatDate(trackingSince)}. הטווח שנבחר מתחיל
      מוקדם יותר, ולכן מדדי הפעילות (חברות פעילות, משתמשים פעילים, DAU/WAU/MAU)
      משקפים רק את התקופה שמאז. שאר הנתונים בעמוד — הרשמות, מנויים והכנסות —
      מלאים לכל הטווח.
    </p>
  );
}

export function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-hidden>
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-9 animate-pulse rounded-lg bg-[var(--color-bg-soft)]"
        />
      ))}
    </div>
  );
}

/* ========================================================================== */
/* Modal                                                                      */
/* ========================================================================== */

export function AdminModal({
  title,
  onClose,
  children,
  footer,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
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
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className={`max-h-[92dvh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 sm:rounded-2xl ${
          wide ? "sm:max-w-2xl" : "sm:max-w-md"
        }`}
      >
        <header className="mb-4 flex items-center justify-between">
          <h2 className="text-[16px] font-semibold">{title}</h2>
          <AdminButton variant="ghost" onClick={onClose} aria-label="סגירה">
            ✕
          </AdminButton>
        </header>
        {children}
        {footer && <footer className="mt-5 flex justify-start gap-2">{footer}</footer>}
      </div>
    </div>
  );
}

/* ========================================================================== */
/* Formatting                                                                 */
/* ========================================================================== */

export function formatNumber(n: number): string {
  return new Intl.NumberFormat("he-IL", { maximumFractionDigits: 0 }).format(n);
}

export function formatMoney(n: number, currency = "ILS"): string {
  return new Intl.NumberFormat("he-IL", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(n);
}

export function formatPercent(n: number): string {
  return `${new Intl.NumberFormat("he-IL", { maximumFractionDigits: 1 }).format(n)}%`;
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("he-IL", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.toLocaleDateString("he-IL", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
  })} ${d.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })}`;
}

/** "לפני 3 ימים" — relative time reads faster than a date in an activity
 *  column, which is the only place §20 and §33 use it. */
export function formatRelative(iso: string | null | undefined): string {
  if (!iso) return "מעולם לא";
  const ms = Date.now() - Date.parse(iso);
  if (Number.isNaN(ms)) return "—";
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return "עכשיו";
  if (mins < 60) return `לפני ${mins} דק׳`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `לפני ${hours} שע׳`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `לפני ${days} ימים`;
  const months = Math.floor(days / 30);
  if (months < 12) return `לפני ${months} חודשים`;
  return `לפני ${Math.floor(months / 12)} שנים`;
}
