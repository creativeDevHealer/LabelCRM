import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  FIX_FIELDS_MESSAGE,
  INVALID_EMAIL_MESSAGE,
  isValidEmail,
  splitValidSettings,
  validateGeneralSettings,
} from "@/lib/settings-validation";

/**
 * QA BUG-006 — System Settings → General: an invalid business email made the
 * whole save a silent no-op (valid fields included). Validation is now shared
 * by the form and the server action; the form saves the valid fields and the
 * action rejects invalid ones with per-field errors instead of storing them.
 */

describe("isValidEmail", () => {
  it.each([
    "info@company.co.il",
    "first.last+crm@gmail.com",
    "a_b@sub.example.org",
    "user@דוגמה.ישראל",
    "  padded@example.com  ",
  ])("accepts %s", (v) => {
    expect(isValidEmail(v)).toBe(true);
  });

  it.each([
    "",
    "plainaddress",
    "no-at.example.com",
    "two@@example.com",
    "a@b@example.com",
    "user@example",
    "user@example.c",
    "user@.example.com",
    "user@example..com",
    ".user@example.com",
    "user.@example.com",
    "us..er@example.com",
    "user name@example.com",
    "שלום@example.com",
    "user@-example.com",
    "user@example.com.",
  ])("rejects %s", (v) => {
    expect(isValidEmail(v)).toBe(false);
  });
});

describe("validateGeneralSettings / splitValidSettings", () => {
  it("flags an invalid email with the Hebrew message", () => {
    expect(validateGeneralSettings({ email: "test@test" })).toEqual({
      email: INVALID_EMAIL_MESSAGE,
    });
    expect(INVALID_EMAIL_MESSAGE).toBe("כתובת מייל לא תקינה");
  });

  it("treats empty optional fields as valid and skips absent ones", () => {
    expect(
      validateGeneralSettings({ email: "", phone: "", postalCode: "" }),
    ).toEqual({});
    expect(validateGeneralSettings({})).toEqual({});
  });

  it("keeps the valid fields when one field is invalid", () => {
    const { valid, fieldErrors } = splitValidSettings({
      companyName: "החברה שלי",
      phone: "050-1234567",
      city: "תל אביב",
      email: "not-an-email",
    });
    expect(fieldErrors).toEqual({ email: INVALID_EMAIL_MESSAGE });
    expect(valid).toEqual({
      companyName: "החברה שלי",
      phone: "050-1234567",
      city: "תל אביב",
    });
    expect("email" in valid).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* updateSystemSettingsAction — the server-side error path              */
/* ------------------------------------------------------------------ */

const upsertCalls: Record<string, unknown>[] = [];
const upsertBehaviour = { throws: false };

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/billing/access", () => ({ billingGateError: async () => null }));
vi.mock("@/lib/db/settings", () => ({
  upsertSystemSettings: async (patch: Record<string, unknown>) => {
    if (upsertBehaviour.throws) throw new Error("network down");
    upsertCalls.push(patch);
    return {
      data: {
        logoUrl: "",
        companyName: "",
        businessId: "",
        phone: "",
        email: "",
        city: "",
        address: "",
        postalCode: "",
        updatedAt: "2026-10-22T00:00:00.000Z",
        ...patch,
      },
    };
  },
  createApiKey: async () => ({}),
  revokeApiKey: async () => ({}),
  upsertNotificationPreferences: async () => ({}),
  uploadCompanyLogo: async () => ({}),
}));

describe("updateSystemSettingsAction", () => {
  beforeEach(() => {
    upsertCalls.length = 0;
    upsertBehaviour.throws = false;
  });

  it("rejects an invalid email with a field error and stores nothing", async () => {
    const { updateSystemSettingsAction } = await import(
      "@/app/dashboard/settings/actions"
    );
    const res = await updateSystemSettingsAction({
      companyName: "החברה שלי",
      email: "bad@mail",
    });
    expect(res.data).toBeUndefined();
    expect(res.error).toBe(FIX_FIELDS_MESSAGE);
    expect(res.fieldErrors).toEqual({ email: INVALID_EMAIL_MESSAGE });
    expect(upsertCalls).toHaveLength(0);
  });

  it("saves a valid patch and returns the stored settings", async () => {
    const { updateSystemSettingsAction } = await import(
      "@/app/dashboard/settings/actions"
    );
    const res = await updateSystemSettingsAction({
      companyName: "החברה שלי",
      email: "office@company.co.il",
    });
    expect(res.error).toBeUndefined();
    expect(res.data?.email).toBe("office@company.co.il");
    expect(upsertCalls).toHaveLength(1);
  });

  it("turns a thrown DB failure into an error result instead of rejecting", async () => {
    upsertBehaviour.throws = true;
    const { updateSystemSettingsAction } = await import(
      "@/app/dashboard/settings/actions"
    );
    const res = await updateSystemSettingsAction({ city: "חיפה" });
    expect(res.data).toBeUndefined();
    expect(res.error).toBeTruthy();
  });
});
