import { describe, expect, it } from "vitest";
import {
  EMPTY_UTM,
  resolveContactUtm,
  type ContactOrigin,
} from "@/lib/db/contact-types";

/**
 * Client request (2026-08-11): every contact created in the system must carry
 * UTM automatically, and a Facebook lead must have the fields filled in.
 *
 * `resolveContactUtm` is the one place that decides this, and every create
 * path — manual, Excel import, public API, assistant, landing-page webhook,
 * Facebook — routes through it. The merge rule (caller wins, origin fills the
 * gaps) is what stops the defaults from clobbering real campaign data.
 */

const ORIGINS: ContactOrigin[] = [
  "manual",
  "import",
  "api",
  "ai",
  "facebook",
  "webhook",
];

describe("resolveContactUtm", () => {
  it("never leaves a contact without a platform", () => {
    // The client's actual ask: no contact should have an empty UTM block.
    for (const origin of ORIGINS) {
      expect(resolveContactUtm(origin).platform, origin).not.toBe("");
    }
  });

  it("returns every key so the jsonb column has no undefined holes", () => {
    // The lead webhook used to write `{ source }` only, leaving the other
    // eight keys undefined — the UI reads them field by field and rendered
    // blanks.
    for (const origin of ORIGINS) {
      const utm = resolveContactUtm(origin);
      expect(Object.keys(utm).sort()).toEqual(Object.keys(EMPTY_UTM).sort());
      for (const [k, v] of Object.entries(utm)) {
        expect(typeof v, `${origin}.${k}`).toBe("string");
      }
    }
  });

  it("distinguishes the origins from each other", () => {
    const platforms = ORIGINS.map((o) => resolveContactUtm(o).platform);
    expect(new Set(platforms).size).toBe(ORIGINS.length);
  });

  it("lets caller-supplied values win over the origin default", () => {
    // An Excel sheet can carry real UTM columns; the import default must not
    // overwrite them.
    const utm = resolveContactUtm("import", {
      platform: "Google",
      source: "spring-sale",
    });
    expect(utm.platform).toBe("Google");
    expect(utm.source).toBe("spring-sale");
    // Untouched keys still get the origin's default.
    expect(utm.medium).toBe("import");
  });

  it("ignores blank and whitespace-only caller values", () => {
    // A sheet with an empty UTM column must fall back to the origin default
    // rather than storing "".
    const utm = resolveContactUtm("manual", { platform: "   ", source: "" });
    expect(utm.platform).toBe("Manual");
    expect(utm.source).toBe("");
  });

  it("trims caller values", () => {
    expect(resolveContactUtm("api", { source: "  camp  " }).source).toBe("camp");
  });

  it("tolerates null / partial input", () => {
    expect(resolveContactUtm("manual", null).platform).toBe("Manual");
    expect(resolveContactUtm("manual", {}).platform).toBe("Manual");
  });

  it("does not let a caller inject keys outside the UTM shape", () => {
    const utm = resolveContactUtm("manual", {
      // @ts-expect-error — deliberately outside ContactUtm
      injected: "nope",
    });
    expect(utm).not.toHaveProperty("injected");
  });
});
