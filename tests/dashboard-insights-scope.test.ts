import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryStore } from "./helpers/memory-insight-store";
import type {
  DashboardAiInsight,
  DashboardInsightMetrics,
  DashboardSnapshot,
} from "@/lib/db/dashboard";

/**
 * Personal vs Team dashboard insights — the server side.
 *   - team mode is refused without the permission (no reads, no model call);
 *   - personal answers are stored per user, team answers once per team;
 *   - a stored answer is reused while the metrics hash is unchanged and
 *     regenerated when it changes or on an explicit refresh;
 *   - the heuristic fallback is never stored.
 */

const range = { start: "2026-10-01", end: "2026-10-31" };

function metrics(overrides: Partial<DashboardInsightMetrics> = {}): DashboardInsightMetrics {
  return {
    range,
    openDeals: 4,
    activeValue: 10000,
    wonCount: 1,
    lostCount: 1,
    conversionPct: 50,
    prevConversionPct: null,
    revenue: 5000,
    prevRevenue: 0,
    overdueTasks: 2,
    dueTodayTasks: 0,
    completedThisWeek: 1,
    noFollowupCount: 1,
    noFollowupValue: 1000,
    stagnantCount: 0,
    stagnantValue: 0,
    unassignedHighValueCount: 0,
    unassignedHighValue: 0,
    avgSalesCycleDays: null,
    topLeadSources: [{ source: "פייסבוק", count: 3 }],
    monthlyRevenue: [{ label: "אוק", revenue: 5000 }],
    upcomingMeetings: 2,
    ...overrides,
  };
}

const heuristic: DashboardAiInsight[] = [
  { id: "insight-x", tone: "info", title: "היוריסטיקה", body: "", source: "heuristic" },
];
const ai = (title: string): DashboardAiInsight[] => [
  { id: "ai-insight-0", tone: "info", title, body: "", source: "ai" },
];

const state = {
  canViewTeam: false,
  gated: null as string | null,
  viewer: { userId: "u1", email: "u1@x.co", team: { id: "t1", ownerUserId: "owner" } } as
    | { userId: string; email: string; team: { id: string; ownerUserId: string } }
    | null,
  teamMetrics: metrics(),
  personalMetrics: metrics({ openDeals: 1 }),
  aiTitle: "תובנה" as string | null,
};

const teamData = vi.fn(async () => ({ metrics: state.teamMetrics, heuristic }));
const personalData = vi.fn(async () => ({ metrics: state.personalMetrics, heuristic }));
const slice = vi.fn(async () => ({ userId: "u1", memberIds: [], names: [], emails: [] }));
const generateAi = vi.fn(async (_m: DashboardInsightMetrics, fallback: DashboardAiInsight[]) =>
  state.aiTitle ? ai(state.aiTitle) : fallback,
);

vi.mock("@/lib/db/dashboard", () => ({
  getDashboardInsightsData: () => teamData(),
  getPersonalDashboardInsightsData: () => personalData(),
}));
vi.mock("@/lib/billing/access", () => ({
  billingReadGateError: async () => state.gated,
}));
vi.mock("@/lib/db/ai-insights", () => ({
  canViewTeamAiInsightsIn: async () => state.canViewTeam,
  insightViewer: async () => state.viewer,
  resolvePersonalSlice: () => slice(),
  supabaseInsightStore: {
    read: async () => {
      throw new Error("tests pass their own store");
    },
    write: async () => false,
  },
}));
vi.mock("@/lib/ai/insights", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/ai/insights")>();
  return {
    ...real,
    generateAiInsights: (m: DashboardInsightMetrics, f: DashboardAiInsight[]) =>
      generateAi(m, f),
  };
});

const { getDashboardInsights, scopeSnapshotInsights } = await import(
  "@/lib/ai/dashboard-insights-service"
);
const { __resetInsightStoreInflight } = await import("@/lib/ai/insight-store");

