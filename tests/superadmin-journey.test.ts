import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.resetModules();
  vi.doUnmock("@/lib/superadmin/access");
  vi.doUnmock("@/lib/supabase/server");
  vi.doUnmock("@/lib/analytics/events");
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

    expect(by.signup_page).toMatchObject({ count: 78, dropped: null, pctOfPrev: null });
    // The big loss: opened the page and never sent the form.
    expect(by.code_sent).toMatchObject({ count: 9, dropped: 69 });
    expect(by.code_verified).toMatchObject({ count: 8, dropped: 1 });
    expect(by.activity).toMatchObject({ count: 7, dropped: 1 });
    // A step with no data yet reports zero, not a crash or NaN.
    expect(by.plan).toMatchObject({ count: 0 });
    expect(by.trial.pctOfPrev).toBeNull();
    for (const s of steps) expect(s.hint.length).toBeGreaterThan(10);
  });
});

describe("trackOnboardingStepAction", () => {
  function setup(userId: string | null) {
    const trackEvent = vi.fn();
    vi.doMock("@/lib/analytics/events", () => ({ trackEvent }));
    vi.doMock("@/lib/supabase/server", () => ({
      createClient: async () => ({
        auth: { getClaims: async () => ({ data: userId ? { claims: { sub: userId } } : null }) },
      }),
    }));
    return trackEvent;
  }

  it("records a real onboarding page for the signed-in user", async () => {
    const trackEvent = setup("u1");
    const { trackOnboardingStepAction } = await import("@/app/onboarding/step-actions");
    await trackOnboardingStepAction("migration");
    expect(trackEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "onboarding_step_viewed",
        userId: "u1",
        metadata: { step: "migration" },
      }),
    );
  });

  it("ignores anything that is not an onboarding step (public endpoint)", async () => {
    const trackEvent = setup("u1");
    const { trackOnboardingStepAction } = await import("@/app/onboarding/step-actions");
    await trackOnboardingStepAction("<script>");
    await trackOnboardingStepAction("dashboard");
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it("ignores signed-out callers", async () => {
    const trackEvent = setup(null);
    const { trackOnboardingStepAction } = await import("@/app/onboarding/step-actions");
    await trackOnboardingStepAction("profile");
    expect(trackEvent).not.toHaveBeenCalled();
  });
});
