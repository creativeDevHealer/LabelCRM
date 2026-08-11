import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Client feedback (2026-08-11): "I cannot click on פרויקט חדש — it took me one
 * refresh to click on it."
 *
 * The new-project dialog is gated on a loaded board:
 *
 *     {newItemOpen && activePipeline && ( … )}
 *
 * so on a workspace whose pipeline list arrived empty, the button set state and
 * rendered nothing — a dead button, with a page refresh the only way out. The
 * fix opens the dialog through `ensureDefaultPipeline`.
 *
 * That helper has to be IDEMPOTENT: the client can be wrong about having no
 * board (a prefetched RSC payload captured before the default one existed), and
 * a blind create would hand the workspace a duplicate board on every click.
 *
 * Supabase itself is stubbed rather than the sibling DAL functions —
 * `ensureDefaultPipeline` calls `listPipelines` internally, so mocking the
 * module's own exports would not intercept it and the test would prove nothing.
 */

type Row = {
  id: string;
  name: string;
  description: string;
  stages: unknown[];
  field_defs: unknown[];
  position: number;
  created_at: string;
};

const row = (id: string): Row => ({
  id,
  name: "לידים כלליים",
  description: "",
  stages: [],
  field_defs: [],
  position: 0,
  created_at: "2026-08-11T00:00:00.000Z",
});

/** Rows the stubbed `select` resolves with, and whether insert should fail. */
const state: { existing: Row[]; insertFails: boolean; inserts: number } = {
  existing: [],
  insertFails: false,
  inserts: 0,
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "user-1" } } }) },
    from: () => {
      // One chainable builder: every filter returns `this`, and the terminal
      // shapes (await, .single()) resolve from `state`.
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      for (const m of ["select", "eq", "order", "limit"]) builder[m] = chain;
      builder.then = (resolve: (v: unknown) => void) =>
        resolve({ data: state.existing, error: null });
      builder.insert = () => ({
        select: () => ({
          single: async () => {
            state.inserts++;
            if (state.insertFails) {
              return { data: null, error: { message: "insert failed" } };
            }
            return { data: row("created-1"), error: null };
          },
        }),
      });
      return builder;
    },
  }),
}));

vi.mock("@/lib/billing/dal-gate", () => ({ crmReadAllowed: async () => true }));
vi.mock("@/lib/db/teams", () => ({ getCurrentTeamId: async () => "team-1" }));
vi.mock("@/lib/analytics/events", () => ({
  trackEventFireAndForget: vi.fn(),
  trackEvent: vi.fn(),
}));

const { ensureDefaultPipeline } = await import("@/lib/db/pipelines");

beforeEach(() => {
  state.existing = [];
  state.insertFails = false;
  state.inserts = 0;
});

describe("ensureDefaultPipeline", () => {
  it("creates the default board when the workspace has none", async () => {
    // The fresh-account case the client hit.
    const res = await ensureDefaultPipeline();
    expect(state.inserts).toBe(1);
    expect(res?.id).toBe("created-1");
  });

  it("adopts the existing board instead of creating a second one", async () => {
    // The stale-client case: the browser thinks there is no board, the server
    // knows better. Creating here would duplicate it on every click.
    state.existing = [row("existing-1")];
    const res = await ensureDefaultPipeline();
    expect(state.inserts).toBe(0);
    expect(res?.id).toBe("existing-1");
  });

  it("stays a no-op across repeated calls once a board exists", async () => {
    state.existing = [row("existing-1")];
    await ensureDefaultPipeline();
    await ensureDefaultPipeline();
    await ensureDefaultPipeline();
    expect(state.inserts).toBe(0);
  });

  it("reports failure instead of returning a board the caller cannot use", async () => {
    // The caller opens the dialog on a truthy result, so a failed create must
    // not look like success — that would land us back at a dialog with no board.
    state.insertFails = true;
    expect(await ensureDefaultPipeline()).toBeNull();
  });
});
