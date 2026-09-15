import { describe, it, expect, vi, beforeEach } from "vitest";

const tryCreateAdminClient = vi.fn();
const fetchLeadData = vi.fn();
const fetchFormName = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({
  tryCreateAdminClient: () => tryCreateAdminClient(),
}));

vi.mock("@/lib/facebook/client", () => ({
  fetchLeadData: (...args: unknown[]) => fetchLeadData(...args),
  fetchFormName: (...args: unknown[]) => fetchFormName(...args),
}));

import { processLeadgenChange } from "@/lib/facebook/lead-processor";

/* -------------------------------------------------------------------------
 * Minimal chainable Supabase stub. Every query method returns the builder;
 * the builder is thenable (and answers single/maybeSingle) so it resolves
 * however the per-table resolver says. Each `from()` gets a fresh builder,
 * and insert/upsert payloads are recorded for assertions.
 * ---------------------------------------------------------------------- */

type Captured = { table: string; op: string; payload: unknown };

function mockAdmin(opts: {
  contactStatuses?: { name: string; position?: number; system_type?: string }[];
  pageTeamId?: string | null;
  existingContact?: { id: string } | null;
  stages?: { key: string; type?: string }[];
}) {
  const captured: Captured[] = [];

  const resolveFor = (table: string, ops: string[]) => {
    switch (table) {
      case "facebook_pages":
        return {
          data: [
            {
              workspace_user_id: "user-1",
              team_id: opts.pageTeamId === undefined ? "team-1" : opts.pageTeamId,
              page_access_token: "page-token",
              page_name: "Test Page",
              selected_form_ids: null,
            },
          ],
          error: null,
        };
      case "facebook_leads":
        // No prior row → not a redelivery.
        return { data: null, error: null };
      case "contacts":
        if (ops.includes("insert")) {
          return { data: { id: "contact-1" }, error: null };
        }
        return {
          data: opts.existingContact ? [opts.existingContact] : [],
          error: null,
        };
      case "contact_statuses":
        return { data: opts.contactStatuses ?? [], error: null };
      case "pipelines":
        return {
          data: [
            {
              id: "pipeline-1",
              stages: opts.stages ?? [{ key: "new_lead", type: "start" }],
            },
          ],
          error: null,
        };
      case "pipeline_items":
        return { data: { id: "item-1" }, error: null };
      default:
        return { data: null, error: null };
    }
  };

  const from = vi.fn((table: string) => {
    const ops: string[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const builder: any = {};
    for (const method of [
      "select",
      "eq",
      "or",
      "in",
      "order",
      "limit",
      "update",
      "delete",
    ]) {
      builder[method] = vi.fn(() => {
        ops.push(method);
        return builder;
      });
    }
    for (const method of ["insert", "upsert"]) {
      builder[method] = vi.fn((payload: unknown) => {
        ops.push(method);
        captured.push({ table, op: method, payload });
        return builder;
      });
    }
    const settle = () => Promise.resolve(resolveFor(table, ops));
    builder.single = vi.fn(settle);
    builder.maybeSingle = vi.fn(settle);
    builder.then = (
      onOk: (v: unknown) => unknown,
      onErr?: (e: unknown) => unknown,
    ) => settle().then(onOk, onErr);
    return builder;
  });

  tryCreateAdminClient.mockReturnValue({ from });
  return { captured, from };
}

function contactInsert(captured: Captured[]) {
  const row = captured.find((c) => c.table === "contacts" && c.op === "insert");
  return row?.payload as Record<string, unknown> | undefined;
}

const CHANGE = {
  leadgenId: "lead-1",
  pageId: "page-1",
  formId: "form-1",
  createdTime: new Date().toISOString(),
};

beforeEach(() => {
  vi.clearAllMocks();
  fetchFormName.mockResolvedValue("My Form");
  fetchLeadData.mockResolvedValue({
    id: "lead-1",
    created_time: new Date().toISOString(),
    form_id: "form-1",
    field_data: [
      { name: "full_name", values: ["Dana Cohen"] },
      { name: "phone_number", values: ["+972500000000"] },
      { name: "email", values: ["dana@example.com"] },
    ],
  });
});

describe("Facebook lead → contact status resolution", () => {
  it("uses the first status in the team's list", async () => {
    const { captured } = mockAdmin({
      contactStatuses: [
        { name: "חדש", position: 0 },
        { name: "בטיפול", position: 1 },
      ],
    });
    await processLeadgenChange(CHANGE);
    expect(contactInsert(captured)?.status).toBe("חדש");
  });

  it("prefers a status literally named 'ליד חדש' when the team has one", async () => {
    const { captured } = mockAdmin({
      contactStatuses: [
        { name: "חדש", position: 0 },
        { name: "ליד חדש", position: 1 },
      ],
    });
    await processLeadgenChange(CHANGE);
    expect(contactInsert(captured)?.status).toBe("ליד חדש");
  });

  it("ignores the hidden category — list order decides (Spec 8 §10)", async () => {
    // The old rule hunted for the status tagged 'start', so a team whose
    // first column carried another category saw leads land mid-list.
    const { captured } = mockAdmin({
      contactStatuses: [
        { name: "פוטנציאלי", position: 0, system_type: "in_progress" },
        { name: "חדש", position: 1, system_type: "start" },
      ],
    });
    await processLeadgenChange(CHANGE);
    expect(contactInsert(captured)?.status).toBe("פוטנציאלי");
  });

  it("orders by position even if the rows arrive out of order", async () => {
    const { captured } = mockAdmin({
      contactStatuses: [
        { name: "בטיפול", position: 1 },
        { name: "פוטנציאלי", position: 0 },
      ],
    });
    await processLeadgenChange(CHANGE);
    expect(contactInsert(captured)?.status).toBe("פוטנציאלי");
  });

  it("never writes the unconfigured 'ליד חדש' for a page with no team", async () => {
    // Regression: this branch returned the literal 'ליד חדש', which the
    // contacts_status_check constraint rejected (23514). The insert failed,
    // the lead was recorded as `failed`, and no contact was ever created.
    const { captured } = mockAdmin({ pageTeamId: null, contactStatuses: [] });
    await processLeadgenChange(CHANGE);
    const status = contactInsert(captured)?.status;
    expect(status).toBe("חדש");
    expect(status).not.toBe("ליד חדש");
  });

  it("never writes 'ליד חדש' when a team has no statuses configured", async () => {
    const { captured } = mockAdmin({ contactStatuses: [] });
    expect(contactInsert([])).toBeUndefined();
    await processLeadgenChange(CHANGE);
    expect(contactInsert(captured)?.status).toBe("חדש");
  });
});

describe("Facebook lead → pipeline item", () => {
  it("starts in the board's first status, not the first 'start'-tagged one", async () => {
    const { captured } = mockAdmin({
      contactStatuses: [{ name: "חדש", position: 0 }],
      stages: [
        { key: "inbox", type: "process" },
        { key: "new_lead", type: "start" },
      ],
    });
    await processLeadgenChange(CHANGE);
    const item = captured.find((c) => c.table === "pipeline_items");
    expect((item?.payload as Record<string, unknown>).stage_key).toBe("inbox");
  });
});

describe("Facebook lead → contact mapping", () => {
  it("creates the contact as a lead with the mapped fields", async () => {
    const { captured } = mockAdmin({
      contactStatuses: [{ name: "חדש", position: 0 }],
    });
    await processLeadgenChange(CHANGE);
    const row = contactInsert(captured)!;
    expect(row.full_name).toBe("Dana Cohen");
    expect(row.phone).toBe("+972500000000");
    expect(row.email).toBe("dana@example.com");
    expect(row.type).toBe("ליד");
    expect(row.team_id).toBe("team-1");
  });

  it("does not create a second contact when one already matches", async () => {
    const { captured } = mockAdmin({
      contactStatuses: [{ name: "חדש", position: 0 }],
      existingContact: { id: "existing-contact" },
    });
    await processLeadgenChange(CHANGE);
    expect(contactInsert(captured)).toBeUndefined();
    const item = captured.find((c) => c.table === "pipeline_items");
    expect(
      (item?.payload as Record<string, unknown>).contact_id,
    ).toBe("existing-contact");
  });

  it("skips pages nobody has subscribed", async () => {
    const from = vi.fn(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const builder: any = {};
      for (const m of ["select", "eq", "or", "in", "order", "limit"]) {
        builder[m] = vi.fn(() => builder);
      }
      builder.insert = vi.fn(() => builder);
      builder.upsert = vi.fn(() => builder);
      builder.then = (onOk: (v: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(onOk);
      return builder;
    });
    tryCreateAdminClient.mockReturnValue({ from });

    await expect(processLeadgenChange(CHANGE)).resolves.toBeUndefined();
    expect(fetchLeadData).not.toHaveBeenCalled();
  });
});
