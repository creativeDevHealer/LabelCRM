import { afterEach, describe, expect, it } from "vitest";
import { buildHelpUrl } from "@/lib/support/help-link";

/**
 * The support ("עזרה") link hands the requester's phone and email to the team's
 * Monday form. If either is mangled in transit the form still submits — it just
 * arrives without a way to identify who sent it, which is the whole point of
 * pre-filling. So the encoding is worth pinning down.
 */

afterEach(() => {
  delete process.env.NEXT_PUBLIC_SUPPORT_FORM_URL;
});

describe("buildHelpUrl", () => {
  it("attaches both parameters to the client's form URL", () => {
    const url = new URL(buildHelpUrl("0501234567", "dana@example.com"));
    expect(url.origin + url.pathname).toBe("https://wkf.ms/4cl9xfU");
    expect(url.searchParams.get("phone")).toBe("0501234567");
    expect(url.searchParams.get("email")).toBe("dana@example.com");
  });

  it("percent-encodes a leading + so the number survives the query string", () => {
    // A raw `+` in a query string decodes to a SPACE, so an unencoded
    // "+972501234567" would reach Monday as " 972501234567" and match nothing.
    const raw = buildHelpUrl("+972501234567", "a@b.com");
    expect(raw).toContain("phone=%2B972501234567");
    expect(new URL(raw).searchParams.get("phone")).toBe("+972501234567");
  });

  it("trims incidental whitespace around the values", () => {
    const url = new URL(buildHelpUrl("  0501234567 ", " dana@example.com "));
    expect(url.searchParams.get("phone")).toBe("0501234567");
    expect(url.searchParams.get("email")).toBe("dana@example.com");
  });

  it("still sends both keys when the user has no phone on file", () => {
    // The client's spec shows `?phone=&email=`, so the form expects the keys to
    // be present even when empty rather than omitted.
    const url = buildHelpUrl("", "dana@example.com");
    expect(url).toContain("phone=");
    expect(new URL(url).searchParams.has("phone")).toBe(true);
  });

  it("honours a form URL override from the environment", () => {
    process.env.NEXT_PUBLIC_SUPPORT_FORM_URL = "https://forms.example.com/x";
    expect(buildHelpUrl("1", "a@b.com")).toBe(
      "https://forms.example.com/x?phone=1&email=a%40b.com",
    );
  });

  it("appends to a base that already carries its own query", () => {
    process.env.NEXT_PUBLIC_SUPPORT_FORM_URL = "https://forms.example.com/x?board=7";
    const url = new URL(buildHelpUrl("1", "a@b.com"));
    expect(url.searchParams.get("board")).toBe("7");
    expect(url.searchParams.get("phone")).toBe("1");
  });
});
