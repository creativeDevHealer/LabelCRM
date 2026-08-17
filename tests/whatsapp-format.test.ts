import { describe, expect, it } from "vitest";
import { parseWhatsAppMarkup } from "@/lib/whatsapp/format";

/**
 * Client request (2026-08-17): show a phone preview of the broadcast so you can
 * see how the message will look.
 *
 * WhatsApp renders `*bold*`, `_italic_`, `~strike~` and ```` ```mono``` ````,
 * so a preview that printed the markers literally would show something the
 * recipient never sees.
 *
 * The risk runs the other way too, and matters more: a broadcast full of prices
 * ("5*3"), emails or file names lighting up as bold and italic would send
 * someone off to "fix" a message that was fine. The literal cases below are the
 * point of the test file.
 */

/** Compact rendering for assertions: "text(styles)". */
const render = (s: string) =>
  parseWhatsAppMarkup(s)
    .map((seg) => {
      const on = (["bold", "italic", "strike", "mono"] as const).filter(
        (k) => seg[k],
      );
      return on.length ? `${seg.text}(${on.join("+")})` : seg.text;
    })
    .join("|");

describe("parseWhatsAppMarkup — the styles WhatsApp applies", () => {
  it("renders bold, italic and strikethrough", () => {
    expect(render("*hi*")).toBe("hi(bold)");
    expect(render("_hi_")).toBe("hi(italic)");
    expect(render("~hi~")).toBe("hi(strike)");
  });

  it("keeps the surrounding text", () => {
    expect(render("שלום *עולם* מה נשמע")).toBe("שלום |עולם(bold)| מה נשמע");
  });

  it("nests styles", () => {
    expect(render("*_hi_*")).toBe("hi(bold+italic)");
  });

  it("handles several runs in one message", () => {
    expect(render("*a* and *b*")).toBe("a(bold)| and |b(bold)");
  });

  it("lets a run span lines, as WhatsApp does", () => {
    expect(render("*one\ntwo*")).toBe("one\ntwo(bold)");
  });

  it("renders a monospace block", () => {
    expect(render("```code```")).toBe("code(mono)");
  });

  it("does not format inside monospace — an asterisk there is an asterisk", () => {
    expect(render("```a*b*c```")).toBe("a*b*c(mono)");
  });
});

describe("parseWhatsAppMarkup — text that must stay literal", () => {
  it("leaves arithmetic alone", () => {
    // "5*3 = 15*2" would otherwise bold "3 = 15".
    expect(render("5*3")).toBe("5*3");
  });

  it("leaves a lone marker alone", () => {
    expect(render("50% off*")).toBe("50% off*");
    expect(render("_")).toBe("_");
  });

  it("does not format across whitespace-padded markers", () => {
    // WhatsApp requires the run to start and end with a non-space.
    expect(render("* not bold *")).toBe("* not bold *");
  });

  it("leaves an empty pair alone", () => {
    expect(render("**")).toBe("**");
  });

  it("leaves plain text untouched", () => {
    expect(render("שלום, רצינו לעדכן אתכם")).toBe("שלום, רצינו לעדכן אתכם");
  });

  it("returns nothing for an empty message", () => {
    expect(parseWhatsAppMarkup("")).toEqual([]);
  });
});

describe("parseWhatsAppMarkup — never loses text", () => {
  it("reassembles to the original, markers aside", () => {
    // The preview must never silently drop part of the message.
    for (const input of [
      "plain",
      "*bold* and _italic_ and ~strike~",
      "5*3 and *real*",
      "```mono``` then *bold*",
      "*_nested_*",
      "trailing *",
    ]) {
      const joined = parseWhatsAppMarkup(input)
        .map((s) => s.text)
        .join("");
      const stripped = input.replace(/```/g, "").replace(/(^|[^\s])[*_~]/g, "$1");
      // Every character that was not a marker survives.
      expect(joined.replace(/[*_~]/g, "")).toBe(stripped.replace(/[*_~]/g, ""));
    }
  });
});
