/**
 * Recurrence occurrence math for reminders.
 *
 * Pure + dependency-free so it's unit-testable and safe to import anywhere.
 * Mirrors the recurrence presets used by the calendar UI
 * (none | daily | weekly | monthly | yearly | custom). "custom" has no
 * defined rule yet, so it's treated as non-recurring here.
 */

export type RecurrenceKind =
  | "none"
  | "daily"
  | "weekly"
  | "monthly"
  | "yearly"
  | "custom"
  | string
  | null;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The first occurrence start (ms) that is >= `fromMs`, given the event's
 * first start and its recurrence. Returns null when there is none (e.g.
 * a non-recurring event whose single start is already before `fromMs`,
 * or an unsupported/custom rule).
 */
export function nextOccurrenceAtOrAfter(
  firstStartIso: string,
  recurrence: RecurrenceKind,
  fromMs: number,
): number | null {
  const firstMs = Date.parse(firstStartIso);
  if (Number.isNaN(firstMs)) return null;

  // Non-recurring (or custom, until a rule is defined): only the literal
  // start counts.
  if (
    recurrence === "none" ||
    recurrence === "custom" ||
    recurrence == null ||
    (recurrence !== "daily" &&
      recurrence !== "weekly" &&
      recurrence !== "monthly" &&
      recurrence !== "yearly")
  ) {
    return firstMs >= fromMs ? firstMs : null;
  }

  if (fromMs <= firstMs) return firstMs;

  if (recurrence === "daily" || recurrence === "weekly") {
    const step = recurrence === "daily" ? DAY_MS : 7 * DAY_MS;
    const elapsed = fromMs - firstMs;
    const n = Math.ceil(elapsed / step);
    return firstMs + n * step;
  }

  // monthly / yearly — step with real calendar math so day-of-month and
  // DST are handled by the Date engine. Bounded loop as a safety belt.
  const first = new Date(firstMs);
  for (let i = 1; i <= 1200; i++) {
    const d = new Date(first);
    if (recurrence === "monthly") {
      d.setMonth(first.getMonth() + i);
    } else {
      d.setFullYear(first.getFullYear() + i);
    }
    if (d.getTime() >= fromMs) return d.getTime();
  }
  return null;
}

/**
 * Given an event that recurs, decide whether a reminder should fire *now*.
 * Returns the occurrence start (ISO) to remind for, or null if not due.
 *
 * A reminder is due when the current time has entered the lead window of
 * the next occurrence (`occurrence - reminderMinutes <= now < occurrence`)
 * and we haven't already reminded for that exact occurrence.
 */
export function dueRecurringOccurrence(input: {
  firstStartIso: string;
  recurrence: RecurrenceKind;
  reminderMinutes: number;
  nowMs: number;
  lastRemindedIso: string | null;
}): string | null {
  if (!input.reminderMinutes || input.reminderMinutes <= 0) return null;
  const occMs = nextOccurrenceAtOrAfter(
    input.firstStartIso,
    input.recurrence,
    input.nowMs,
  );
  if (occMs == null) return null;
  const leadMs = input.reminderMinutes * 60 * 1000;
  if (input.nowMs < occMs - leadMs) return null; // not in the lead window yet
  if (input.nowMs >= occMs) return null; // occurrence already started
  const occIso = new Date(occMs).toISOString();
  if (input.lastRemindedIso && Date.parse(input.lastRemindedIso) === occMs) {
    return null; // already reminded for this occurrence
  }
  return occIso;
}
