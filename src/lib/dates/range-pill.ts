/**
 * The compact date-range label shown on a picker's trigger button.
 *
 * WHY THIS EXISTS
 * Both range pickers (the Super Admin filter and the CRM dashboard's) formatted
 * this as bare `DD/MM`. That was fine while the longest range was a quarter.
 * Once year-long ranges arrived it started rendering the three-year window
 * `2023-08-15 → 2026-08-14` as:
 *
 *     15/08 - 14/08
 *
 * which reads as a range of one day in the wrong direction. The year is not
 * decoration here — without it the label is actively misleading.
 *
 * The rule: drop the year only when it cannot be misread, i.e. when both ends
 * fall inside the current calendar year. Otherwise both ends carry a two-digit
 * year, so the two halves stay visually symmetric.
 *
 * Pure and client-safe; `today` is injectable so the behaviour is testable
 * without freezing the clock.
 */

/** `YYYY-MM-DD` → `DD/MM` or `DD/MM/YY`. */
function part(iso: string, withYear: boolean): string {
  const [y = "", m = "", d = ""] = iso.split("-");
  return withYear ? `${d}/${m}/${y.slice(2)}` : `${d}/${m}`;
}

export function formatRangePill(
  from: string,
  to: string,
  today: Date = new Date(),
): string {
  const currentYear = String(today.getFullYear());
  // Both ends in this year → the year adds nothing a reader needs.
  const sameCurrentYear =
    from.slice(0, 4) === currentYear && to.slice(0, 4) === currentYear;
  return `${part(from, !sameCurrentYear)} - ${part(to, !sameCurrentYear)}`;
}
