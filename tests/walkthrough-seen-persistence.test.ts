import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.doUnmock("@/lib/supabase/server");
});

/** Minimal localStorage for the node test environment. */
function stubStorage() {
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    key: (i: number) => [...data.keys()][i] ?? null,
    get length() {
      return data.size;
    },
  };
  vi.stubGlobal("window", { localStorage: storage });
  return data;
}

describe("browser mirror of the walkthrough seen-set", () => {
  it("remembers closed tours per user, so a failed server write cannot replay them", async () => {
    stubStorage();
    const { addLocalSeen, readLocalSeen } = await import("@/lib/walkthrough/local-seen");
    addLocalSeen("u1", "initial");
    addLocalSeen("u1", "contacts");
    addLocalSeen("u1", "initial");
    expect(readLocalSeen("u1").sort()).toEqual(["contacts", "initial"]);
    // Another person on the same browser starts clean.
    expect(readLocalSeen("u2")).toEqual([]);
    expect(readLocalSeen(null)).toEqual([]);
  });

  it("replay clears every mirror but keeps the welcome key, like the server reset", async () => {
    stubStorage();
    const { addLocalSeen, readLocalSeen, resetLocalSeen } = await import(
      "@/lib/walkthrough/local-seen"
    );
    addLocalSeen("u1", "initial");
    addLocalSeen("u1", "welcome");
    addLocalSeen("u2", "contacts");
    resetLocalSeen();
    expect(readLocalSeen("u1")).toEqual(["welcome"]);
    expect(readLocalSeen("u2")).toEqual([]);
  });

  it("survives corrupt storage", async () => {
    const data = stubStorage();
    data.set("labelcrm:walkthrough-seen:u1", "{not json");
    const { readLocalSeen } = await import("@/lib/walkthrough/local-seen");
    expect(readLocalSeen("u1")).toEqual([]);
  });
});

describe("markWalkthroughSeenAction", () => {
  function mockSupabase(updatedRows: { id: string }[]) {
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({ data: { walkthrough_state: {} }, error: null }),
      update: () => ({
        eq: () => ({ select: async () => ({ data: updatedRows, error: null }) }),
      }),
    };
    vi.doMock("@/lib/supabase/server", () => ({
      createClient: async () => ({
        auth: { getClaims: async () => ({ data: { claims: { sub: "u1" } } }) },
        from: () => chain,
      }),
    }));
  }

  it("reports a write that matched no row instead of silently succeeding", async () => {
    mockSupabase([]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { markWalkthroughSeenAction } = await import("@/app/dashboard/walkthrough-actions");
    expect(await markWalkthroughSeenAction("initial")).toEqual({
      error: "no profile row updated",
    });
  });

  it("succeeds when the row was updated", async () => {
    mockSupabase([{ id: "u1" }]);
    const { markWalkthroughSeenAction } = await import("@/app/dashboard/walkthrough-actions");
    expect(await markWalkthroughSeenAction("initial")).toEqual({ ok: true });
  });
});
