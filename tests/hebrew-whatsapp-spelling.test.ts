import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Spec 8 §19 — the product spells the brand one way in Hebrew: "וואטסאפ".
 *
 * Variants creep in one string at a time (ווטסאפ, וואצאפ, וואטסאף, "ווטס אפ"),
 * and each one looks like a typo to exactly the Hebrew-reading customer the UI
 * is written for. This fails the build on any of them anywhere under src/ —
 * UI copy, error messages, comments alike.
 */

const APPROVED = "וואטסאפ";
const SRC = fileURLToPath(new URL("../src", import.meta.url));
const TEXT_FILE = /\.(tsx?|jsx?|mjs|cjs|json|md|mdx|css|html|txt)$/;

/**
 * Hebrew shaped like the brand: a double-vav (or vav-alef) start, the טס / צ
 * core, a final פ or ף — alefs optional, and a space, hyphen, maqaf or geresh
 * allowed where people split it. Anything it matches that is not exactly the
 * approved spelling is a misspelling. Prefixed forms (הוואטסאפ, לוואטסאפ) match
 * as the approved word itself, because the scan starts at the double vav.
 */
const LOOKS_LIKE_BRAND = /(?:וו|וא)א?(?:[טת][סצ]|צ)[\s'׳\-־]*א?[פף]/gu;

export function findMisspellings(text: string): string[] {
  return [...text.matchAll(LOOKS_LIKE_BRAND)]
    .map((m) => m[0])
    .filter((word) => word !== APPROVED);
}

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (TEXT_FILE.test(name)) yield full;
  }
}

describe("Hebrew brand spelling", () => {
  it("catches the known misspellings", () => {
    for (const wrong of [
      "ווטסאפ",
      "וואצאפ",
      "ווצאפ",
      "ווטצאפ",
      "וואטצאפ",
      "וואטסאף",
      "ווטסאף",
      "וואטספ",
      "ואטסאפ",
      "וואטס אפ",
      "ווטס-אפ",
      "וואצ'אפ",
    ]) {
      expect(findMisspellings(`שלחו ב${wrong} עכשיו`), wrong).toEqual([wrong]);
    }
  });

  it("passes the approved spelling in every prefixed form", () => {
    for (const ok of [
      "וואטסאפ",
      "הוואטסאפ",
      "בוואטסאפ",
      "לוואטסאפ",
      "ווואטסאפ",
      "שבוואטסאפ",
      "וואטסאפים",
      "טלפון/וואטסאפ",
    ]) {
      expect(findMisspellings(ok), ok).toEqual([]);
    }
  });

  it("leaves ordinary words that share its letters alone", () => {
    for (const word of ["מוצפן", "יוסף", "הוצאה", "תוצאה", "ווטרינר", "מוצף"]) {
      expect(findMisspellings(word), word).toEqual([]);
    }
  });

  it("no file under src/ spells it any other way", () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      const text = readFileSync(file, "utf8");
      if (!/[א-ת]/.test(text)) continue;
      text.split(/\r?\n/).forEach((line, i) => {
        for (const hit of findMisspellings(line)) {
          offenders.push(`${relative(SRC, file)}:${i + 1}  ${hit}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
