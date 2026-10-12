import { describe, it, expect } from "vitest";
import {
  BILLING_PLANS,
  FAIR_USE_FOOTNOTE,
  SEAT_PRICING_NOTE,
  UNLIMITED_LABEL,
} from "@/lib/db/settings-types";
import {
  FAIR_USE_CEILING,
  MONTHLY_METRICS,
  PLAN_ENTITLEMENTS,
  PLAN_IDS,
  fairUseCeiling,
  planEntitlements,
  planHasFeature,
  planQuota,
} from "@/lib/entitlements/plans";

/**
 * Dev Corrections §2–§8 — the plan catalogue and its entitlements.
 *
 * These pin the SPEC's numbers, not the code's. If a figure here changes, it
 * should be because the pricing changed, and this file is where that decision
 * gets recorded rather than quietly diffed into a component.
 */

describe("plan catalogue (§2.1, §3–§5)", () => {
  it("has exactly the three plans the spec names, at its prices", () => {
    expect(BILLING_PLANS.map((p) => p.id)).toEqual([
      "basic",
      "growth",
      "advanced",
    ]);
    expect(BILLING_PLANS.map((p) => p.name)).toEqual([
      "בסיסי",
      "צמיחה",
      "מתקדם",
    ]);
    expect(BILLING_PLANS.map((p) => p.priceMonthly)).toEqual([79, 129, 199]);
  });

  it("never shows the English plan names to the user (§2.1)", () => {
    // "English references such as Basic / Growth / Advanced ... should not
    // appear in the Hebrew front-end." The ids are internal; nothing rendered
    // may carry them.
    for (const plan of BILLING_PLANS) {
      const rendered = [
        plan.name,
        plan.description,
        ...plan.features.map((f) => f.label),
      ].join(" ");
      expect(rendered).not.toMatch(/\b(Basic|Growth|Advanced)\b/);
    }
  });

  it("marks only projects unavailable on בסיסי (§3, WhatsApp + broadcasts added 2026-10-01)", () => {
    const basic = BILLING_PLANS.find((p) => p.id === "basic")!;
    const excluded = basic.features
      .filter((f) => !f.included)
      .map((f) => f.label);
    expect(excluded).toEqual(["פרויקטים"]);
    const included = basic.features.filter((f) => f.included).map((f) => f.label);
    expect(included).toContain("2 תפוצות בחודש (אימייל + וואטסאפ)");
    expect(included).toContain("צ'אט וואטסאפ בתוך המערכת");
  });

  it("asterisks every unlimited bullet and footnotes it (§6)", () => {
    const advanced = BILLING_PLANS.find((p) => p.id === "advanced")!;
    const unlimited = advanced.features.filter((f) =>
      f.label.includes("ללא הגבלה"),
    );
    expect(unlimited.length).toBeGreaterThan(0);
    // Every one of them carries the asterisk...
    for (const f of unlimited) expect(f.label).toContain(UNLIMITED_LABEL);
    // ...and the footnote that qualifies it exists to be rendered alongside.
    expect(FAIR_USE_FOOTNOTE.startsWith("*")).toBe(true);
    expect(FAIR_USE_FOOTNOTE).toContain("שימוש הוגן");
  });

  it("states the seat price in the pricing note (§11)", () => {
    expect(SEAT_PRICING_NOTE).toContain("29");
    expect(SEAT_PRICING_NOTE).toContain("משתמש פעיל נוסף");
  });
});

