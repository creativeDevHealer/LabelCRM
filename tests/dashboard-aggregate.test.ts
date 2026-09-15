import { describe, it, expect } from "vitest";
import {
  LEAD_SOURCE_OTHER,
  LEAD_SOURCE_UNKNOWN,
  countsAsLead,
  dashboardItemsOrFilter,
  groupLeadSources,
  isOpenStageType,
  leadSourceLabel,
  type LeadSourceRow,
} from "@/lib/dashboard/aggregate";
import { resolveContactUtm } from "@/lib/db/contact-types";

// Spec 8 §10 / §5 — stage `type` is an outcome only.
describe("isOpenStageType", () => {
  it("treats the three outcomes as closed", () => {
    expect(isOpenStageType("success")).toBe(false);
    expect(isOpenStageType("failure")).toBe(false);
    expect(isOpenStageType("irrelevant")).toBe(false);
  });

  it("treats everything else as open — including legacy and missing types", () => {
    for (const t of ["start", "process", "pause", "in_progress", "on_hold", "whatever"]) {
      expect(isOpenStageType(t)).toBe(true);
    }
    expect(isOpenStageType(undefined)).toBe(true);
    expect(isOpenStageType(null)).toBe(true);
    expect(isOpenStageType("")).toBe(true);
  });
});

// Spec 8 §5.2 — the donut groups contacts by acquisition channel.
describe("leadSourceLabel", () => {
  it("folds every Facebook variant into one slice", () => {
    // What the lead processor stamps: platform Facebook, campaign in source.
    expect(
      leadSourceLabel(resolveContactUtm("facebook", { source: "Summer | Leads 6.5" })),
    ).toBe("Facebook");
    expect(leadSourceLabel({ source: "Facebook (My Page) · Campaign A" })).toBe("Facebook");
    expect(leadSourceLabel({ platform: "Manual", source: "fb" })).toBe("Facebook");
    expect(leadSourceLabel({ platform: "Manual", source: "פייסבוק" })).toBe("Facebook");
    expect(leadSourceLabel({ platform: "Manual", source: "Meta ads" })).toBe("Facebook");
  });

  it("labels each create path by its origin stamp", () => {
    expect(
      leadSourceLabel(resolveContactUtm("webhook", { source: "דף נחיתה קורס" })),
    ).toBe("דף נחיתה");
    expect(leadSourceLabel(resolveContactUtm("whatsapp"))).toBe("WhatsApp");
    // "Excel" is the import origin's filler, not a source anyone chose.
    expect(leadSourceLabel(resolveContactUtm("import"))).toBe("ייבוא");
    expect(leadSourceLabel(resolveContactUtm("manual"))).toBe("ידני");
    expect(leadSourceLabel(resolveContactUtm("api"))).toBe("API");
    expect(leadSourceLabel(resolveContactUtm("ai"))).toBe("Label AI");
  });

  it("prefers a real source over the origin baseline", () => {
    expect(leadSourceLabel(resolveContactUtm("manual", { source: "המלצה" }))).toBe("המלצה");
    expect(leadSourceLabel(resolveContactUtm("import", { source: "google ads" }))).toBe("Google");
    expect(leadSourceLabel({ platform: "Manual", source: "  גוגל  " })).toBe("Google");
    expect(leadSourceLabel({ source: "Instagram story" })).toBe("Instagram");
  });

  it("names contacts with no attribution at all", () => {
    expect(leadSourceLabel({})).toBe(LEAD_SOURCE_UNKNOWN);
    expect(leadSourceLabel({ platform: null, source: "  ", medium: null })).toBe(
      LEAD_SOURCE_UNKNOWN,
    );
  });
});

describe("countsAsLead", () => {
  it("excludes relationship-only contact types", () => {
    expect(countsAsLead("ליד")).toBe(true);
    expect(countsAsLead("לקוח")).toBe(true);
    expect(countsAsLead(undefined)).toBe(true);
    expect(countsAsLead("ספק")).toBe(false);
    expect(countsAsLead("קולגה")).toBe(false);
    expect(countsAsLead("צוות")).toBe(false);
  });
});

