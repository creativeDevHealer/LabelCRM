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
    expect(formFields.hidesum).toBeUndefined();
  });

  // Capture-only modes verify (J5) a ₪1 hold rather than sending sum=0:
  // Tranzila's page script refuses to open a wallet sheet without a positive
  // sum, so sum=0 silently made these checkouts card-only. Nothing is
  // captured, and hidesum keeps the ₪1 off the customer's screen.
  it("verifies and tokenizes without capturing for a trial", () => {
    const { formFields } = build("trial");
    expect(formFields.sum).toBe("1");
    expect(formFields.tranmode).toBe("VK");
    expect(formFields.hidesum).toBe("1");
    expect(formFields.buttonLabel).toBe("התחל ניסיון חינם");
  });

  it("verifies and tokenizes without capturing for update_card", () => {
    const { formFields } = build("update_card");
    expect(formFields.sum).toBe("1");
    expect(formFields.tranmode).toBe("VK");
    expect(formFields.hidesum).toBe("1");
    expect(formFields.buttonLabel).toBe("שמירת כרטיס");
  });

  it.each(["immediate", "trial", "update_card"] as const)(
    "offers Apple Pay and Google Pay in %s mode",
    (mode) => {
      const { formFields } = build(mode);
      expect(formFields.apple_pay).toBe("1");
      expect(formFields.google_pay).toBe("1");
      expect(formFields.allowpaymentrequest).toBe("true");
    },
  );
});