describe("usage limits (§7)", () => {
  it("matches the §7 table exactly", () => {
    // יכולת            בסיסי   צמיחה   מתקדם
    // אנשי קשר         1,000   5,000   ללא הגבלה
    expect(planQuota("basic", "contacts")).toBe(1000);
    expect(planQuota("growth", "contacts")).toBe(5000);
    expect(planQuota("advanced", "contacts")).toBeNull();

    // משימות פעילות    500     2,500   ללא הגבלה
    expect(planQuota("basic", "tasks")).toBe(500);
    expect(planQuota("growth", "tasks")).toBe(2500);
    expect(planQuota("advanced", "tasks")).toBeNull();

    // פרויקטים פעילים  לא כלול 100     ללא הגבלה
    expect(planQuota("basic", "projects")).toBe(0);
    expect(planQuota("growth", "projects")).toBe(100);
    expect(planQuota("advanced", "projects")).toBeNull();

    // מסמכים לחתימה    10/חודש 50/חודש ללא הגבלה
    expect(planQuota("basic", "documents_monthly")).toBe(10);
    expect(planQuota("growth", "documents_monthly")).toBe(50);
    expect(planQuota("advanced", "documents_monthly")).toBeNull();

    // תפוצות           מכסה    מכסה גדולה ללא הגבלה
    // QA 29-09 §14 — 2 broadcasts a month on בסיסי, shared by both channels.
    const basicBroadcasts = planQuota("basic", "broadcasts_monthly") as number;
    expect(basicBroadcasts).toBe(2);
    expect(planQuota("growth", "broadcasts_monthly")).toBeGreaterThan(
      basicBroadcasts,
    );
    expect(planQuota("advanced", "broadcasts_monthly")).toBeNull();
  });

  it("gives AI a basic quota, an extended one, then unlimited (§8.6)", () => {
    const basic = planQuota("basic", "ai_monthly") as number;
    const growth = planQuota("growth", "ai_monthly") as number;
    expect(basic).toBeGreaterThan(0);
    // "מכסה מורחבת" has to actually be larger than "מכסה בסיסית".
    expect(growth).toBeGreaterThan(basic);
    expect(planQuota("advanced", "ai_monthly")).toBeNull();
  });

  it("includes WhatsApp and broadcasts on every plan", () => {
    expect(planHasFeature("basic", "whatsapp")).toBe(true);
    expect(planHasFeature("basic", "broadcasts")).toBe(true);
    expect(planHasFeature("growth", "whatsapp")).toBe(true);
    expect(planHasFeature("advanced", "whatsapp")).toBe(true);
  });

  it("keeps every plan's quota keys complete", () => {
    // A metric missing from a plan would resolve to `undefined` and skip
    // enforcement silently, which is the one failure mode of this shape.
    for (const id of PLAN_IDS) {
      for (const metric of Object.keys(PLAN_ENTITLEMENTS.basic.quotas)) {
        expect(PLAN_ENTITLEMENTS[id].quotas).toHaveProperty(metric);
      }
    }
  });
});

describe("fair use (§6)", () => {
  it("caps every cost-bearing unlimited metric", () => {
    // §6: the point is that "ללא הגבלה" must not create unlimited
    // API/infrastructure liability. Each monthly metric is a per-use cost.
    for (const metric of MONTHLY_METRICS) {
      expect(planQuota("advanced", metric)).toBeNull();
      expect(fairUseCeiling(metric)).toBe(FAIR_USE_CEILING[metric]);
      expect(fairUseCeiling(metric)!).toBeGreaterThan(0);
    }
  });

  it("leaves storage-shaped metrics genuinely unlimited", () => {
    // A contact row costs essentially nothing; a secret cap there would make
    // "ללא הגבלה" a lie for no benefit.
    expect(fairUseCeiling("contacts")).toBeNull();
    expect(fairUseCeiling("tasks")).toBeNull();
    expect(fairUseCeiling("projects")).toBeNull();
  });

  it("sets the AI ceiling well above the paid quotas", () => {
    // A מתקדם customer must not hit the backstop before a צמיחה customer
    // hits their advertised quota.
    expect(FAIR_USE_CEILING.ai_monthly).toBeGreaterThan(
      planQuota("growth", "ai_monthly") as number,
    );
  });
});

describe("unknown plan ids", () => {
  it("falls back to בסיסי rather than to no entitlements", () => {
    // An unrecognised id is our bug. "Existing paying customer silently loses
    // their CRM" is a far worse outcome than "gets the entry tier until we
    // notice", so the fallback deliberately points at a real plan.
    expect(planEntitlements("free")).toBe(PLAN_ENTITLEMENTS.basic);
    expect(planEntitlements(null)).toBe(PLAN_ENTITLEMENTS.basic);
    expect(planEntitlements(undefined)).toBe(PLAN_ENTITLEMENTS.basic);
    expect(planEntitlements("some-future-experiment")).toBe(
      PLAN_ENTITLEMENTS.basic,
    );
  });
});
