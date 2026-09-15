"use client";

import * as React from "react";
import { exitWorkspaceAction } from "@/app/admin/actions";
import type { ActiveImpersonation } from "@/lib/superadmin/impersonation";

/**
 * §23 / §24 — the banner shown while a Super Admin is inside a customer
 * workspace.
 *
 * Deliberately loud and non-dismissible. An admin who forgets which workspace
 * they are in is exactly how customer data gets edited by accident, and §24
 * calls for a *persistent* banner.
 *
 * The read-only variant is a statement of fact, not a warning to be heeded:
 * `mode = 'view'` is excluded from `writable_team_ids` in the database, so
 * writes are refused by Postgres regardless of what the UI offers.
 */
export function ImpersonationBanner({
  impersonation,
}: {
  impersonation: ActiveImpersonation;
}) {
  const [exiting, setExiting] = React.useState(false);
  const readOnly = impersonation.mode === "view";

  const exit = () => {
    setExiting(true);
    void exitWorkspaceAction();
  };

  return (
    <div
      role="status"
      className={`flex flex-wrap items-center gap-3 px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] text-[13px] font-medium lg:px-6 ${
        readOnly ? "bg-[#0b5f9e] text-white" : "bg-[#96590d] text-white"
      }`}
    >
      <span className="min-w-0 flex-1">
        {readOnly
          ? `אתה צופה כעת במערכת של ${impersonation.teamName} — במצב צפייה בלבד`
          : `מצב Super Admin — ${impersonation.teamName}. כל פעולה נרשמת ביומן הפעילות.`}
      </span>
      <button
        type="button"
        onClick={exit}
        disabled={exiting}
        className="rounded-lg bg-white/20 px-3 py-1.5 text-[12px] transition-colors hover:bg-white/30 disabled:opacity-60"
      >
        {exiting ? "יוצא…" : "יציאה"}
      </button>
    </div>
  );
}
