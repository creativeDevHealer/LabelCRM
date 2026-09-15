import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  LIVE_REGION_SELECTOR,
  MIN_LAYER_SIDE,
  OPENED_UI_SELECTOR,
  isOpenedLayer,
  isVisibleBox,
  resolveTarget,
  targetIds,
  type LayerFacts,
} from "@/lib/walkthrough/targets";

/**
 * Spec 8 §1.2 / §1.4 — the two DOM judgement calls behind the walkthrough.
 *
 *   resolveTarget   which element a step highlights: the first VISIBLE match,
 *                   anchors tried in order
 *   isOpenedLayer   whether a tap on the highlight "opened something" and the
 *                   tour should collapse to "המשך הדרכה" — a toast must not
 */

type FakeEl = { name: string; width: number; height: number; rendered?: boolean };

const dom = (tree: Record<string, FakeEl[]>) => (id: string) => tree[id] ?? [];
const visible = (el: FakeEl) => isVisibleBox(el);
const shown = (name: string): FakeEl => ({ name, width: 160, height: 40 });
/** `display:none` — here, or on an ancestor such as `hidden lg:block`. */
const displayNone = (name: string): FakeEl => ({ name, width: 0, height: 0 });

describe("targetIds", () => {
  it("normalises a step's target to a list", () => {
    expect(targetIds(undefined)).toEqual([]);
    expect(targetIds("a")).toEqual(["a"]);
    expect(targetIds(["a", "b"])).toEqual(["a", "b"]);
    expect(targetIds(["", "b"])).toEqual(["b"]);
  });
});

describe("isVisibleBox", () => {
  it("needs a laid-out box that is not hidden", () => {
    expect(isVisibleBox({ width: 10, height: 10 })).toBe(true);
    expect(isVisibleBox({ width: 0, height: 10 })).toBe(false);
    expect(isVisibleBox({ width: 10, height: 0 })).toBe(false);
    // visibility:hidden / opacity:0 keep their box; checkVisibility says no.
    expect(isVisibleBox({ width: 10, height: 10, rendered: false })).toBe(false);
    expect(isVisibleBox({ width: 10, height: 10, rendered: true })).toBe(true);
  });
});

describe("resolveTarget (Spec 8 §1.4)", () => {
  it("skips a hidden copy of the same anchor (the desktop sidebar below lg)", () => {
    const find = dom({
      "nav-contacts": [displayNone("desktop column"), shown("drawer")],
    });
    expect(resolveTarget(["nav-contacts"], find, visible)?.name).toBe("drawer");
  });

  it("uses the desktop rail on desktop and the phone strip on phones", () => {
    const ids = ["calendar-google", "calendar-google-mobile"];
    const desktop = dom({
      "calendar-google": [shown("rail")],
      "calendar-google-mobile": [displayNone("strip")], // lg:hidden
    });
    const phone = dom({
      "calendar-google": [displayNone("rail")], // inside hidden lg:block
      "calendar-google-mobile": [shown("strip")],
    });
    expect(resolveTarget(ids, desktop, visible)?.name).toBe("rail");
    expect(resolveTarget(ids, phone, visible)?.name).toBe("strip");
  });

  it("prefers earlier anchors when several are visible", () => {
    const find = dom({
      "whatsapp-connect-action": [shown("action")],
      "whatsapp-connect": [shown("card")],
    });
    expect(
      resolveTarget(["whatsapp-connect-action", "whatsapp-connect"], find, visible)
        ?.name,
    ).toBe("action");
  });

  it("falls back to a later anchor when the first is absent", () => {
    const find = dom({ "whatsapp-connect": [shown("card")] });
    expect(
      resolveTarget(["whatsapp-connect-action", "whatsapp-connect"], find, visible)
        ?.name,
    ).toBe("card");
  });

  it("ignores a laid-out but invisible match", () => {
    const find = dom({
      a: [{ name: "faded", width: 100, height: 40, rendered: false }],
    });
    expect(resolveTarget(["a"], find, visible)).toBeNull();
  });

  it("returns null when nothing is visible — the step goes unanchored", () => {
    expect(resolveTarget(["x", "y"], dom({ x: [displayNone("x")] }), visible))
      .toBeNull();
    expect(resolveTarget([], dom({}), visible)).toBeNull();
  });
});

