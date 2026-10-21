"use client";

import * as React from "react";
import { updateNotificationsAction } from "@/app/dashboard/settings/actions";
import { ButtonSpinner } from "@/components/ui/Spinner";
import { Toast, Toaster, useToast } from "@/components/ui/Toast";
import type {
  NotificationPreferences,
  NotificationPreferencesInput,
} from "@/lib/db/settings-types";

/**
 * Two cards (email + in-app), each with:
 *   - bell icon (visual left)
 *   - title + description (visual right)
 *   - master toggle pinned to the row's RTL end (visual left)
 *   - three sub-option checkboxes
 *   - collapse chevron pinned to the visual right top corner
 *
 * Saves are optimistic — local state updates immediately, then the
 * server action persists. On failure the local state rolls back to the
 * last known good value.
 */
export function NotificationsTab({
  initial,
}: {
  initial: NotificationPreferences;
}) {
  // Local draft state. Toggles + checkboxes only mutate this — no
  // network call. The user explicitly saves with the bottom button,
  // matching the GeneralTab pattern (and just being more professional).
  const [draft, setDraft] = React.useState<NotificationPreferences>(initial);
  const [saved, setSaved] = React.useState<NotificationPreferences>(initial);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const { toast, showToast, dismissToast } = useToast();

  // Dirty = any field in the draft diverges from the last saved version.
  // Compared via JSON since the prefs object is a small flat shape and
  // shallow compare doesn't catch all bool flips elegantly.
  const dirty = React.useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(saved),
    [draft, saved],
  );

  const set = (delta: NotificationPreferencesInput) =>
    setDraft((p) => ({ ...p, ...delta }));

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    let res: Awaited<ReturnType<typeof updateNotificationsAction>>;
    try {
      res = await updateNotificationsAction(draft);
    } catch {
      // The action never answered (network drop) — surface it instead of
      // leaving the spinner running.
      res = { error: "שמירת השינויים נכשלה. נסו שוב." };
    }
    setSaving(false);
    if (res.error || !res.data) {
      const msg = res.error ?? "שמירת השינויים נכשלה. נסו שוב.";
      setError(msg);
      showToast({ message: msg, variant: "error" });
      return;
    }
    setSaved(res.data);
    setDraft(res.data);
    showToast("השינויים נשמרו בהצלחה");
  };

  return (
    <div className="space-y-6 p-4 sm:p-8">
      <Toaster>
        {toast && <Toast {...toast} onDismiss={dismissToast} />}
      </Toaster>
      <header className="border-b border-[var(--color-border-soft)] pb-4 text-right">
        <h2 className="text-[20px] font-bold text-[var(--color-fg)]">
          הגדרות התראות
        </h2>
      </header>

      <NotificationCard
        title="התראות על משימות במייל"
        description="קבל עדכונים ישירות לתיבת הדואר האלקטרוני שלך כאשר משימה חדשה מוקצית לך או כשדד-ליין מתקרב."
        enabled={draft.emailTasksEnabled}
        onEnabledChange={(v) => set({ emailTasksEnabled: v })}
        options={[
          {
            label: "משימה חדשה שהוקצתה לי",
            checked: draft.emailAssigned,
            onChange: (v) => set({ emailAssigned: v }),
          },
          {
            label: "תזכורת 24 שעות לפני דד-ליין",
            checked: draft.emailDueReminder,
            onChange: (v) => set({ emailDueReminder: v }),
          },
          {
            label: "עדכון יומי על משימות פתוחות (סיכום)",
            checked: draft.emailDailySummary,
            onChange: (v) => set({ emailDailySummary: v }),
          },
        ]}
      />

      <NotificationCard
        title="הגדרות התראות"
        description="קבל עדכונים ישירות בהתראות המערכת שלך כאשר משימה חדשה מוקצית לך או כשדד-ליין מתקרב."
        enabled={draft.inappEnabled}
        onEnabledChange={(v) => set({ inappEnabled: v })}
        options={[
          {
            label: "משימה חדשה שהוקצתה לי",
            checked: draft.inappAssigned,
            onChange: (v) => set({ inappAssigned: v }),
          },
          {
            label: "תזכורת 24 שעות לפני דד-ליין",
            checked: draft.inappDueReminder,
            onChange: (v) => set({ inappDueReminder: v }),
          },
          {
            label: "עדכון יומי על משימות פתוחות (סיכום)",
            checked: draft.inappDailySummary,
            onChange: (v) => set({ inappDailySummary: v }),
          },
        ]}
      />

      {/* Save row — status message on the visual right, primary action
          button on the visual left. Same pattern as the General tab so
          both surfaces feel like one system. */}
      <div className="flex items-center justify-between pt-2">
        {/* Success is confirmed by the toast; a failure also stays here
            after the toast fades. */}
        {error ? (
          <span role="alert" className="text-[13px] font-medium text-[#FF2056]">
            {error}
          </span>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving || !dirty}
          aria-busy={saving || undefined}
          className="relative inline-flex h-11 items-center gap-2 rounded-2xl bg-[#0F1115] px-6 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          <span className={saving ? "invisible" : ""}>שמירת שינויים</span>
          <ButtonSpinner loading={saving} />
        </button>
      </div>
    </div>
  );
}

