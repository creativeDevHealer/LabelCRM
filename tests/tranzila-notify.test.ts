import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({
  tryCreateAdminClient: vi.fn(() => null),
}));

vi.mock("@/lib/observability/report", () => ({
  reportError: vi.fn(async () => {}),
}));

describe("tranzila notify webhook", () => {
  it("returns OK when session id is missing (no retry storm)", async () => {
    const { POST } = await import("@/app/api/billing/tranzila/notify/route");
    const res = await POST(
      new Request("http://localhost/api/billing/tranzila/notify", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "Response=000",
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("OK");
  });

  it("returns ERROR when admin client is unavailable but session is present", async () => {
    const { POST } = await import("@/app/api/billing/tranzila/notify/route");
    const res = await POST(
      new Request(
        "http://localhost/api/billing/tranzila/notify?session=550e8400-e29b-41d4-a716-446655440000",
        {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: "Response=000",
        },
      ),
    );
    expect(res.status).toBe(500);
    expect(await res.text()).toBe("ERROR");
  });
});
