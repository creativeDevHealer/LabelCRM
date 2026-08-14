import { describe, expect, it } from "vitest";
import { normaliseCtaUrl } from "@/lib/superadmin/cta-url";

/**
 * Client report (2026-08-14): an admin typed `evolize.io` into an
 * announcement's link field and the banner sent customers to
 * `uselabel.io/evolize.io`.
 *
 * A bare `href="evolize.io"` is a relative reference by definition, so the
 * browser resolves it against the current page. The value has to be absolute
 * before it reaches the anchor.
 *
 * The scheme allow-list is the other half: this string is written into an
 * `href` on every customer's dashboard, so a `javascript:` URL would be stored
 * XSS. Only Super Admins can reach the field today — which is exactly the kind
 * of assumption that quietly stops holding.
 */

describe("normaliseCtaUrl — the reported bug", () => {
  it("makes a bare domain absolute instead of relative", () => {
    expect(normaliseCtaUrl("evolize.io")).toBe("https://evolize.io");
  });

  it("keeps the path when one was typed", () => {
    expect(normaliseCtaUrl("www.evolize.io/pricing")).toBe(
      "https://www.evolize.io/pricing",
    );
  });

  it("does not mistake a port for a scheme", () => {
    // The naive "does it contain a colon" test reads `evolize.io:8080` as
    // scheme `evolize.io:` and drops the whole link.
    expect(normaliseCtaUrl("evolize.io:8080/app")).toBe(
      "https://evolize.io:8080/app",
    );
  });

  it("trims what the admin pasted", () => {
    expect(normaliseCtaUrl("  evolize.io  ")).toBe("https://evolize.io");
  });
});

describe("normaliseCtaUrl — links that are already fine", () => {
  it("leaves https alone", () => {
    expect(normaliseCtaUrl("https://evolize.io/x?a=1#b")).toBe(
      "https://evolize.io/x?a=1#b",
    );
  });

  it("leaves an explicit http downgrade alone", () => {
    // Typing `http://` is a deliberate choice; silently upgrading could break
    // a host that does not serve TLS.
    expect(normaliseCtaUrl("http://internal.example")).toBe(
      "http://internal.example",
    );
  });

  it("accepts a scheme typed in capitals", () => {
    expect(normaliseCtaUrl("HTTPS://evolize.io")).toBe("HTTPS://evolize.io");
  });

  it("keeps mailto and tel, which are ordinary CTA targets", () => {
    expect(normaliseCtaUrl("mailto:hi@evolize.io")).toBe("mailto:hi@evolize.io");
    expect(normaliseCtaUrl("tel:+972501234567")).toBe("tel:+972501234567");
  });

  it("keeps a root-relative in-app link relative", () => {
    // The one case where resolving against uselabel.io is the whole point.
    expect(normaliseCtaUrl("/dashboard/settings?tab=billing")).toBe(
      "/dashboard/settings?tab=billing",
    );
  });
});

describe("normaliseCtaUrl — refused schemes", () => {
  it("drops javascript: rather than writing it into an href", () => {
    expect(normaliseCtaUrl("javascript:alert(1)")).toBe("");
    // Case and padding are not a way around the check.
    expect(normaliseCtaUrl("  JaVaScRiPt:alert(1)")).toBe("");
  });

  it("drops data: URLs", () => {
    expect(normaliseCtaUrl("data:text/html,<script>alert(1)</script>")).toBe("");
  });

  it("refuses anything unrecognised instead of passing it through", () => {
    // An allow-list, not a deny-list: a scheme nobody thought about is
    // refused by default rather than reaching the anchor.
    expect(normaliseCtaUrl("file:///etc/passwd")).toBe("");
    expect(normaliseCtaUrl("vbscript:msgbox(1)")).toBe("");
    expect(normaliseCtaUrl("intent://scan#Intent;end")).toBe("");
  });
});

describe("normaliseCtaUrl — empty and edge input", () => {
  it("treats blank as no link", () => {
    expect(normaliseCtaUrl("")).toBe("");
    expect(normaliseCtaUrl("   ")).toBe("");
  });

  it("pins a protocol-relative URL to https", () => {
    // `//evolize.io` looks relative but is absolute, inheriting the page's
    // scheme. Left alone it would work, but it is not what the admin meant to
    // write and it breaks if the page is ever served over http.
    expect(normaliseCtaUrl("//evolize.io")).toBe("https://evolize.io");
  });
});
