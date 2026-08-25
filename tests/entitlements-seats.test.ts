import { describe, it, expect } from "vitest";
import {
  extraSeats,
  planAmount,
  seatAmount,
  seatBreakdown,
  seatPrice,
} from "@/lib/entitlements/seats";
import { INCLUDED_SEATS, SEAT_PRICE_MONTHLY } from "@/lib/entitlements/plans";

/**
 * Dev Corrections §10–§12 — paid seats.
 *
 * §12 gives a worked example, which is the test that matters most here: get
 * the arithmetic wrong and every customer with a team is billed incorrectly.
 */

describe("§12 worked example", () => {
  it("bills צמיחה with 3 active users at ₪187/month", () => {
    // Plan: צמיחה – ₪129. Account has 3 active users.
    //   - First user included.
    //   - 2 additional active users.
    //   - 2 × ₪29.
    // Total: ₪187 לחודש
    const b = seatBreakdown("growth", "monthly", 3);
    expect(b.planAmount).toBe(129);
    expect(b.extraSeats).toBe(2);
    expect(b.seatPrice).toBe(29);
    expect(b.seatAmount).toBe(58);
    expect(b.total).toBe(187);
  });
});

describe("included seat (§10)", () => {
  it("charges nothing extra for a workspace of one", () => {
    expect(extraSeats(1)).toBe(0);
    expect(seatAmount(1, "monthly")).toBe(0);
    expect(seatBreakdown("basic", "monthly", 1).total).toBe(79);
  });

  it("never bills a negative number of seats", () => {
    // A failed roster read clamps to the included seat; this guards the
    // arithmetic in case a caller passes 0 anyway.
    expect(extraSeats(0)).toBe(0);
    expect(seatAmount(0, "monthly")).toBe(0);
  });

  it("includes exactly one seat in every plan", () => {
    expect(INCLUDED_SEATS).toBe(1);
    for (const plan of ["basic", "growth", "advanced"]) {
      expect(seatBreakdown(plan, "monthly", 1).seatAmount).toBe(0);
    }
  });
});

describe("seat pricing across plans (§10)", () => {
  it("charges ₪29 per extra user on every plan", () => {
    // §10: "This applies to: בסיסי / צמיחה / מתקדם."
    expect(SEAT_PRICE_MONTHLY).toBe(29);
    for (const plan of ["basic", "growth", "advanced"]) {
      const b = seatBreakdown(plan, "monthly", 4);
      expect(b.extraSeats).toBe(3);
      expect(b.seatAmount).toBe(87);
      expect(b.total).toBe(planAmount(plan, "monthly") + 87);
    }
  });

  it("discounts yearly seats in step with yearly plans", () => {
    // The spec only prices seats monthly. Charging full freight annually would
    // mean the per-seat cost silently RISES when a customer commits longer.
    const monthlyRate = seatPrice("monthly");
    const yearlyRate = seatPrice("yearly");
    expect(yearlyRate).toBeLessThan(monthlyRate * 12);
    // Same 40% discount the plan prices carry.
    expect(yearlyRate).toBeCloseTo(monthlyRate * 12 * 0.6, 2);
  });
});

describe("rounding", () => {
  it("never emits sub-agora amounts", () => {
    // Checked on the decimal representation rather than via `value * 100`:
    // that multiplication reintroduces the very float error it is meant to
    // detect (1137.6 * 100 === 113759.99999999999), so it would fail on
    // amounts that are already correctly rounded.
    const atMostTwoDecimals = /^-?\d+(\.\d{1,2})?$/;
    for (const seats of [1, 2, 3, 7, 12, 50]) {
      for (const cadence of ["monthly", "yearly"] as const) {
        const b = seatBreakdown("growth", cadence, seats);
        for (const value of [
          b.planAmount,
          b.seatAmount,
          b.total,
          b.seatPrice,
        ]) {
          expect(Number.isFinite(value)).toBe(true);
          expect(String(value)).toMatch(atMostTwoDecimals);
        }
      }
    }
  });

  it("keeps total equal to plan + seats", () => {
    for (const seats of [1, 5, 23]) {
      const b = seatBreakdown("advanced", "monthly", seats);
      expect(b.total).toBeCloseTo(b.planAmount + b.seatAmount, 2);
    }
  });
});

describe("unknown plan", () => {
  it("prices the plan at zero but still bills the seats", () => {
    // A seat charge is real money owed regardless of which plan row we failed
    // to recognise; dropping it would under-bill silently.
    const b = seatBreakdown("nonexistent", "monthly", 3);
    expect(b.planAmount).toBe(0);
    expect(b.seatAmount).toBe(58);
  });
});