beforeEach(() => {
  state.canViewTeam = false;
  state.gated = null;
  state.viewer = { userId: "u1", email: "u1@x.co", team: { id: "t1", ownerUserId: "owner" } };
  state.teamMetrics = metrics();
  state.personalMetrics = metrics({ openDeals: 1 });
  state.aiTitle = "תובנה";
  teamData.mockClear();
  personalData.mockClear();
  generateAi.mockClear();
  slice.mockClear();
  __resetInsightStoreInflight();
});

describe("team mode permission", () => {
  it("refuses team mode without the permission — nothing read, no model call", async () => {
    const { store, writes } = memoryStore();
    const res = await getDashboardInsights(
      { range, scope: "team", metrics: metrics() },
      store,
    );
    expect(res).toEqual({ scope: "team", insights: [], cached: false, error: "forbidden" });
    expect(teamData).not.toHaveBeenCalled();
    expect(personalData).not.toHaveBeenCalled();
    expect(generateAi).not.toHaveBeenCalled();
    expect(writes).toHaveLength(0);
  });

  it("does not serve even an existing stored team row without the permission", async () => {
    const { store } = memoryStore();
    state.canViewTeam = true;
    await getDashboardInsights({ range, scope: "team" }, store);
    state.canViewTeam = false;
    const res = await getDashboardInsights({ range, scope: "team", metrics: metrics() }, store);
    expect(res.error).toBe("forbidden");
    expect(res.insights).toEqual([]);
  });

  it("allows team mode with the permission and uses the team-wide data", async () => {
    state.canViewTeam = true;
    const { store, writes } = memoryStore();
    const res = await getDashboardInsights({ range, scope: "team" }, store);
    expect(res.error).toBeUndefined();
    expect(res.insights[0].title).toBe("תובנה");
    expect(teamData).toHaveBeenCalledTimes(1);
    expect(personalData).not.toHaveBeenCalled();
    expect(writes[0].key).toMatchObject({ scope: "team", teamId: "t1", kind: "dashboard" });
  });

  it("personal mode needs no permission and uses only the viewer's slice", async () => {
    const { store } = memoryStore();
    const res = await getDashboardInsights({ range, scope: "personal" }, store);
    expect(res.error).toBeUndefined();
    expect(personalData).toHaveBeenCalledTimes(1);
    expect(slice).toHaveBeenCalledTimes(1);
    expect(teamData).not.toHaveBeenCalled();
  });

  it("an unknown scope is treated as personal, never team", async () => {
    const { store } = memoryStore();
    const res = await getDashboardInsights(
      { range, scope: "everything" as unknown as "team" },
      store,
    );
    expect(res.scope).toBe("personal");
    expect(teamData).not.toHaveBeenCalled();
  });

  it("billing-gated callers get nothing and nothing is stored", async () => {
    state.gated = "נדרש מנוי";
    const { store, writes } = memoryStore();
    const res = await getDashboardInsights({ range, scope: "personal" }, store);
    expect(res.insights).toEqual([]);
    expect(writes).toHaveLength(0);
    expect(generateAi).not.toHaveBeenCalled();
  });
});

