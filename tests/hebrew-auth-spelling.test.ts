import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * QA BUG-004 — the login / signup / verify / forgot- and reset-password screens
 * spelled three words wrong:
 *
 *   "שחכת"   → "שכחת"   (letters swapped)
 *   "סיסמא"  → "סיסמה"  (the standard spelling; the plural "סיסמאות" is correct)
 *   "דוא׳ל"  → "דוא״ל"  (an abbreviation takes gershayim ״, not a geresh ׳)
 *
 * The scan covers all of src/ so the old spellings cannot come back through a
 * new screen or a server-action error message.
 */

const SRC = fileURLToPath(new URL("../src", import.meta.url));
const TEXT_FILE = /\.(tsx?|jsx?|mjs|cjs|json|md|mdx|html|txt)$/;

const RULES: { wrong: RegExp; right: string }[] = [
  { wrong: /שחכת/gu, right: "שכחת" },
  // "סיסמאות" (plural) is the correct spelling and must stay allowed.
  { wrong: /סיסמא(?!ות)/gu, right: "סיסמה" },
  // Geresh (U+05F3) or an ASCII apostrophe standing in for gershayim.
  { wrong: /דוא[׳']ל/gu, right: "דוא״ל" },
];

export function findAuthMisspellings(text: string): string[] {
  return RULES.flatMap(({ wrong }) => [...text.matchAll(wrong)].map((m) => m[0]));
}

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (TEXT_FILE.test(name)) yield full;
  }
}

describe("findAuthMisspellings", () => {
  it("flags the three QA misspellings", () => {
    expect(findAuthMisspellings("שחכת את הסיסמא?")).toEqual(["שחכת", "סיסמא"]);
    expect(findAuthMisspellings("דוא׳ל")).toEqual(["דוא׳ל"]);
    expect(findAuthMisspellings("דוא'ל")).toEqual(["דוא'ל"]);
  });

  it("accepts the correct forms, including the plural סיסמאות", () => {
    expect(
      findAuthMisspellings("שכחת את הסיסמה? דוא״ל. הסיסמאות אינן תואמות"),
    ).toEqual([]);
  });
});

describe("src/ uses the corrected auth spellings", () => {
  it("has no שחכת / סיסמא / דוא׳ל anywhere", () => {
    const hits: string[] = [];
    for (const file of walk(SRC)) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        for (const word of findAuthMisspellings(line)) {
          hits.push(`${relative(SRC, file)}:${i + 1}  ${word}`);
        }
      });
    }
    expect(hits).toEqual([]);
  });

  it("the login screen links to the forgot-password flow as 'שכחת את הסיסמה?'", () => {
    const login = readFileSync(join(SRC, "app", "(auth)", "login", "page.tsx"), "utf8");
    expect(login).toContain("שכחת את הסיסמה?");
    expect(login).toContain('label="דוא״ל"');
    expect(login).toContain('label="סיסמה"');
  });
});