describe("groupLeadSources", () => {
  const rows = (label: string, n: number, extra: Partial<LeadSourceRow> = {}) =>
    Array.from({ length: n }, () => ({ source: label, ...extra }));

  it("counts one Facebook slice across campaigns", () => {
    const out = groupLeadSources([
      { platform: "Facebook", source: "Campaign A" },
      { platform: "Facebook", source: "Campaign B" },
      { source: "Facebook (Page) · Campaign C" },
      { platform: "Landing Page", medium: "webhook", source: "LP 1" },
    ]);
    expect(out).toEqual([
      { source: "Facebook", count: 3 },
      { source: "דף נחיתה", count: 1 },
    ]);
  });

  it("keeps the top five and folds the rest into אחר", () => {
    const out = groupLeadSources([
      ...rows("A", 7),
      ...rows("B", 6),
      ...rows("C", 5),
      ...rows("D", 4),
      ...rows("E", 3),
      ...rows("F", 2),
      ...rows("G", 1),
    ]);
    expect(out.map((s) => s.source)).toEqual(["A", "B", "C", "D", "E", LEAD_SOURCE_OTHER]);
    expect(out[5]).toEqual({ source: LEAD_SOURCE_OTHER, count: 3 });
  });

  it("merges a channel literally named אחר into the overflow slice", () => {
    const out = groupLeadSources([...rows("A", 2), ...rows("אחר", 4)]);
    expect(out).toEqual([
      { source: "A", count: 2 },
      { source: LEAD_SOURCE_OTHER, count: 4 },
    ]);
  });

  it("merges spellings case-insensitively and sorts ties stably", () => {
    const out = groupLeadSources([
      { source: "Referral" },
      { source: "referral" },
      { source: "Beta" },
      { source: "Alpha" },
    ]);
    expect(out).toEqual([
      { source: "Referral", count: 2 },
      { source: "Alpha", count: 1 },
      { source: "Beta", count: 1 },
    ]);
  });

  it("ignores suppliers, colleagues and team contacts", () => {
    const out = groupLeadSources([
      { source: "Google", type: "ליד" },
      { source: "Google", type: "ספק" },
      { source: "Google", type: "צוות" },
    ]);
    expect(out).toEqual([{ source: "Google", count: 1 }]);
  });

  it("returns nothing for no rows", () => {
    expect(groupLeadSources([])).toEqual([]);
  });
});

// Spec 8 §21 — the pipeline-items read is narrowed in SQL.
describe("dashboardItemsOrFilter", () => {
  const since = "2026-03-01T00:00:00.000Z";

  it("keeps open stages, recent changes and unknown stage keys", () => {
    const filter = dashboardItemsOrFilter(
      [
        [
          { key: "new", type: "start" },
          { key: "work", type: "process" },
          { key: "won", type: "success" },
          { key: "lost", type: "failure" },
          { key: "nope", type: "irrelevant" },
          { key: "legacy" },
        ],
      ],
      since,
    );
    expect(filter).toBe(
      `last_stage_change_at.gte."${since}",` +
        `stage_key.in.("new","work","legacy"),` +
        `stage_key.not.in.("new","work","won","lost","nope","legacy")`,
    );
  });

  it("still bounds by date when there are no pipelines", () => {
    expect(dashboardItemsOrFilter([], since)).toBe(
      `last_stage_change_at.gte."${since}"`,
    );
  });

  it("refuses keys it can't quote safely", () => {
    expect(dashboardItemsOrFilter([[{ key: 'bad"key', type: "start" }]], since)).toBeNull();
    expect(dashboardItemsOrFilter([[{ key: "bad\\key" }]], since)).toBeNull();
  });
});
