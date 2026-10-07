import { describe, expect, it } from "vitest";
import { renderBrandedEmail } from "@/lib/email/templates";

const email = () =>
  renderBrandedEmail({
    heading: "תזכורת לפגישה",
    paragraphs: ["יש לך פגישה שמתחילה בקרוב."],
    details: [
      { label: "פגישה", value: "Oz <Meeting>" },
      { label: "קישור לפגישה", value: "https://meet.google.com/x", href: "https://meet.google.com/x" },
    ],
    cta: { label: "פתיחת היומן", url: "https://www.uselabel.io/dashboard/calendar" },
  });

describe("renderBrandedEmail", () => {
  it("uses the PNG logo, not a text wordmark or an SVG", () => {
    const { html } = email();
    expect(html).toMatch(/<img src="https?:\/\/[^"]+\/assets\/email\/logo\.png"/);
    expect(html).not.toContain(".svg");
  });

  it("marks every block RTL, since Gmail drops the <html> dir", () => {
    const { html } = email();
    expect(html.match(/<td dir="rtl"/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
    expect(html).toContain('<p dir="rtl"');
  });

  it("uses the brand lavender for the button", () => {
    expect(email().html).toContain('bgcolor="#8B9BFF"');
  });

  it("isolates and escapes detail values, and links URLs", () => {
    const { html, text } = email();
    expect(html).toContain('<span dir="auto">Oz &lt;Meeting&gt;</span>');
    expect(html).toContain('<a href="https://meet.google.com/x" dir="auto"');
    expect(text).toContain("קישור לפגישה: https://meet.google.com/x");
  });
});
