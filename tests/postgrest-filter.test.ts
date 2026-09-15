import { describe, expect, it } from "vitest";
import { postgrestQuote } from "@/lib/db/postgrest-filter";

describe("postgrestQuote", () => {
  it("wraps a plain value in double quotes", () => {
    expect(postgrestQuote("יוסי כהן")).toBe('"יוסי כהן"');
  });

  it("keeps reserved filter characters literal inside the quotes", () => {
    expect(postgrestQuote("כהן, יוסי (בע.מ)")).toBe('"כהן, יוסי (בע.מ)"');
  });

  it("escapes embedded double quotes and backslashes", () => {
    expect(postgrestQuote('בע"מ')).toBe('"בע\\"מ"');
    expect(postgrestQuote("a\\b")).toBe('"a\\\\b"');
  });
});
