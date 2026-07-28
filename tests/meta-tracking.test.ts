import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { hashEmail, hashPhone, hashExternalId } from "@/lib/tracking/meta/hash";
import { asAttribution } from "@/lib/tracking/meta/attribution";
import { eventId, REGISTRATION_METHOD } from "@/lib/tracking/meta/constants";

const sha = (v: string) => createHash("sha256").update(v, "utf8").digest("hex");

describe("meta hashing (advanced matching)", () => {
  it("normalizes then SHA-256 hashes email (lowercase + trim)", () => {
    expect(hashEmail("  User@Example.COM ")).toBe(sha("user@example.com"));
  });

  it("strips non-digits from phone before hashing", () => {
    expect(hashPhone("+972 (54) 123-4567")).toBe(sha("972541234567"));
  });

  it("returns null for empty/absent PII rather than hashing an empty string", () => {
    expect(hashEmail(null)).toBeNull();
    expect(hashEmail("   ")).toBeNull();
    expect(hashPhone(undefined)).toBeNull();
    expect(hashPhone("abc")).toBeNull();
    expect(hashExternalId("")).toBeNull();
  });
});

describe("asAttribution", () => {
  it("keeps known string fields and drops empties", () => {
    const parsed = asAttribution({
      utm_source: "fb",
      utm_campaign: "",
      fbp: "fb.1.123.abc",
      unrelated: 42,
    });
    expect(parsed).toEqual({ utm_source: "fb", fbp: "fb.1.123.abc" });
  });

  it("returns null for non-objects and all-empty blobs", () => {
    expect(asAttribution(null)).toBeNull();
    expect(asAttribution("nope")).toBeNull();
    expect(asAttribution({ utm_source: "", lead_id: "" })).toBeNull();
  });
});

describe("deterministic dedup event ids", () => {
  it("derive stably from session/transaction/user keys", () => {
    expect(eventId.initiateCheckout("s1")).toBe("ic_s1");
    expect(eventId.subscribe("s1")).toBe("sub_s1");
    expect(eventId.initialPayment("t9")).toBe("ip_t9");
    expect(eventId.purchase("t9")).toBe("pur_t9");
    expect(eventId.completeRegistration("u5")).toBe("cr_u5");
  });

  it("uses email_otp (app verifies by email; client-confirmed)", () => {
    expect(REGISTRATION_METHOD).toBe("email_otp");
  });
});
