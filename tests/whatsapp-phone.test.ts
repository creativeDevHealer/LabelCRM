import { describe, it, expect } from "vitest";
import { normaliseIlPhone } from "@/lib/whatsapp/phone";

/**
 * `normaliseIlPhone` must agree with the SQL `normalise_il_phone()` (migration
 * 20260901130000): the inbox matches chats to contacts in SQL, the assistant
 * matches numbers typed in chat here, and the two answers have to be the same.
 * These are the SQL function's own branches.
 */
describe("normaliseIlPhone", () => {
  it.each([
    ["050-123-4567", "972501234567"], // national form
    ["0501234567", "972501234567"],
    ["+972 50 123 4567", "972501234567"], // already international
    ["00972501234567", "972501234567"], // international access prefix
    ["501234567", "972501234567"], // bare 9-digit subscriber number
    ["+1 (212) 555-0100", "12125550100"], // foreign: digits as-is
  ])("%s → %s", (raw, expected) => {
    expect(normaliseIlPhone(raw)).toBe(expected);
  });

  it("returns null when there are no digits", () => {
    expect(normaliseIlPhone("")).toBeNull();
    expect(normaliseIlPhone(null)).toBeNull();
    expect(normaliseIlPhone("n/a")).toBeNull();
  });
});