describe("isOpenedLayer (Spec 8 §1.2)", () => {
  const layer = (over: Partial<LayerFacts> = {}): LayerFacts => ({
    role: null,
    inLiveRegion: false,
    onlyLiveChildren: false,
    pointerEvents: "auto",
    width: 420,
    height: 560,
    ...over,
  });

  it("collapses the tour for real dialogs, menus and drawers", () => {
    expect(isOpenedLayer(layer({ role: "dialog" }))).toBe(true);
    expect(isOpenedLayer(layer({ role: "alertdialog" }))).toBe(true);
    expect(isOpenedLayer(layer({ role: "menu", width: 180, height: 120 }))).toBe(
      true,
    );
    // A drawer: a plain `.fixed` panel, full height.
    expect(isOpenedLayer(layer({ width: 375, height: 667 }))).toBe(true);
  });

  it("ignores ui/Toast's pill (role=status)", () => {
    expect(
      isOpenedLayer(layer({ role: "status", inLiveRegion: true, height: 36 })),
    ).toBe(false);
  });

  it("ignores the Toaster wrapper (pass-through, holding only a toast)", () => {
    expect(
      isOpenedLayer(
        layer({ pointerEvents: "none", onlyLiveChildren: true, height: 40 }),
      ),
    ).toBe(false);
    // Either signal alone is enough.
    expect(isOpenedLayer(layer({ onlyLiveChildren: true }))).toBe(false);
    expect(isOpenedLayer(layer({ pointerEvents: "none" }))).toBe(false);
  });

  it("ignores live regions, alerts and tooltips", () => {
    expect(isOpenedLayer(layer({ inLiveRegion: true }))).toBe(false);
    expect(isOpenedLayer(layer({ role: "alert" }))).toBe(false);
    expect(isOpenedLayer(layer({ role: "tooltip", height: 32 }))).toBe(false);
  });

  it("still counts a dialog that merely contains a live region", () => {
    // A status line inside a dialog (WahaConnectPanel's aria-live) does not
    // make the dialog itself an announcement.
    expect(isOpenedLayer(layer({ role: "dialog", onlyLiveChildren: false }))).toBe(
      true,
    );
  });

  it("ignores tiny layers", () => {
    expect(isOpenedLayer(layer({ width: 16, height: 16 }))).toBe(false);
    expect(isOpenedLayer(layer({ width: 300, height: MIN_LAYER_SIDE - 1 }))).toBe(
      false,
    );
    expect(isOpenedLayer(layer({ width: 40, height: 40 }))).toBe(false);
    expect(isOpenedLayer(layer({ width: 0, height: 0 }))).toBe(false);
    expect(isOpenedLayer(layer({ width: 48, height: 48 }))).toBe(true);
  });
});

describe("contract with ui/Toast", () => {
  // If the toast markup changes, this is where the ignore rule has to follow.
  const toast = readFileSync(
    fileURLToPath(new URL("../src/components/ui/Toast.tsx", import.meta.url)),
    "utf8",
  );

  it("the pill is a live region the predicate skips", () => {
    expect(toast).toContain('role="status"');
    expect(LIVE_REGION_SELECTOR).toContain('[role="status"]');
  });

  it("the container is a pass-through fixed layer", () => {
    // `.fixed` makes it a candidate at all; pointer-events:none rules it out.
    expect(toast).toMatch(/pointer-events-none fixed/);
    expect(OPENED_UI_SELECTOR).toContain(".fixed");
  });
});
