import { describe, it, expect, vi, beforeEach } from "vitest";

const trialAvailable = vi.fn();

vi.mock("@/lib/db/billing", () => ({
  trialAvailable: () => trialAvailable(),
}));

import {
  resolveCheckoutModeForUser,
  TRIAL_ALREADY_USED_MESSAGE,
} from "@/lib/billing/checkout-mode";

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.TRANZILA_TRIAL_ENABLED;
});

describe("resolveCheckoutModeForUser", () => {
  it("honours an explicit trial when the user still has one", async () => {
    trialAvailable.mockResolvedValue(true);
    expect(await resolveCheckoutModeForUser("trial")).toEqual({
      ok: true,
      mode: "trial",
    });
  });

  it("refuses an explicit trial once the user has spent theirs", async () => {
    // The UI promised free days. Charging instead would be a bait-and-switch,
    // so this path must fail loudly rather than fall back to a purchase.
    trialAvailable.mockResolvedValue(false);
    expect(await resolveCheckoutModeForUser("trial")).toEqual({
      ok: false,
      error: TRIAL_ALREADY_USED_MESSAGE,
    });
  });

  it("downgrades an env-defaulted trial to an immediate charge", async () => {
    // The regression this file exists for: with the flag on, an unspecified
    // mode used to resolve to "trial" and then get refused, leaving a
    // returning customer unable to pay at all.
    process.env.TRANZILA_TRIAL_ENABLED = "true";
    trialAvailable.mockResolvedValue(false);
    expect(await resolveCheckoutModeForUser()).toEqual({
      ok: true,
      mode: "immediate",
    });
  });

  it("keeps the env-defaulted trial for a first-time buyer", async () => {
    process.env.TRANZILA_TRIAL_ENABLED = "true";
    trialAvailable.mockResolvedValue(true);
    expect(await resolveCheckoutModeForUser()).toEqual({
      ok: true,
      mode: "trial",
    });
  });

  it("charges immediately when the trial flag is off, without asking the DB", async () => {
    trialAvailable.mockResolvedValue(true);
    expect(await resolveCheckoutModeForUser()).toEqual({
      ok: true,
      mode: "immediate",
    });
    expect(trialAvailable).not.toHaveBeenCalled();
  });

  it("never treats update_card as a trial", async () => {
    process.env.TRANZILA_TRIAL_ENABLED = "true";
    trialAvailable.mockResolvedValue(false);
    expect(await resolveCheckoutModeForUser("update_card")).toEqual({
      ok: true,
      mode: "update_card",
    });
    expect(trialAvailable).not.toHaveBeenCalled();
  });

  it("leaves a forced immediate charge alone", async () => {
    process.env.TRANZILA_TRIAL_ENABLED = "true";
    trialAvailable.mockResolvedValue(true);
    expect(await resolveCheckoutModeForUser("immediate")).toEqual({
      ok: true,
      mode: "immediate",
    });
    expect(trialAvailable).not.toHaveBeenCalled();
  });
});
