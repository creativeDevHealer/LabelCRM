import { describe, expect, it } from "vitest";
import { clampPopoverLeft, getSafeAreaInsets } from "@/lib/safe-area";

describe("clampPopoverLeft — Spec 8 §22", () => {
  const bounds = { minLeft: 8, maxRight: 367 }; // 375px phone, 8px margins

  it("leaves a popover that already fits where it is", () => {
    expect(clampPopoverLeft(40, 200, bounds)).toBe(40);
  });

  it("pulls a popover back in from the right edge", () => {
    expect(clampPopoverLeft(300, 200, bounds)).toBe(167);
  });

  it("pushes a popover off the left edge / notch", () => {
    expect(clampPopoverLeft(-20, 200, bounds)).toBe(8);
    expect(clampPopoverLeft(10, 200, { minLeft: 55, maxRight: 789 })).toBe(55);
  });

  it("pins to the left bound when the panel is wider than the space", () => {
    expect(clampPopoverLeft(100, 500, bounds)).toBe(8);
  });
});

describe("getSafeAreaInsets", () => {
  it("returns zero insets outside the browser", () => {
    expect(getSafeAreaInsets()).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });
});
