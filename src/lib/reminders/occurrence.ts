/**
 * Recurrence occurrence math for reminders.
 *
 * Supports preset patterns (daily/weekly/monthly/yearly) and custom rules
 * stored in `calendar_events.recurrence_rule` when recurrence = 'custom'.
 */

export type CustomRecurrenceRule = {
  interval: number;
  unit: "day" | "week" | "month" | "year";
  /** Day-of-week indices (0=Sun) when unit is week. */
  days: number[];
  endType: "forever" | "on_date" | "after_count";
  endDate: string | null;
  endCount: number | null;
};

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

export function parseCustomRecurrenceRule(
  raw: unknown,
): CustomRecurrenceRule | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const unit = o.unit;
  if (unit !== "day" && unit !== "week" && unit !== "month" && unit !== "year") {
    return null;
  }
  const interval = Number(o.interval);
  if (!Number.isFinite(interval) || interval < 1) return null;
  const days = Array.isArray(o.days)
    ? o.days.map((d) => Number(d)).filter((d) => d >= 0 && d <= 6)
    : [];
  const endType = o.endType;
  if (
    endType !== "forever" &&
    endType !== "on_date" &&
    endType !== "after_count"
  ) {
    return null;
  }
  return {
    interval: Math.floor(interval),
    unit,
    days,
    endType,
    endDate: typeof o.endDate === "string" ? o.endDate : null,
    endCount:
      o.endCount == null || o.endCount === ""
        ? null
        : Math.max(1, Math.floor(Number(o.endCount))),
  };
}

function customEnded(
  firstMs: number,
  occIndex: number,
  occMs: number,
  rule: CustomRecurrenceRule,
): boolean {
  if (rule.endType === "on_date" && rule.endDate) {
    const end = Date.parse(rule.endDate);
    if (!Number.isNaN(end) && occMs > end) return true;
  }
  if (
    rule.endType === "after_count" &&
    rule.endCount != null &&
    occIndex >= rule.endCount
  ) {
    return true;
  }
  void firstMs;
  return false;
}

function advanceCustom(
  firstMs: number,
  rule: CustomRecurrenceRule,
  fromMs: number,
): number | null {
  const first = new Date(firstMs);
  for (let i = 0; i <= 5000; i++) {
    let candidate: Date;
    if (rule.unit === "day") {
      candidate = new Date(firstMs + i * rule.interval * DAY_MS);
    } else if (rule.unit === "week") {
      if (rule.days.length === 0) {
        candidate = new Date(firstMs + i * rule.interval * 7 * DAY_MS);
      } else {
        // Scan forward day-by-day for matching weekday every N weeks.
        const startWeek = startOfWeekMs(firstMs);
        for (let d = 0; d < 366 * 5; d++) {
          const probe = firstMs + d * DAY_MS;
          if (probe < firstMs) continue;
          const weekDiff = Math.floor((startOfWeekMs(probe) - startWeek) / (7 * DAY_MS));
          if (weekDiff % rule.interval !== 0) continue;
          const dow = new Date(probe).getDay();
          if (!rule.days.includes(dow)) continue;
          if (probe >= fromMs && !customEnded(firstMs, i, probe, rule)) {
            return probe;
          }
        }
        return null;
      }
    } else if (rule.unit === "month") {
      candidate = new Date(first);
      candidate.setMonth(first.getMonth() + i * rule.interval);
    } else {
      candidate = new Date(first);
      candidate.setFullYear(first.getFullYear() + i * rule.interval);
    }
    const t = candidate.getTime();
    if (Number.isNaN(t)) continue;
    if (customEnded(firstMs, i, t, rule)) return null;
    if (t >= fromMs) return t;
  }
  return null;
}

function startOfWeekMs(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - d.getDay());
  return d.getTime();
}

export function nextOccurrenceAtOrAfter(
  firstStartIso: string,
  recurrence: RecurrenceKind,
  fromMs: number,
  customRule?: CustomRecurrenceRule | null,
): number | null {
  const firstMs = Date.parse(firstStartIso);
  if (Number.isNaN(firstMs)) return null;

  if (recurrence === "custom") {
    const rule = customRule ?? null;
    if (!rule) return firstMs >= fromMs ? firstMs : null;
    return advanceCustom(firstMs, rule, fromMs);
  }

  if (
    recurrence === "none" ||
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

export function dueRecurringOccurrence(input: {
  firstStartIso: string;
  recurrence: RecurrenceKind;
  reminderMinutes: number;
  nowMs: number;
  lastRemindedIso: string | null;
  customRule?: CustomRecurrenceRule | null;
}): string | null {
  if (!input.reminderMinutes || input.reminderMinutes <= 0) return null;
  const occMs = nextOccurrenceAtOrAfter(
    input.firstStartIso,
    input.recurrence,
    input.nowMs,
    input.customRule,
  );
  if (occMs == null) return null;
  const leadMs = input.reminderMinutes * 60 * 1000;
  if (input.nowMs < occMs - leadMs) return null;
  if (input.nowMs >= occMs) return null;
  const occIso = new Date(occMs).toISOString();
  if (input.lastRemindedIso && Date.parse(input.lastRemindedIso) === occMs) {
    return null;
  }
  return occIso;
}
