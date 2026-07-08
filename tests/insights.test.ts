import { describe, it, expect } from "vitest";
import { parseAiInsightsJson } from "@/lib/ai/insights";

describe("parseAiInsightsJson", () => {
  it("returns empty for invalid input", () => {
    expect(parseAiInsightsJson(null)).toEqual([]);
    expect(parseAiInsightsJson({})).toEqual([]);
    expect(parseAiInsightsJson({ insights: "nope" })).toEqual([]);
  });

  it("parses valid Hebrew insights with tones", () => {
    const out = parseAiInsightsJson({
      insights: [
        {
          title: "3 עסקאות ללא פולו-אפ",
          body: "קבע תאריך מעקב לכל העסקאות הפעילות.",
          tone: "warning",
        },
        {
          title: "הכנסות עלו 12%",
          body: "המשיכו לדחוף את שלב ההצעה.",
          tone: "opportunity",
        },
      ],
    });
    expect(out).toHaveLength(2);
    expect(out[0]?.source).toBe("ai");
    expect(out[0]?.tone).toBe("warning");
    expect(out[1]?.tone).toBe("opportunity");
  });

  it("caps at 5 insights and skips empty titles", () => {
    const insights = Array.from({ length: 8 }, (_, i) => ({
      title: i === 3 ? "   " : `תובנה ${i}`,
      body: "פעולה",
      tone: "info",
    }));
    expect(parseAiInsightsJson({ insights })).toHaveLength(5);
  });
});
