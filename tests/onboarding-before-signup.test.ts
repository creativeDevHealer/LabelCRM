import { afterEach, describe, expect, it, vi } from "vitest";
import type { User } from "@supabase/supabase-js";
import {
  ANONYMOUS_DRAFT_ID,
  readOnboardingDraft,
  writeOnboardingDraft,
} from "@/lib/onboarding/draft";
import { postAuthDestination } from "@/lib/auth/redirects";
import {
  ANONYMOUS_ONBOARDING_ROUTES,
  ONBOARDING_FUNNEL,
  POST_SIGNUP_ONBOARDING_START,
} from "@/lib/onboarding/funnel";

// Dev Corrections 13 (alternative flow, approved by the client 2026-10-22):
// Landing → questions (no account) → Sign Up → import → integrations → Paywall.

function stubStorage() {
  const data = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    },
  });
  return data;
}

afterEach(() => vi.unstubAllGlobals());

describe("answers given before Sign Up", () => {
  it("are adopted by the new account on first read, and the anonymous copy removed", () => {
    const data = stubStorage();
    writeOnboardingDraft(ANONYMOUS_DRAFT_ID, { fullName: "דנה", company: "סטודיו" });
    writeOnboardingDraft(ANONYMOUS_DRAFT_ID, { clientVolume: "10-50" });

    expect(readOnboardingDraft("u1")).toMatchObject({
      fullName: "דנה",
      company: "סטודיו",
      clientVolume: "10-50",
    });
    // Moved, not copied: a second account on this browser starts clean.
    expect(data.has(`label:onboarding:${ANONYMOUS_DRAFT_ID}`)).toBe(false);
    expect(readOnboardingDraft("u2")).toEqual({});
    // And the first account keeps them.
    expect(readOnboardingDraft("u1").fullName).toBe("דנה");
  });

  it("override an older draft of the same account (they are the newer answers)", () => {
    stubStorage();
    writeOnboardingDraft("u1", { fullName: "ישן", occupation: "law" });
    writeOnboardingDraft(ANONYMOUS_DRAFT_ID, { fullName: "חדש" });
    expect(readOnboardingDraft("u1")).toMatchObject({ fullName: "חדש", occupation: "law" });
  });
});

describe("routing", () => {
  it("only the questionnaire is reachable without an account", () => {
    expect([...ANONYMOUS_ONBOARDING_ROUTES].sort()).toEqual([
      "/onboarding",
      "/onboarding/activity",
      "/onboarding/profile",
    ]);
    // The import and integrations write into the workspace: account required.
    for (const r of ["/onboarding/migration", "/onboarding/integrations", "/onboarding/plan"]) {
      expect(ANONYMOUS_ONBOARDING_ROUTES.has(r)).toBe(false);
    }
  });

  it("a fresh account resumes at the step after Sign Up, an onboarded one at the dashboard", () => {
    expect(POST_SIGNUP_ONBOARDING_START).toBe("/onboarding/migration");
    expect(ONBOARDING_FUNNEL).toContain(POST_SIGNUP_ONBOARDING_START);
    const fresh = { user_metadata: {} } as unknown as User;
    const done = { user_metadata: { onboarding_completed: true } } as unknown as User;
    expect(postAuthDestination(fresh)).toBe("/onboarding/migration");
    expect(postAuthDestination(done)).toBe("/dashboard");
    expect(postAuthDestination(null)).toBe("/login");
  });
});
