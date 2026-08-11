"use client";

import * as React from "react";
import { AdminButton } from "@/components/admin/AdminUi";

/**
 * §44 — the console's error state.
 *
 * The most likely cause by far is a missing `SUPABASE_SERVICE_ROLE_KEY`, which
 * `adminDb()` throws for by design. Saying so turns a dead end into a fix.
 */
export default function AdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  React.useEffect(() => {
    console.error("[admin]", error);
  }, [error]);

  const missingKey = error.message.includes("SUPABASE_SERVICE_ROLE_KEY");

  return (
    <div className="mx-auto max-w-lg py-16 text-center">
      <h1 className="text-[18px] font-semibold">
        לא הצלחנו לטעון את הנתונים. נסו שוב.
      </h1>
      {missingKey && (
        <p className="mt-3 rounded-xl bg-[#fef3e2] px-4 py-3 text-[13px] leading-relaxed text-[#96590d]">
          משתנה הסביבה <code dir="ltr">SUPABASE_SERVICE_ROLE_KEY</code> אינו
          מוגדר. אזור הניהול קורא נתונים בין כל הלקוחות ולכן אינו יכול לפעול
          בלעדיו.
        </p>
      )}
      <div className="mt-5 flex justify-center">
        <AdminButton variant="primary" onClick={reset}>
          ניסיון חוזר
        </AdminButton>
      </div>
    </div>
  );
}
