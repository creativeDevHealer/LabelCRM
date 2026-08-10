import { describe, it, expect, vi, beforeEach } from "vitest";

const tryCreateAdminClient = vi.fn();
const listPageLeadForms = vi.fn();
const listFormLeads = vi.fn();
const processLeadgenChange = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({
  tryCreateAdminClient: () => tryCreateAdminClient(),
}));

vi.mock("@/lib/facebook/client", () => ({
  listPageLeadForms: (...a: unknown[]) => listPageLeadForms(...a),
  listFormLeads: (...a: unknown[]) => listFormLeads(...a),
}));

vi.mock("@/lib/facebook/lead-processor", () => ({
  processLeadgenChange: (...a: unknown[]) => processLeadgenChange(...a),
}));

import { importLeadsForPage } from "@/lib/facebook/lead-backfill";

/**
 * `processedLookups` is a queue: the backfill asks the DB which leads are
 * already imported BEFORE processing, then again AFTER, so each test
 * supplies the two answers in order.
 */
function mockAdmin(opts: {
  page?: {
    page_access_token?: string;
    selected_form_ids?: unknown;
    is_subscribed?: boolean;
  } | null;
  processedLookups?: string[][];
}) {
  const lookups = [...(opts.processedLookups ?? [])];
  const from = vi.fn((table: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const builder: any = {};
    for (const m of ["select", "eq", "in", "order", "limit"]) {
      builder[m] = vi.fn(() => builder);
    }
    const settle = () => {
      if (table === "facebook_pages") {
        return Promise.resolve({
          data: opts.page === undefined ? defaultPage : opts.page,
          error: null,
        });
      }
      if (table === "facebook_leads") {
        const next = lookups.shift() ?? [];
        return Promise.resolve({
          data: next.map((id) => ({ leadgen_id: id })),
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    };
    builder.maybeSingle = vi.fn(settle);
    builder.single = vi.fn(settle);
    builder.then = (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) =>
      settle().then(ok, err);
    return builder;
  });
  tryCreateAdminClient.mockReturnValue({ from });
  return { from };
}

const defaultPage = {
  page_access_token: "page-token",
  selected_form_ids: null,
  is_subscribed: true,
};

const OPTS = { workspaceUserId: "user-1", pageId: "page-1" };

beforeEach(() => {
  vi.clearAllMocks();
  processLeadgenChange.mockResolvedValue(undefined);
  listPageLeadForms.mockResolvedValue([{ id: "form-1", name: "Form One" }]);
  listFormLeads.mockResolvedValue([]);
});

describe("importLeadsForPage", () => {
  it("refuses to walk an unsubscribed page", async () => {
    // processLeadgenChange only acts on subscribed pages, so without this
    // guard the backfill would crawl the whole Graph history and then
    // discard every lead it found.
    mockAdmin({ page: { ...defaultPage, is_subscribed: false } });
    const res = await importLeadsForPage(OPTS);
    expect(res.errors[0]).toMatch(/not subscribed/);
    expect(listPageLeadForms).not.toHaveBeenCalled();
    expect(processLeadgenChange).not.toHaveBeenCalled();
  });

  it("errors when the page is unknown", async () => {
    mockAdmin({ page: null });
    const res = await importLeadsForPage(OPTS);
    expect(res.errors).toHaveLength(1);
    expect(processLeadgenChange).not.toHaveBeenCalled();
  });

  it("skips leads the webhook already imported instead of re-fetching them", async () => {
    listFormLeads.mockResolvedValue([
      { id: "lead-a", created_time: "2026-08-01T00:00:00Z" },
      { id: "lead-b", created_time: "2026-08-02T00:00:00Z" },
    ]);
    mockAdmin({
      // lead-a already present; afterwards lead-b landed too.
      processedLookups: [["lead-a"], ["lead-b"]],
    });

    const res = await importLeadsForPage(OPTS);

    expect(res.scanned).toBe(2);
    expect(res.alreadyImported).toBe(1);
    expect(res.imported).toBe(1);
    expect(res.failed).toBe(0);
    expect(processLeadgenChange).toHaveBeenCalledTimes(1);
    expect(processLeadgenChange).toHaveBeenCalledWith(
      expect.objectContaining({ leadgenId: "lead-b" }),
    );
  });

  it("counts imports from the database, not from attempts", async () => {
    // The processor swallows per-lead failures (recording them on
    // facebook_leads), so counting attempts would report leads as imported
    // that never became contacts.
    listFormLeads.mockResolvedValue([
      { id: "lead-a", created_time: "2026-08-01T00:00:00Z" },
      { id: "lead-b", created_time: "2026-08-02T00:00:00Z" },
    ]);
    mockAdmin({ processedLookups: [[], ["lead-a"]] });

    const res = await importLeadsForPage(OPTS);

    expect(processLeadgenChange).toHaveBeenCalledTimes(2);
    expect(res.imported).toBe(1);
    expect(res.failed).toBe(1);
  });

  it("reports a clean zero when nothing is in range", async () => {
    mockAdmin({ processedLookups: [[], []] });
    const res = await importLeadsForPage(OPTS);
    expect(res).toMatchObject({
      scanned: 0,
      imported: 0,
      alreadyImported: 0,
      failed: 0,
    });
    expect(processLeadgenChange).not.toHaveBeenCalled();
  });

  it("honours the page's form selection", async () => {
    listPageLeadForms.mockResolvedValue([
      { id: "form-1", name: "Wanted" },
      { id: "form-2", name: "Ignored" },
    ]);
    listFormLeads.mockResolvedValue([]);
    mockAdmin({
      page: { ...defaultPage, selected_form_ids: ["form-2"] },
      processedLookups: [[], []],
    });

    const res = await importLeadsForPage(OPTS);

    expect(res.forms).toBe(1);
    expect(listFormLeads).toHaveBeenCalledTimes(1);
    expect(listFormLeads).toHaveBeenCalledWith(
      expect.objectContaining({ formId: "form-2" }),
    );
  });

  it("clamps the window to Meta's 90-day retention", async () => {
    mockAdmin({ processedLookups: [[], []] });
    await importLeadsForPage({ ...OPTS, sinceDays: 5000 });
    const since = listFormLeads.mock.calls[0][0].since as Date;
    const days = (Date.now() - since.getTime()) / 86400000;
    expect(days).toBeLessThanOrEqual(91);
    expect(days).toBeGreaterThan(89);
  });

  it("keeps importing other forms when one form fails", async () => {
    listPageLeadForms.mockResolvedValue([
      { id: "form-1", name: "Broken" },
      { id: "form-2", name: "Fine" },
    ]);
    listFormLeads
      .mockRejectedValueOnce(new Error("graph down"))
      .mockResolvedValueOnce([
        { id: "lead-z", created_time: "2026-08-02T00:00:00Z" },
      ]);
    mockAdmin({ processedLookups: [[], ["lead-z"]] });

    const res = await importLeadsForPage(OPTS);

    expect(res.errors.some((e) => e.includes("graph down"))).toBe(true);
    expect(res.imported).toBe(1);
  });
});
