import { describe, it, expect, vi } from "vitest";
import {
  claimTrialGrant,
  personalTeamId,
  trialAlreadyUsed,
} from "@/lib/billing/team-scope";

/* ---------------------------------------------------------------------------
 * These helpers take the admin client as an argument, so the tests can hand
 * them a stub instead of mocking the module graph.
 * ------------------------------------------------------------------------- */

type UpsertResult = { data: unknown; error: { message: string } | null };

/** Stubs `from(...).upsert(...).select(...)` → awaited result. */
function upsertClient(result: UpsertResult) {
  const upsert = vi.fn(() => ({ select: vi.fn(async () => result) }));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { client: { from: vi.fn(() => ({ upsert })) } as any, upsert };
}

/** Stubs `from(...).select(...).eq(...).order(...).limit(...).maybeSingle()`. */
function selectClient(row: unknown) {
  const maybeSingle = vi.fn(async () => ({ data: row }));
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    limit: () => chain,
    maybeSingle,
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { from: vi.fn(() => chain) } as any;
}

describe("claimTrialGrant — one trial per person", () => {
  it("grants the trial when no prior grant exists", async () => {
    // ignoreDuplicates: a real insert comes back with the inserted row.
    const { client } = upsertClient({ data: [{ user_id: "u1" }], error: null });
    await expect(claimTrialGrant(client, "u1", "team-1")).resolves.toBe(true);
  });

  it("refuses a second trial, even for a different team", async () => {
    // The conflicting upsert is ignored, so no rows return — this is the case
    // that stops a user minting a new team for each new free month.
    const { client } = upsertClient({ data: [], error: null });
    await expect(claimTrialGrant(client, "u1", "team-2")).resolves.toBe(false);
  });

  it("fails closed when the grant table errors", async () => {
    const { client } = upsertClient({
      data: null,
      error: { message: "connection lost" },
    });
    await expect(claimTrialGrant(client, "u1", "team-1")).resolves.toBe(false);
  });

  it("claims against the person, not the team", async () => {
    const { client, upsert } = upsertClient({
      data: [{ user_id: "u1" }],
      error: null,
    });
    await claimTrialGrant(client, "u1", "team-9");
    expect(upsert).toHaveBeenCalledWith(
      { user_id: "u1", team_id: "team-9" },
      { onConflict: "user_id", ignoreDuplicates: true },
    );
  });
});

describe("trialAlreadyUsed", () => {
  it("is true once a grant row exists", async () => {
    await expect(
      trialAlreadyUsed(selectClient({ user_id: "u1" }), "u1"),
    ).resolves.toBe(true);
  });

  it("is false for someone who has never had one", async () => {
    await expect(trialAlreadyUsed(selectClient(null), "u1")).resolves.toBe(
      false,
    );
  });
});

describe("personalTeamId", () => {
  it("returns the earliest team the user owns", async () => {
    await expect(
      personalTeamId(selectClient({ id: "team-1" }), "u1"),
    ).resolves.toBe("team-1");
  });

  it("returns null when the user owns no team", async () => {
    await expect(personalTeamId(selectClient(null), "u1")).resolves.toBeNull();
  });
});
