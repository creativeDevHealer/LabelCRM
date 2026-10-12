import { beforeEach, describe, expect, it, vi } from "vitest";

let originRows: { id: string }[] | null = [];
let failQuery = false;

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      select: () => ({
        in: (_c: string, ids: string[]) => ({
          eq: async () =>
            failQuery
              ? { data: null, error: { message: "column origin does not exist" } }
              : { data: (originRows ?? []).filter((r) => ids.includes(r.id)), error: null },
        }),
      }),
    }),
  }),
}));

const { withoutGoogleOriginData } = await import("@/lib/ai/google-origin");

const events = [
  { id: "local", source: "local" as const },
  { id: "pushed", source: "google" as const }, // created in Label, synced
  { id: "imported", source: "google" as const }, // came from Google
];

beforeEach(() => {
  originRows = [{ id: "pushed" }];
  failQuery = false;
});

describe("withoutGoogleOriginData", () => {
  it("keeps Label meetings synced to Google, drops Google imports", async () => {
    const out = await withoutGoogleOriginData(events);
    expect(out.map((e) => e.id)).toEqual(["local", "pushed"]);
  });

  it("fails closed: an unreadable origin hides every synced row", async () => {
    failQuery = true;
    const out = await withoutGoogleOriginData(events);
    expect(out.map((e) => e.id)).toEqual(["local"]);
  });
});
