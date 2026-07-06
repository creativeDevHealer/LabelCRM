import { describe, it, expect } from "vitest";
import {
  parseTranzilaCgiResponse,
  isTranzilaSuccessCode,
  extractTranzilaToken,
  extractTranzilaExpdate,
  extractCardMeta,
  isTranzilaTokenCaptureSuccess,
} from "@/lib/tranzila/client";

describe("parseTranzilaCgiResponse", () => {
  it("parses query-string style responses", () => {
    const out = parseTranzilaCgiResponse("Response=000&index=123&TranzilaTK=abc");
    expect(out.Response).toBe("000");
    expect(out.index).toBe("123");
    expect(out.TranzilaTK).toBe("abc");
  });

  it("parses JSON responses", () => {
    const out = parseTranzilaCgiResponse('{"Response":"000","index":5}');
    expect(out.Response).toBe("000");
    expect(out.index).toBe("5");
  });

  it("returns empty object for blank input", () => {
    expect(parseTranzilaCgiResponse("")).toEqual({});
  });
});

describe("isTranzilaSuccessCode", () => {
  it("accepts 000 and 0", () => {
    expect(isTranzilaSuccessCode("000")).toBe(true);
    expect(isTranzilaSuccessCode("0")).toBe(true);
  });
  it("rejects declines and empties", () => {
    expect(isTranzilaSuccessCode("004")).toBe(false);
    expect(isTranzilaSuccessCode("")).toBe(false);
    expect(isTranzilaSuccessCode(null)).toBe(false);
  });
});

describe("extractTranzilaToken", () => {
  it("prefers TranzilaTK then falls back", () => {
    expect(extractTranzilaToken({ TranzilaTK: "t1" })).toBe("t1");
    expect(extractTranzilaToken({ token: "t2" })).toBe("t2");
    expect(extractTranzilaToken({})).toBeNull();
  });
});

describe("extractTranzilaExpdate", () => {
  it("passes through a 4-digit expdate", () => {
    expect(extractTranzilaExpdate({ expdate: "1229" })).toBe("1229");
  });
  it("assembles MMYY from month/year fields", () => {
    expect(extractTranzilaExpdate({ expmonth: "3", expyear: "2029" })).toBe("0329");
  });
  it("returns null when nothing usable is present", () => {
    expect(extractTranzilaExpdate({})).toBeNull();
  });
});

describe("extractCardMeta", () => {
  it("pulls last4 from a masked ccno", () => {
    expect(extractCardMeta({ ccno: "############1234" }).last4).toBe("1234");
  });
  it("maps numeric cardtype to a brand", () => {
    expect(extractCardMeta({ ccno: "1234", cardtype: "2" }).brand).toBe("Visa");
  });
  it("prefers a named card type when present", () => {
    expect(
      extractCardMeta({ ccno: "1234", card_type_name: "Mastercard" }).brand,
    ).toBe("Mastercard");
  });
  it("returns nulls when nothing is present", () => {
    expect(extractCardMeta({})).toEqual({ last4: null, brand: null });
  });
});

describe("isTranzilaTokenCaptureSuccess", () => {
  it("treats a token with no response code as success (trial capture)", () => {
    expect(isTranzilaTokenCaptureSuccess({}, "tok")).toBe(true);
  });
  it("requires a token", () => {
    expect(isTranzilaTokenCaptureSuccess({ Response: "000" }, null)).toBe(false);
  });
  it("honours a failing response code", () => {
    expect(isTranzilaTokenCaptureSuccess({ Response: "004" }, "tok")).toBe(false);
  });
});
