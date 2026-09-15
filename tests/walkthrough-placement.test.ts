import { describe, it, expect } from "vitest";
import {
  EDGE,
  holeBlockers,
  overlapArea,
  padRect,
  placeFloating,
  placeSheet,
  type Rect,
  type Viewport,
} from "@/lib/walkthrough/placement";

/**
 * Spec 8 §1.2 / §1.4 — where a walkthrough card may sit.
 *
 * The rule under test everywhere: the card never covers the element it is
 * describing. The old renderer assumed a 260px card and clamped it into the
 * viewport, which on a phone slid it straight over its own target.
 */

const DESKTOP: Viewport = { width: 1280, height: 800 };
const PHONE: Viewport = { width: 375, height: 667 };
const CARD_W = 360;

const card = (pos: { top: number; left: number }, h: number): Rect => ({
  ...pos,
  width: CARD_W,
  height: h,
});

const sheetRect = (side: "top" | "bottom", h: number, vp: Viewport): Rect =>
  side === "bottom"
    ? { top: vp.height - h, left: 0, width: vp.width, height: h }
    : { top: 0, left: 0, width: vp.width, height: h };

const shift = (r: Rect, dy: number): Rect => ({ ...r, top: r.top - dy });

describe("placeFloating (desktop card)", () => {
  it("puts a sidebar step's card to the LEFT of the nav item (RTL)", () => {
    const nav: Rect = { top: 200, left: 1000, width: 260, height: 44 };
    const pos = placeFloating(nav, DESKTOP, CARD_W, 220, "side");
    expect(pos.left + CARD_W).toBeLessThanOrEqual(padRect(nav).left);
    expect(overlapArea(padRect(nav), card(pos, 220))).toBe(0);
  });

  it("prefers below the target and flips above near the bottom", () => {
    const high: Rect = { top: 100, left: 600, width: 120, height: 40 };
    expect(placeFloating(high, DESKTOP, CARD_W, 220).top).toBeGreaterThan(
      high.top + high.height,
    );
    const low: Rect = { top: 700, left: 600, width: 120, height: 40 };
    const pos = placeFloating(low, DESKTOP, CARD_W, 220);
    expect(pos.top + 220).toBeLessThanOrEqual(padRect(low).top);
  });

  it("never covers the target and stays on screen wherever the target is", () => {
    for (let top = 20; top < 760; top += 40) {
      for (let left = 20; left < 1180; left += 80) {
        const target: Rect = { top, left, width: 80, height: 36 };
        for (const pref of ["auto", "side", "below"] as const) {
          const h = 240;
          const pos = placeFloating(target, DESKTOP, CARD_W, h, pref);
          expect(overlapArea(padRect(target), card(pos, h))).toBe(0);
          expect(pos.top).toBeGreaterThanOrEqual(EDGE);
          expect(pos.left).toBeGreaterThanOrEqual(EDGE);
          expect(pos.top + h).toBeLessThanOrEqual(DESKTOP.height - EDGE);
          expect(pos.left + CARD_W).toBeLessThanOrEqual(DESKTOP.width - EDGE);
        }
      }
    }
  });

  it("falls back to the edge that avoids a very tall target", () => {
    // Nothing fits above or below; the left edge is free.
    const tall: Rect = { top: 40, left: 420, width: 500, height: 720 };
    const pos = placeFloating(tall, DESKTOP, CARD_W, 260);
    expect(overlapArea(padRect(tall), card(pos, 260))).toBe(0);
  });
});

describe("placeSheet (phone sheet)", () => {
  it("docks to the bottom when there is no target", () => {
    expect(placeSheet(null, PHONE, 220)).toEqual({
      side: "bottom",
      scrollBy: 0,
    });
  });

  it("docks to the bottom for a target in the upper half", () => {
    const t: Rect = { top: 120, left: 16, width: 140, height: 44 };
    const plan = placeSheet(t, PHONE, 220);
    expect(plan).toEqual({ side: "bottom", scrollBy: 0 });
    expect(overlapArea(padRect(t), sheetRect("bottom", 220, PHONE))).toBe(0);
  });

  it("docks to the top for a target in the lower half", () => {
    const t: Rect = { top: 520, left: 16, width: 140, height: 44 };
    const plan = placeSheet(t, PHONE, 220);
    expect(plan).toEqual({ side: "top", scrollBy: 0 });
    expect(overlapArea(padRect(t), sheetRect("top", 220, PHONE))).toBe(0);
  });

  it("scrolls the target out from under the sheet when neither side is clear", () => {
    // A tall sheet and a target straddling the middle.
    const t: Rect = { top: 300, left: 16, width: 200, height: 60 };
    const plan = placeSheet(t, PHONE, 320);
    expect(plan.scrollBy).not.toBe(0);
    const after = shift(t, plan.scrollBy);
    expect(overlapArea(padRect(after), sheetRect(plan.side, 320, PHONE))).toBe(
      0,
    );
  });

  it("aligns a target taller than the free space by its top edge", () => {
    const t: Rect = { top: 100, left: 16, width: 340, height: 600 };
    const plan = placeSheet(t, PHONE, 250);
    const after = padRect(shift(t, plan.scrollBy));
    // Its beginning is visible just clear of a top sheet, or at the top edge.
    if (plan.side === "top") expect(after.top).toBeGreaterThanOrEqual(250);
    else expect(after.top).toBeGreaterThanOrEqual(EDGE);
  });

  it("keeps a nav-sized target uncovered anywhere on a phone", () => {
    for (const sheetH of [180, 220, 260]) {
      for (let top = 0; top < PHONE.height - 44; top += 20) {
        const t: Rect = { top, left: 60, width: 260, height: 44 };
        const plan = placeSheet(t, PHONE, sheetH);
        const after = shift(t, plan.scrollBy);
        expect(
          overlapArea(padRect(after), sheetRect(plan.side, sheetH, PHONE)),
          `top=${top} sheetH=${sheetH}`,
        ).toBe(0);
      }
    }
  });
});

describe("holeBlockers (click-through highlight)", () => {
  it("covers the whole screen except the hole", () => {
    const hole: Rect = { top: 100, left: 200, width: 150, height: 60 };
    const blockers = holeBlockers(hole, DESKTOP);
    const area = blockers.reduce((s, b) => s + b.width * b.height, 0);
    expect(area).toBe(DESKTOP.width * DESKTOP.height - hole.width * hole.height);
    for (const b of blockers) expect(overlapArea(b, hole)).toBe(0);
  });

  it("clamps a hole that runs off the screen edge", () => {
    const hole: Rect = { top: -10, left: 1200, width: 200, height: 60 };
    const blockers = holeBlockers(hole, DESKTOP);
    for (const b of blockers) {
      expect(b.top).toBeGreaterThanOrEqual(0);
      expect(b.left).toBeGreaterThanOrEqual(0);
      expect(b.width).toBeGreaterThan(0);
      expect(b.height).toBeGreaterThan(0);
      expect(overlapArea(b, hole)).toBe(0);
    }
  });
});