function NotificationCard({
  title,
  description,
  enabled,
  onEnabledChange,
  options,
}: {
  title: string;
  description: string;
  enabled: boolean;
  onEnabledChange: (v: boolean) => void;
  options: {
    label: string;
    checked: boolean;
    onChange: (v: boolean) => void;
  }[];
}) {
  const [open, setOpen] = React.useState(true);

  /* DOM layout matches the design exactly. RTL flex reads right-to-left:
   *
   *   [bell, title/desc]                    [chevron]
   *   visual right                          visual left top
   *                                         [toggle]
   *                                         visual left below
   *
   * The chevron sits in the top-left corner of the card; the toggle pill
   * sits just below it on the same left edge. Title + description align
   * to the right with the bell icon pinned to the visual right edge. */
  return (
    <div className="rounded-2xl bg-[var(--color-bg-soft)]/50 p-5">
      <div className="flex items-start justify-between gap-4">
        {/* Title cluster — visual right (RTL start). DOM order inside:
            bell first (visual right edge) → title block second (to its
            left). */}
        <div className="flex flex-1 items-start gap-3 text-right">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-[var(--color-primary-strong)] shadow-[0_2px_8px_rgba(15,17,21,0.06)]">
            <BellGlyph />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-[15px] font-bold text-[var(--color-fg)]">
              {title}
            </h3>
            <p className="mt-1 text-[12.5px] text-[var(--color-fg-muted)]">
              {description}
            </p>
          </div>
        </div>

        {/* Controls cluster — visual left (RTL end). Vertical stack:
            chevron on top, toggle below, both aligned to the cluster's
            cross-axis start so they sit flush against the left edge. */}
        <div className="flex shrink-0 flex-col items-end gap-3 pt-1">
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-label={`אפשרויות: ${title}`}
            className="grid h-7 w-7 place-items-center rounded-lg text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className={[
                "transition-transform",
                open ? "" : "rotate-180",
              ].join(" ")}
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
          <ToggleSwitch
            checked={enabled}
            onChange={onEnabledChange}
            label={title}
          />
        </div>
      </div>

      {open && (
        <div className="mt-4 space-y-2.5 border-t border-[var(--color-border-soft)] pt-4">
          {options.map((opt, i) => (
            // `justify-start` in RTL flex pushes the cluster to RTL
            // start (visual right). DOM order: checkbox first → sits
            // flush on the right edge, label second → sits to its left.
            // Result reading right-to-left: [✓]  [label]  (empty).
            <label
              key={i}
              className="flex cursor-pointer items-center justify-start gap-2.5 text-right text-[13.5px] text-[var(--color-fg)]"
            >
              <Checkbox
                checked={opt.checked}
                onChange={opt.onChange}
                disabled={!enabled}
                label={opt.label}
              />
              <span>{opt.label}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

// QA BUG-012 — this rendered as a nameless toggle button (aria-pressed, no
// label), so a screen reader announced only "toggle button, pressed". It is a
// switch, and it is named after the card it controls.
function ToggleSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      onClick={() => onChange(!checked)}
      aria-checked={checked}
      aria-label={label}
      className={[
        "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors",
        checked ? "bg-[var(--color-primary)]" : "bg-[var(--color-border)]",
      ].join(" ")}
    >
      <span
        className={[
          "absolute top-0.5 h-6 w-6 rounded-full bg-white shadow-[0_1px_3px_rgba(15,17,21,0.18)] transition-transform",
          // Direction reversed per the design: ON = knob on visual LEFT,
          // OFF = knob on visual RIGHT. Anchored at LTR end (`right-0.5`)
          // so it sits on the right edge when off, and translates left
          // by 22px when on so it lands on the left edge.
          checked ? "right-0.5 translate-x-[-22px]" : "right-0.5",
        ].join(" ")}
      />
    </button>
  );
}

function Checkbox({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  /** Explicit name. The wrapping <label> also names it in browsers, but
   *  accessibility checkers do not credit a label around a role="checkbox"
   *  button (QA BUG-012). */
  label: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={[
        "grid h-5 w-5 shrink-0 place-items-center rounded-full transition-colors",
        checked
          ? "bg-[var(--color-primary)] text-white"
          : "bg-white ring-1 ring-[var(--color-border)]",
        disabled ? "opacity-50" : "",
      ].join(" ")}
    >
      {checked && (
        <svg
          width="11"
          height="11"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M20 6 9 17l-5-5" />
        </svg>
      )}
    </button>
  );
}

function BellGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}
