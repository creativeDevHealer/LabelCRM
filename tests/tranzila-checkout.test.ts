import { describe, it, expect, beforeEach } from "vitest";
import { buildTranzilaCheckout } from "@/lib/tranzila/client";
import { isCaptureOnlyMode, type CheckoutMode } from "@/lib/tranzila/config";

beforeEach(() => {
  process.env.TRANZILA_TERMINAL_NAME = "testterminal";
  delete process.env.TRANZILA_IFRAME_HOST;
});

function build(mode: CheckoutMode, amount = 149.9) {
  return buildTranzilaCheckout({
    plan: "growth",
    cadence: "monthly",
    mode,
    amount,
    sessionId: "sess-1",
    userEmail: "user@example.com",
    returnUrlBase: "https://site.test/api/billing/tranzila/return",
    redirectPath: "/dashboard/settings?tab=billing",
    notifyUrl: "https://site.test/api/billing/tranzila/notify?session=sess-1",
  });
}

describe("isCaptureOnlyMode", () => {
  it("is true for trial and update_card, false for immediate", () => {
    expect(isCaptureOnlyMode("trial")).toBe(true);
    expect(isCaptureOnlyMode("update_card")).toBe(true);
    expect(isCaptureOnlyMode("immediate")).toBe(false);
  });
});

describe("buildTranzilaCheckout capture modes", () => {
  it("charges immediately for the immediate mode", () => {
    const { formFields } = build("immediate", 149.9);
    expect(formFields.sum).toBe("149.9");
    expect(formFields.tranmode).toBe("AK");
  });

  it("captures a token with no charge for a trial", () => {
    const { formFields } = build("trial");
    expect(formFields.sum).toBe("0");
    expect(formFields.tranmode).toBe("K");
    expect(formFields.buttonLabel).toBe("התחל ניסיון חינם");
  });

  it("captures a token with no charge for update_card", () => {
    const { formFields } = build("update_card");
    expect(formFields.sum).toBe("0");
    expect(formFields.tranmode).toBe("K");
    expect(formFields.buttonLabel).toBe("שמירת כרטיס");
  });
});
