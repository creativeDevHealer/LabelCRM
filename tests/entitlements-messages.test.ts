import { describe, it, expect } from "vitest";
import {
  LIMIT_CTA,
  LIMIT_DESCRIPTION,
  LIMIT_TITLE,
  METRIC_LABELS,
  featureLockedDetail,
  limitDetail,
  limitErrorMessage,
} from "@/lib/entitlements/messages";
import {
  isLimitError,
  limitDetailOf,
} from "@/lib/entitlements/limit-signal";
import type { QuotaMetric } from "@/lib/entitlements/plans";

/**
 * Dev Corrections §7 (terminology), §9 (upgrade message).
 *
 * The §9 dialog is driven by string-matching a flattened error message, so the
 * round-trip between `limitErrorMessage` and `limitDetailOf` is load-bearing:
 * break it and every quota refusal silently degrades to a plain toast.
 */

describe("§9 copy", () => {
  it("uses the spec's exact wording", () => {
    expect(LIMIT_TITLE).toBe("הגעת למגבלת החבילה שלך");
    expect(LIMIT_DESCRIPTION).toBe(
      "כדי להמשיך ולהוסיף נתונים, ניתן לשדרג את המסלול שלך.",
    );
    expect(LIMIT_CTA).toBe("שדרוג מסלול");
  });

  it("produces the §9 example sentence verbatim", () => {
    // "הגעת למגבלה של 1,000 אנשי קשר בחבילת בסיסי."
    expect(limitDetail("contacts", 1000, "basic")).toBe(
      "הגעת למגבלה של 1,000 אנשי קשר בחבילת בסיסי.",
    );
  });

  it("drops the plan clause when the plan is unknown", () => {
    const detail = limitDetail("tasks", 500, null);
    expect(detail).toContain("500");
    expect(detail).not.toContain("בחבילת");
  });
});

describe("§7 terminology", () => {
  it("labels every metric in Hebrew", () => {
    // §7 "Important": do not display "Contacts", "Tasks", "Projects",
    // "Documents", "Broadcasts". Display אנשי קשר, משימות, פרויקטים, ...
    const forbidden =
      /\b(Contacts?|Tasks?|Projects?|Documents?|Broadcasts?)\b/i;
    for (const [metric, label] of Object.entries(METRIC_LABELS)) {
      expect(label, metric).not.toMatch(forbidden);
      expect(label.length, metric).toBeGreaterThan(0);
    }
  });

  it("uses the spec's nouns for the five named metrics", () => {
    expect(METRIC_LABELS.contacts).toBe("אנשי קשר");
    expect(METRIC_LABELS.tasks).toBe("משימות");
    expect(METRIC_LABELS.projects).toBe("פרויקטים");
    expect(METRIC_LABELS.broadcasts_monthly).toBe("תפוצות");
    expect(METRIC_LABELS.documents_monthly).toContain("מסמכים");
  });
});

describe("limit-error round trip", () => {
  const cases: { metric: QuotaMetric; limit: number; plan: string | null }[] = [
    { metric: "contacts", limit: 1000, plan: "basic" },
    { metric: "tasks", limit: 2500, plan: "growth" },
    { metric: "documents_monthly", limit: 10, plan: "basic" },
    { metric: "broadcasts_monthly", limit: 5000, plan: "growth" },
    { metric: "ai_monthly", limit: 200, plan: null },
  ];

  it("recognises its own messages", () => {
    for (const c of cases) {
      const message = limitErrorMessage(limitDetail(c.metric, c.limit, c.plan));
      expect(isLimitError(message), c.metric).toBe(true);
    }
  });

  it("recovers the specific sentence from the flattened message", () => {
    for (const c of cases) {
      const detail = limitDetail(c.metric, c.limit, c.plan);
      expect(limitDetailOf(limitErrorMessage(detail))).toBe(detail);
    }
  });

  it("handles feature-locked messages too", () => {
    const detail = featureLockedDetail("projects", "basic");
    const message = limitErrorMessage(detail);
    expect(isLimitError(message)).toBe(true);
    expect(limitDetailOf(message)).toBe(detail);
  });

  it("does not claim unrelated errors", () => {
    // The guard sits in front of every error toast in the app, so a false
    // positive would swallow real errors into an upgrade dialog.
    for (const other of [
      "לא מחובר",
      "יצירת איש קשר נכשלה",
      "נדרש מנוי פעיל כדי לבצע פעולה זו.",
      "",
    ]) {
      expect(isLimitError(other), other).toBe(false);
    }
    expect(isLimitError(null)).toBe(false);
    expect(isLimitError(undefined)).toBe(false);
  });

  it("returns the whole message when it is not in the expected shape", () => {
    // Defensive: a malformed message should still say something.
    const odd = LIMIT_TITLE;
    expect(limitDetailOf(odd)).toBe(odd);
  });
});