describe("storage and reuse", () => {
  it("personal rows are keyed per user", async () => {
    const { store, rows } = memoryStore();
    await getDashboardInsights({ range, scope: "personal" }, store);
    state.viewer = { userId: "u2", email: "u2@x.co", team: { id: "t1", ownerUserId: "owner" } };
    state.aiTitle = "של u2";
    const res = await getDashboardInsights({ range, scope: "personal" }, store);
    expect(res).toMatchObject({ cached: false });
    expect(res.insights[0].title).toBe("של u2");
    expect([...rows.keys()].sort()).toEqual([
      "t1|personal|u1|dashboard|dashboard:2026-10-01:2026-10-31",
      "t1|personal|u2|dashboard|dashboard:2026-10-01:2026-10-31",
    ]);
  });

  it("reuses the stored answer while the data is unchanged (no model call)", async () => {
    const { store } = memoryStore();
    await getDashboardInsights({ range, scope: "personal" }, store);
    const again = await getDashboardInsights({ range, scope: "personal" }, store);
    expect(again.cached).toBe(true);
    expect(generateAi).toHaveBeenCalledTimes(1);
  });

  it("regenerates when the underlying data changes", async () => {
    const { store } = memoryStore();
    await getDashboardInsights({ range, scope: "personal" }, store);
    state.personalMetrics = metrics({ openDeals: 7 });
    state.aiTitle = "חדש";
    const res = await getDashboardInsights({ range, scope: "personal" }, store);
    expect(res).toMatchObject({ cached: false });
    expect(res.insights[0].title).toBe("חדש");
    expect(generateAi).toHaveBeenCalledTimes(2);
  });

  it("the refresh button regenerates (outside the double-click cooldown)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-10-22T10:00:00Z"));
      const { store } = memoryStore();
      await getDashboardInsights({ range, scope: "personal" }, store);
      // Within the cooldown a refresh reuses the row.
      const quick = await getDashboardInsights({ range, scope: "personal", refresh: true }, store);
      expect(quick.cached).toBe(true);
      vi.setSystemTime(new Date("2026-10-22T10:05:00Z"));
      const later = await getDashboardInsights({ range, scope: "personal", refresh: true }, store);
      expect(later.cached).toBe(false);
      expect(generateAi).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never stores the heuristic fallback", async () => {
    state.aiTitle = null; // model unavailable → heuristic set
    const { store, writes } = memoryStore();
    const res = await getDashboardInsights({ range, scope: "personal" }, store);
    expect(res.insights).toEqual(heuristic);
    expect(writes).toHaveLength(0);
  });

  it("team fast path: matching client metrics serve the stored row without server reads", async () => {
    state.canViewTeam = true;
    const { store } = memoryStore();
    await getDashboardInsights({ range, scope: "team" }, store);
    teamData.mockClear();
    const res = await getDashboardInsights(
      { range, scope: "team", metrics: state.teamMetrics },
      store,
    );
    expect(res.cached).toBe(true);
    expect(teamData).not.toHaveBeenCalled();
  });

  it("team mode never prompts with client-posted metrics", async () => {
    state.canViewTeam = true;
    const { store } = memoryStore();
    const forged = metrics({ revenue: 999999999 });
    await getDashboardInsights({ range, scope: "team", metrics: forged }, store);
    expect(teamData).toHaveBeenCalledTimes(1);
    expect(generateAi.mock.calls[0][0]).toEqual(state.teamMetrics);
  });
});

describe("scopeSnapshotInsights", () => {
  const snap = {
    aiInsights: heuristic,
    insightMetrics: metrics(),
  } as unknown as DashboardSnapshot;
  it("strips team-wide insight content for viewers without the permission", () => {
    const s = scopeSnapshotInsights(snap, false);
    expect(s.aiInsights).toEqual([]);
    expect(s.insightMetrics).toBeNull();
  });
  it("keeps it for permitted viewers", () => {
    expect(scopeSnapshotInsights(snap, true)).toBe(snap);
  });
});

describe("server action surface", () => {
  afterEach(() => {
    vi.doUnmock("@/lib/ai/dashboard-insights-service");
  });
  it("exposes only the scoped action (the old unscoped one is gone)", async () => {
    vi.doMock("@/lib/db/dashboard-layout", () => ({ saveDashboardLayout: vi.fn() }));
    vi.doMock("@/lib/db/contacts", () => ({ getContact: vi.fn() }));
    vi.doMock("@/lib/db/team", () => ({ listTeamRoles: vi.fn() }));
    const mod = await import("@/app/dashboard/dashboard-actions");
    expect((mod as Record<string, unknown>).generateDashboardInsightsAction).toBeUndefined();
    const res = await mod.getDashboardInsightsAction({ range, scope: "team" });
    expect(res.error).toBe("forbidden");
  });
});
