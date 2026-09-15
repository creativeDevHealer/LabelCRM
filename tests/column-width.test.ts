import { describe, it, expect } from "vitest";
import {
  HEADER_CHROME_PX,
  defaultColumnWidth,
  estimateHeaderTextWidth,
  headerFitWidth,
  measureHeaderTextWidth,
} from "@/lib/dashboard-utils";

describe("header-fit column widths (Spec 8 §12)", () => {
  it("falls back to the per-character estimate without a DOM", () => {
    // Vitest runs in node — no document, no canvas: the SSR path.
    expect(measureHeaderTextWidth("סוג איש קשר")).toBe(
      estimateHeaderTextWidth("סוג איש קשר"),
    );
  });

  it("estimates by character, spaces and punctuation narrower than letters", () => {
    expect(estimateHeaderTextWidth("")).toBe(0);
    expect(estimateHeaderTextWidth("תאריך יום הולדת")).toBeGreaterThan(
      estimateHeaderTextWidth("תאריך"),
    );
    expect(estimateHeaderTextWidth(" ")).toBeLessThan(
      estimateHeaderTextWidth("א"),
    );
    expect(estimateHeaderTextWidth("/")).toBeLessThan(
      estimateHeaderTextWidth("א"),
    );
  });

  it("adds the header chrome and rounds up to whole pixels", () => {
    expect(headerFitWidth("", () => 10.2)).toBe(
      Math.ceil(10.2 + HEADER_CHROME_PX),
    );
    expect(Number.isInteger(headerFitWidth("סטטוס"))).toBe(true);
  });

  it("widens a default that would truncate its header", () => {
    // "סוג איש קשר" used to default to 130px and render as "סוג איש ק…".
    expect(defaultColumnWidth("סוג איש קשר", 130, 640)).toBeGreaterThan(130);
    const value = 'סה"כ שווי (₪)';
    expect(defaultColumnWidth(value, 140, 720)).toBe(
      Math.max(140, headerFitWidth(value)),
    );
  });

  it("keeps the configured width when the header already fits", () => {
    expect(defaultColumnWidth("#", 170, 640)).toBe(170);
  });

  it("never exceeds the maximum", () => {
    expect(defaultColumnWidth("תווית ארוכה ".repeat(10), 160, 640)).toBe(640);
  });

  it("uses an injected measurement (the canvas path) when given one", () => {
    expect(defaultColumnWidth("x", 100, 640, () => 200)).toBe(
      Math.ceil(200 + HEADER_CHROME_PX),
    );
  });
});
