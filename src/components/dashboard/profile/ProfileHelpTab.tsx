"use client";

import * as React from "react";
import {
  getWalkthroughStateAction,
  resetWalkthroughsAction,
  setWalkthroughsDisabledAction,
} from "@/app/dashboard/walkthrough-actions";
import { ButtonSpinner } from "@/components/ui/Spinner";
import { resetLocalSeen } from "@/lib/walkthrough/local-seen";

/**
 * עזרה והדרכות — Dev Corrections §19.
 *
 * §19 ends with "We should allow tutorials to be enabled again later through
 * the Help area." Without this, the opt-out inside the walkthrough is a
 * one-way door, and a user who dismissed the tours on day one — or an admin
 * setting up a workspace for someone else — can never get them back.
 *
 * Two controls, because "off" and "show them again" are different requests:
 *
 *   toggle  turns automatic walkthroughs on or off, matching the §19 flag.
 *   replay  clears the seen-map so the tours actually run again. Someone who
 *           asks for the tutorials back means "show me", not "remember that I
 *           already saw everything".
 */
export function ProfileHelpTab() {
  const [loading, setLoading] = React.useState(true);
  const [disabled, setDisabled] = React.useState(false);
  const [busy, setBusy] = React.useState<"toggle" | "replay" | null>(null);
  const [note, setNote] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      const state = await getWalkthroughStateAction();
      if (cancelled) return;
      setDisabled(state.disabled);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = async () => {
    const next = !disabled;
    setBusy("toggle");
    setNote(null);
    // Optimistic, reverted on failure — the switch must not lag behind the
    // finger that moved it.
    setDisabled(next);
    const res = await setWalkthroughsDisabledAction(next);
    if (res.error) {
      setDisabled(!next);
      setNote("שמירת ההגדרה נכשלה. נסו שוב.");
    }
    setBusy(null);
  };

  const replay = async () => {
    setBusy("replay");
    setNote(null);
    const res = await resetWalkthroughsAction();
    if (res.error) {
      setNote("איפוס ההדרכות נכשל. נסו שוב.");
      setBusy(null);
      return;
    }
    resetLocalSeen();
    setDisabled(false);
    setBusy(null);
    setNote("ההדרכות יופיעו שוב במסכים הבאים שתפתחו.");
  };

  return (
    <div dir="rtl" className="p-6 sm:p-8">
      <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
        הדרכות והסברים
      </h2>
      <p className="mt-1.5 text-[13.5px] leading-relaxed text-[var(--color-fg-muted)]">
        Label מציגה הסבר קצר בכניסה הראשונה לכל מסך. אפשר לכבות את ההסברים
        האוטומטיים או להפעיל אותם מחדש בכל שלב.
      </p>

      <div className="mt-6 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-4 rounded-2xl border border-[var(--color-border-soft)] bg-white p-4">
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-[var(--color-fg)]">
              הצגת הדרכות אוטומטיות
            </div>
            <p className="mt-0.5 text-[12.5px] leading-relaxed text-[var(--color-fg-muted)]">
              הסבר קצר יופיע בפעם הראשונה שתיכנסו למסך חדש.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={!disabled}
            aria-label="הצגת הדרכות אוטומטיות"
            disabled={loading || busy !== null}
            onClick={toggle}
            className={[
              "relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-60",
              !disabled
                ? "bg-[var(--color-primary)]"
                : "bg-[var(--color-border)]",
            ].join(" ")}
          >
            <span
              aria-hidden="true"
              className={[
                "absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-[right]",
                // RTL: "on" sits at the right-hand end of the track.
                !disabled ? "right-1" : "right-6",
              ].join(" ")}
            />
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 rounded-2xl border border-[var(--color-border-soft)] bg-white p-4">
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-[var(--color-fg)]">
              הצגת ההדרכות מחדש
            </div>
            <p className="mt-0.5 text-[12.5px] leading-relaxed text-[var(--color-fg-muted)]">
              מאפס את ההדרכות שכבר ראיתם, כולל ההדרכה הראשונית.
            </p>
          </div>
          <button
            type="button"
            onClick={replay}
            disabled={loading || busy !== null}
            className="relative inline-flex h-10 shrink-0 items-center justify-center rounded-full border border-[var(--color-border)] bg-white px-5 text-[13.5px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:opacity-60"
          >
            <span className={busy === "replay" ? "invisible" : ""}>
              הצג שוב
            </span>
            <ButtonSpinner loading={busy === "replay"} />
          </button>
        </div>
      </div>

      {note && (
        <p
          role="status"
          className="mt-4 text-[13px] font-medium text-[var(--color-fg-muted)]"
        >
          {note}
        </p>
      )}
    </div>
  );
}
