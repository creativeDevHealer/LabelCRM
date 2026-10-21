import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.resetModules();
  vi.doUnmock("@/lib/superadmin/access");
  vi.doUnmock("@/lib/supabase/server");
  vi.doUnmock("@/lib/analytics/events");
  vi.doUnmock("@/lib/supabase/admin");
});

describe("loadJourney — drop-off by page", () => {
  it("counts people per page and how many left between pages", async () => {
    // Shaped like the client's week: 78 opened /signup, 9 sent the form, 8
    // verified, then onboarding.
    const rows = [
      { event_type: "signup_started", step: "", people: 78 },
      { event_type: "user_signed_up", step: "", people: 9 },
      { event_type: "email_verified", step: "", people: 8 },
      { event_type: "onboarding_step_viewed", step: "profile", people: 8 },
      { event_type: "onboarding_step_viewed", step: "activity", people: 7 },
      { event_type: "onboarding_step_viewed", step: "migration", people: 7 },
    ];
    vi.doMock("@/lib/superadmin/access", () => ({
      adminDb: () => ({ rpc: async () => ({ data: rows, error: null }) }),
    }));
    const { loadJourney } = await import("@/lib/superadmin/queries");
    const steps = await loadJourney({ key: "7d", from: "2026-10-14", to: "2026-10-20" } as never);
    const by = Object.fromEntries(steps.map((s) => [s.key, s]));

    // The client's columns: reached / continued / dropped / drop-off %.
    expect(by.signup_page).toMatchObject({ reached: 78, continued: 9, dropped: 69 });
    expect(by.signup_page.dropPct).toBeCloseTo((69 / 78) * 100);
    expect(by.code_sent).toMatchObject({ reached: 9, continued: 8, dropped: 1 });
    expect(by.profile).toMatchObject({ reached: 8, continued: 7, dropped: 1 });
    // Onboarding pages are numbered; Sign Up / Paywall are their own stages.
    expect(by.profile.label).toBe("שלב Onboarding 1");
    expect(by.activity.label).toBe("שלב Onboarding 2");
    expect(by.code_sent.label).toBe("Sign Up");
    expect(by.plan.label).toBe("Paywall");
    // A step with no data reports zero and no drop-off %, not NaN.
    expect(by.plan).toMatchObject({ reached: 0, dropPct: null });
    // The last step has no "next".
    expect(steps.at(-1)).toMatchObject({ continued: null, dropped: null, dropPct: null });
    for (const s of steps) expect(s.hint.length).toBeGreaterThan(10);
  });
});

describe("analytics beacon — onboarding steps before and after Sign Up", () => {
  function setup(userId: string | null) {
    const trackEvent = vi.fn();
    const adoptions: { user: unknown; visitor: unknown }[] = [];
    vi.doMock("@/lib/analytics/events", () => ({ trackEvent }));
    vi.doMock("@/lib/supabase/server", () => ({
      createClient: async () => ({
        auth: { getClaims: async () => ({ data: userId ? { claims: { sub: userId } } : null }) },
      }),
    }));
    vi.doMock("@/lib/supabase/admin", () => ({
      tryCreateAdminClient: () => ({
        from: () => ({
          update: (patch: { user_id: unknown }) => ({
            is: () => ({
              eq: async (_col: string, visitor: unknown) => {
                adoptions.push({ user: patch.user_id, visitor });
                return { error: null };
              },
            }),
          }),
        }),
      }),
    }));
    return { trackEvent, adoptions };
  }

  const post = async (body: object, visitor?: string) => {
    const { NextRequest } = await import("next/server");
    const { POST } = await import("@/app/api/analytics/track/route");
    return POST(
      new NextRequest("https://www.uselabel.io/api/analytics/track", {
        method: "POST",
        body: JSON.stringify(body),
        headers: visitor ? { cookie: `lbl_vid=${visitor}` } : {},
      }),
    );
  };

  it("records an anonymous questionnaire page against the visitor id", async () => {
    const { trackEvent, adoptions } = setup(null);
    const res = await post({ event: "onboarding_step_viewed", step: "profile" }, "v1");
    expect(res.status).toBe(200);
    expect(trackEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "onboarding_step_viewed",
        userId: null,
        metadata: expect.objectContaining({ visitorId: "v1", step: "profile" }),
      }),
    );
    expect(adoptions).toEqual([]);
  });

  it("after Sign Up, moves the visitor's earlier events onto the user (one person, not two)", async () => {
    const { trackEvent, adoptions } = setup("u1");
    await post({ event: "onboarding_step_viewed", step: "migration" }, "v1");
    expect(adoptions).toEqual([{ user: "u1", visitor: "v1" }]);
    expect(trackEvent).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1" }));
  });

  it("rejects steps that are not onboarding pages (public endpoint)", async () => {
    const { trackEvent } = setup(null);
    expect((await post({ event: "onboarding_step_viewed", step: "<script>" })).status).toBe(400);
    expect((await post({ event: "onboarding_step_viewed", step: "dashboard" })).status).toBe(400);
    expect((await post({ event: "contact_created" })).status).toBe(400);
    expect(trackEvent).not.toHaveBeenCalled();
  });
});
