"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { searchCustomersAction } from "@/app/admin/actions";
import type { CustomerRow } from "@/lib/superadmin/types";

/**
 * §35 — global Super Admin search.
 *
 * Searches company name, owner name, email, phone, workspace id and user id;
 * clicking a result opens the customer detail page.
 *
 * Queries run server-side through an action rather than filtering a preloaded
 * customer list in the browser: the list carries owner emails and phone numbers
 * for every customer, and shipping that to the client on every page load would
 * put the whole customer base in the page payload.
 */
export function AdminSearch() {
  const router = useRouter();
  const [term, setTerm] = React.useState("");
  const [results, setResults] = React.useState<CustomerRow[]>([]);
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const boxRef = React.useRef<HTMLDivElement | null>(null);

  // Debounced so typing a company name is one query, not twelve.
  React.useEffect(() => {
    const q = term.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    const id = setTimeout(() => {
      startTransition(async () => {
        const rows = await searchCustomersAction(q);
        setResults(rows);
        setOpen(true);
      });
    }, 250);
    return () => clearTimeout(id);
  }, [term]);

  React.useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  const go = (teamId: string) => {
    setOpen(false);
    setTerm("");
    router.push(`/admin/customers/${teamId}`);
  };

  return (
    <div ref={boxRef} className="relative max-w-md">
      <input
        value={term}
        onChange={(e) => setTerm(e.target.value)}
        onFocus={() => results.length > 0 && setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (e.key === "Enter" && results[0]) go(results[0].teamId);
        }}
        placeholder="חיפוש לקוח, אימייל, טלפון או מזהה…"
        aria-label="חיפוש בכל המערכת"
        className="h-9 w-full rounded-[10px] border border-[var(--color-border)] bg-[var(--color-bg-soft)] px-3 text-[13px] outline-none transition-colors focus:border-[var(--color-primary)] focus:bg-white"
      />

      {open && (
        <div className="absolute top-11 z-40 w-full overflow-hidden rounded-xl border border-[var(--color-border)] bg-white shadow-lg ltr:left-0 rtl:right-0">
          {pending && results.length === 0 && (
            <p className="px-3 py-3 text-[12px] text-[var(--color-fg-muted)]">
              מחפש…
            </p>
          )}
          {!pending && results.length === 0 && (
            <p className="px-3 py-3 text-[12px] text-[var(--color-fg-muted)]">
              לא נמצאו תוצאות התואמות לסינון.
            </p>
          )}
          <ul className="max-h-80 overflow-y-auto">
            {results.map((r) => (
              <li key={r.teamId}>
                <button
                  type="button"
                  onClick={() => go(r.teamId)}
                  className="flex w-full flex-col items-start gap-0.5 px-3 py-2 text-start transition-colors hover:bg-[var(--color-bg-soft)]"
                >
                  <span className="text-[13px] font-medium text-[var(--color-fg)]">
                    {r.companyName}
                  </span>
                  <span
                    className="text-[12px] text-[var(--color-fg-muted)]"
                    translate="no"
                  >
                    {[r.ownerName, r.ownerEmail].filter(Boolean).join(" · ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
