import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Spec 8 §10 — a contact created one at a time gets its status settled
 * against the team's list exactly like an imported row:
 *
 *   · a known status, in any case or spacing, is stored in the team's spelling;
 *   · no status gets the new-lead status ('ליד חדש', else the first in order);
 *   · a status the team doesn't have ALSO gets the new-lead status — and the
 *     caller is told, instead of a contact landing in a column no board has.
 *
 * Covers both creators: `createContact` (form, assistant, WhatsApp) and the
 * public API's POST /api/v1/contacts, which inserts with the service role.
 * Supabase is stubbed; the rule itself is the real shared one.
 */

type StatusRow = { name: string; position: number };

const state: {
  statuses: StatusRow[];
  inserted: Record<string, unknown>[];
  apiTeamId: string | null;
  statusLookups: number;
} = { statuses: [], inserted: [], apiTeamId: "team-1", statusLookups: 0 };

/** insert(row).select().single() → echoes the row back as the DB would. */
function insertInto(id: string) {
  return (row: Record<string, unknown>) => {
    state.inserted.push(row);
    return {
      select: () => ({
        single: async () => ({
          data: {
            id,
            created_at: "2026-09-15T00:00:00.000Z",
            linked_processes: "-",
            has_whatsapp: false,
            birthday: null,
            custom_fields: {},
            ...row,
          },
          error: null,
        }),
      }),
    };
  };
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "user-1" } } }) },
    from: () => ({ insert: insertInto("contact-1") }),
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  tryCreateAdminClient: () => ({
    from: (table: string) => {
      if (table !== "contact_statuses") return { insert: insertInto("contact-2") };
      state.statusLookups++;
      const builder: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order"]) builder[m] = () => builder;
      builder.then = (resolve: (v: unknown) => void) =>
        resolve({ data: state.statuses, error: null });
      return builder;
    },
  }),
}));

vi.mock("@/lib/api/auth", () => ({
  authenticateApiKey: async () => ({
    userId: "user-1",
    keyId: "key-1",
    teamId: state.apiTeamId,
  }),
  apiBadRequest: (message: string) =>
    Response.json({ error: message }, { status: 400 }),
  apiUnauthorized: () => Response.json({ error: "unauthorized" }, { status: 401 }),
}));

vi.mock("@/lib/billing/dal-gate", () => ({ crmReadAllowed: async () => true }));
vi.mock("@/lib/entitlements/server", () => ({
  checkAbsoluteQuota: async () => null,
}));
vi.mock("@/lib/db/teams", () => ({ getCurrentTeamId: async () => "team-1" }));
vi.mock("@/lib/db/contact-statuses", () => ({
  listContactStatuses: async () => state.statuses,
}));
vi.mock("@/lib/analytics/events", () => ({
  trackEventFireAndForget: vi.fn(),
  trackEvent: vi.fn(),
}));

const { createContact } = await import("@/lib/db/contacts");
const { POST } = await import("@/app/api/v1/contacts/route");

const SEEDED: StatusRow[] = [
  { name: "חדש", position: 0 },
  { name: "In Progress", position: 1 },
  { name: "פעיל", position: 2 },
];

const base = {
  fullName: "דנה כהן",
  company: "",
  type: "ליד" as const,
  email: "",
  phone: "",
};

function apiPost(body: Record<string, unknown>) {
  return POST(
    new Request("https://app.example/api/v1/contacts", {
      method: "POST",
      headers: { authorization: "Bearer key", "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  state.statuses = SEEDED;
  state.inserted = [];
  state.apiTeamId = "team-1";
  state.statusLookups = 0;
});

describe("createContact — status resolution", () => {
  it("stores a known status in the team's spelling, whatever the case/spacing", async () => {
    const res = await createContact({ ...base, status: "  in   PROGRESS " });
    expect(state.inserted[0].status).toBe("In Progress");
    expect(res.data?.status).toBe("In Progress");
    expect(res.unknownStatus).toBeUndefined();
  });

  it("replaces a status the team doesn't have with the new-lead status, and says so", async () => {
    state.statuses = [...SEEDED, { name: "ליד חדש", position: 5 }];
    const res = await createContact({ ...base, status: "Customer" });
    expect(state.inserted[0].status).toBe("ליד חדש");
    expect(res.unknownStatus).toBe("Customer");
  });

  it("falls back to the FIRST status by position when there is no 'ליד חדש'", async () => {
    state.statuses = [
      { name: "בטיפול", position: 1 },
      { name: "פוטנציאלי", position: 0 },
    ];
    const res = await createContact({ ...base, status: "Customer" });
    expect(state.inserted[0].status).toBe("פוטנציאלי");
    expect(res.unknownStatus).toBe("Customer");
  });

  it("gives a contact with no status the new-lead status, without a notice", async () => {
    const res = await createContact({ ...base });
    expect(state.inserted[0].status).toBe("חדש");
    expect(res.unknownStatus).toBeUndefined();
  });

  it("keeps a given status when the team has no list to check against", async () => {
    state.statuses = [];
    const res = await createContact({ ...base, status: "Customer" });
    expect(state.inserted[0].status).toBe("Customer");
    expect(res.unknownStatus).toBeUndefined();
  });
});

describe("POST /api/v1/contacts — status resolution", () => {
  it("maps an unknown status to the new-lead status and flags it in the response", async () => {
    const res = await apiPost({ full_name: "דנה", status: "Customer" });
    expect(res.status).toBe(201);
    const json = (await res.json()) as Record<string, unknown>;
    expect(state.inserted[0].status).toBe("חדש");
    expect(json.status_mapped).toBe(true);
    expect(json.requested_status).toBe("Customer");
    // The existing field is untouched — integrations reading it keep working.
    expect((json.contact as { status: string }).status).toBe("חדש");
  });

  it("accepts a known status in any case, without flagging it", async () => {
    const res = await apiPost({ full_name: "דנה", status: "in progress" });
    const json = (await res.json()) as Record<string, unknown>;
    expect(state.inserted[0].status).toBe("In Progress");
    expect(json.status_mapped).toBe(false);
    expect(json).not.toHaveProperty("requested_status");
  });

  it("gives a contact sent without a status the team's new-lead status", async () => {
    // It used to be a hard-coded "פעיל", which a team may not have.
    state.statuses = [...SEEDED, { name: "ליד חדש", position: 9 }];
    const res = await apiPost({ full_name: "דנה" });
    const json = (await res.json()) as Record<string, unknown>;
    expect(state.inserted[0].status).toBe("ליד חדש");
    expect(json.status_mapped).toBe(false);
  });

  it("does not look up statuses for a legacy key with no team", async () => {
    state.apiTeamId = null;
    const res = await apiPost({ full_name: "דנה", status: "Customer" });
    const json = (await res.json()) as Record<string, unknown>;
    expect(state.statusLookups).toBe(0);
    expect(state.inserted[0].status).toBe("Customer");
    expect(json.status_mapped).toBe(false);
  });
});
