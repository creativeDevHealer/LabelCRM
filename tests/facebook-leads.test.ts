import { describe, it, expect, vi, beforeEach } from "vitest";
import crypto from "node:crypto";

/* -------------------------------------------------------------------------
 * `after` capture — the webhook schedules lead processing there. Tests run
 * the captured callbacks explicitly so they can assert on the work that a
 * real deployment does post-response.
 * ---------------------------------------------------------------------- */

const afterCallbacks: Array<() => unknown> = [];

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    after: (fn: () => unknown) => {
      afterCallbacks.push(fn);
    },
  };
});

const processLeadgenChange = vi.fn();
vi.mock("@/lib/facebook/lead-processor", () => ({
  processLeadgenChange: (...args: unknown[]) => processLeadgenChange(...args),
}));

async function runAfterCallbacks() {
  const pending = [...afterCallbacks];
  afterCallbacks.length = 0;
  for (const cb of pending) await cb();
}

const APP_SECRET = "test-app-secret";

function signedRequest(payload: unknown): Request {
  const body = JSON.stringify(payload);
  const sig = crypto
    .createHmac("sha256", APP_SECRET)
    .update(body)
    .digest("hex");
  return new Request("http://localhost/api/webhooks/facebook/leadgen", {
    method: "POST",
    body,
    headers: { "x-hub-signature-256": `sha256=${sig}` },
  });
}

function leadgenPayload(leads: { leadgenId: string; pageId: string }[]) {
  return {
    object: "page",
    entry: leads.map((l) => ({
      id: l.pageId,
      time: 1700000000,
      changes: [
        {
          field: "leadgen",
          value: {
            leadgen_id: l.leadgenId,
            page_id: l.pageId,
            form_id: "form-1",
            created_time: 1700000000,
          },
        },
      ],
    })),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  afterCallbacks.length = 0;
  process.env.FB_APP_SECRET = APP_SECRET;
  process.env.FB_WEBHOOK_VERIFY_TOKEN = "verify-me";
});

describe("leadgen webhook", () => {
  it("processes leads via after() rather than dropping them post-response", async () => {
    // Regression: the handler used to call processLeadgenChange() without
    // awaiting and return 200 immediately. On a serverless host the
    // invocation freezes once the response is flushed, so the Graph fetch
    // and every insert were silently abandoned — and Meta, having seen a
    // 200, never redelivered. The work must be scheduled on `after`.
    const { POST } = await import(
      "@/app/api/webhooks/facebook/leadgen/route"
    );
    const res = await POST(
      signedRequest(
        leadgenPayload([{ leadgenId: "lead-1", pageId: "page-1" }]),
      ),
    );

    expect(res.status).toBe(200);
    // Nothing may run before the response is returned.
    expect(processLeadgenChange).not.toHaveBeenCalled();
    expect(afterCallbacks).toHaveLength(1);

    await runAfterCallbacks();
    expect(processLeadgenChange).toHaveBeenCalledTimes(1);
    expect(processLeadgenChange).toHaveBeenCalledWith(
      expect.objectContaining({ leadgenId: "lead-1", pageId: "page-1" }),
    );
  });

  it("processes every change in a batched delivery", async () => {
    const { POST } = await import(
      "@/app/api/webhooks/facebook/leadgen/route"
    );
    await POST(
      signedRequest(
        leadgenPayload([
          { leadgenId: "lead-1", pageId: "page-1" },
          { leadgenId: "lead-2", pageId: "page-2" },
        ]),
      ),
    );
    await runAfterCallbacks();

    expect(processLeadgenChange).toHaveBeenCalledTimes(2);
    expect(processLeadgenChange.mock.calls.map((c) => c[0].leadgenId)).toEqual([
      "lead-1",
      "lead-2",
    ]);
  });

  it("keeps going when one lead in a batch throws", async () => {
    processLeadgenChange
      .mockRejectedValueOnce(new Error("graph exploded"))
      .mockResolvedValueOnce(undefined);
    const { POST } = await import(
      "@/app/api/webhooks/facebook/leadgen/route"
    );
    await POST(
      signedRequest(
        leadgenPayload([
          { leadgenId: "bad", pageId: "page-1" },
          { leadgenId: "good", pageId: "page-1" },
        ]),
      ),
    );
    await expect(runAfterCallbacks()).resolves.toBeUndefined();
    expect(processLeadgenChange).toHaveBeenCalledTimes(2);
  });

  it("rejects an unsigned body without scheduling work", async () => {
    const { POST } = await import(
      "@/app/api/webhooks/facebook/leadgen/route"
    );
    const res = await POST(
      new Request("http://localhost/api/webhooks/facebook/leadgen", {
        method: "POST",
        body: JSON.stringify(leadgenPayload([])),
      }),
    );
    expect(res.status).toBe(401);
    expect(afterCallbacks).toHaveLength(0);
  });

  it("ignores non-leadgen changes", async () => {
    const { POST } = await import(
      "@/app/api/webhooks/facebook/leadgen/route"
    );
    await POST(
      signedRequest({
        object: "page",
        entry: [
          {
            id: "page-1",
            time: 1,
            changes: [{ field: "feed", value: { post_id: "p1" } }],
          },
        ],
      }),
    );
    await runAfterCallbacks();
    expect(processLeadgenChange).not.toHaveBeenCalled();
  });
});
