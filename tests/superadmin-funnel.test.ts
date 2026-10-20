import { describe, expect, it, vi } from "vitest";

// The numbers from the client's screenshot (21/10): 7 onboarded, 1 with a
// meaningful action, 2 paying — which the old "% of the stage above" math
// rendered as 200%.
const eventCounts = [
  { event_type: "landing_page_viewed", events: 544, workspaces: 0, users: 0 },
  { event_type: "signup_started", events: 78, workspaces: 0, users: 0 },
  { event_type: "onboarding_completed", events: 9, workspaces: 7, users: 7 },
  // Raw events double-count a reload; workspaces is what the funnel uses.
  { event_type: "subscription_started", events: 3, workspaces: 2, users: 2 },
];

vi.mock("@/lib/superadmin/access", () => ({
  adminDb: () => ({
    rpc: async (name: string) => {
      if (name === "super_admin_event_counts") return { data: eventCounts, error: null };
      if (name === "super_admin_activity_counts") {
        return { data: [{ active_workspaces: 1, active_users: 1 }], error: null };
      }
      if (name === "super_admin_test_team_ids") return { data: ["test-ws"], error: null };
      return { data: [], error: null };
    },
    from: () => ({
      select: () => ({
        gte: () => ({
          lte: async () => ({
            // 9 workspaces created in range, one of them a test workspace.
            data: [...Array.from({ length: 8 }, (_, i) => ({ id: `w${i}` })), { id: "test-ws" }],
            error: null,
          }),
        }),
      }),
    }),
  }),
}));

const { loadFunnel } = await import("@/lib/superadmin/queries");
const range = { key: "custom", from: "2026-10-13", to: "2026-10-19" } as never;

describe("loadFunnel", () => {
  it("measures 'paid' against onboarding, so it can never read over 100%", async () => {
    const stages = await loadFunnel(range);
    const paid = stages.find((s) => s.key === "paid")!;
    expect(paid.count).toBe(2);
    expect(paid.conversionFromPrev).toBeCloseTo((2 / 7) * 100);
  });

  it("counts registrations without test workspaces", async () => {
    const stages = await loadFunnel(range);
    expect(stages.find((s) => s.key === "registered")!.count).toBe(8);
  });

  it("gives every stage a tooltip saying what triggers it", async () => {
    const stages = await loadFunnel(range);
    for (const s of stages) expect(s.hint.length).toBeGreaterThan(20);
    // Ron's question: "התחילו הרשמה" is a page view.
    expect(stages.find((s) => s.key === "signup_started")!.hint).toMatch(/\/signup/);
  });
});
