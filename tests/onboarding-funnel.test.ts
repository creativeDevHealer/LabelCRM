import { describe, it, expect } from "vitest";
import {
  ONBOARDING_FUNNEL,
  isOnboardingRoute,
  isPostSignupRoute,
} from "@/lib/onboarding/funnel";

/**
 * QA 31/08 §7 — "if the user reaches the Excel import step and clicks Skip, the
 * user should still continue to the integrations step. Skipping the Excel step
 * must not skip Google / WhatsApp / Facebook."
 *
 * The reported symptom pointed at the Skip button, but the button was fine:
 * skip and complete both run `proceed()` → /processing → /integrations. The
 * cause was here. `completeOnboarding` sets `onboarding_completed = true` on
 * the import step, and the middleware bounces an onboarded user off any
 * `/onboarding/*` route that is not explicitly allowed through — and
 * /integrations was not on that list. So the integrations step was unreachable
 * for everyone, whether they skipped the import or completed it, and /plan
 * behind it was unreachable too.
 *
 * Nothing about that failure is loud: no error, no log, just a screen the user
 * never sees. Hence a test on the list itself.
 */
describe("onboarding funnel", () => {
  it("keeps the whole post-completion tail reachable", () => {
    // Everything from /processing onward runs AFTER the flag is set.
    expect(isPostSignupRoute("/onboarding/processing")).toBe(true);
    expect(isPostSignupRoute("/onboarding/integrations")).toBe(true);
    expect(isPostSignupRoute("/onboarding/plan")).toBe(true);
  });

  it("still sends an onboarded user away from the pre-completion steps", () => {
    // These run before the flag is set, so an onboarded user reaching one is
    // re-entering a finished funnel and belongs on the dashboard.
    expect(isPostSignupRoute("/onboarding/profile")).toBe(false);
    expect(isPostSignupRoute("/onboarding/activity")).toBe(false);
    expect(isPostSignupRoute("/onboarding/migration")).toBe(false);
    expect(isPostSignupRoute("/onboarding")).toBe(false);
  });

  it("allowlists every step at or after the completion point", () => {
    // The list is derived from the funnel rather than retyped, which is what
    // stops a new screen added after /processing from being silently omitted.
    // This asserts that derivation rather than the literal three routes.
    const completionIndex = ONBOARDING_FUNNEL.indexOf("/onboarding/processing");
    expect(completionIndex).toBeGreaterThan(-1);

    ONBOARDING_FUNNEL.forEach((route, i) => {
      expect(isPostSignupRoute(route)).toBe(i >= completionIndex);
    });
  });

  it("recognises onboarding routes without matching lookalikes", () => {
    expect(isOnboardingRoute("/onboarding")).toBe(true);
    expect(isOnboardingRoute("/onboarding/profile")).toBe(true);
    expect(isOnboardingRoute("/dashboard")).toBe(false);
    // A prefix match on "/onboarding" alone would swallow this.
    expect(isOnboardingRoute("/onboarding-guide")).toBe(false);
  });
});
