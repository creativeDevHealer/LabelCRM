import Script from "next/script";
import { AccessibilityWidgetEscapeGuard } from "./AccessibilityWidgetEscapeGuard";
import { AccessibilityWidgetPosition } from "./AccessibilityWidgetPosition";

/**
 * Negishot (נגישות) accessibility toolbar — the third-party widget from the
 * client's corrections doc.
 *
 * The vendor's instructions say to paste a <script src> immediately before
 * </body>. The Next equivalent is `strategy="lazyOnload"`: it loads after the
 * page is interactive, so the widget never delays first paint. Placing it at
 * the end of <body> keeps the DOM order the vendor expects.
 *
 * Gated on NEXT_PUBLIC_ACCESSIBILITY_WIDGET_CODE (the `code=` value in the
 * vendor's snippet) so dev/staging don't load it and so the code isn't
 * hard-wired into the bundle. Unset = widget not rendered.
 *
 * NOTE: the widget is licensed per-domain by the vendor. On any host that
 * isn't authorised (localhost included) the script loads but refuses to run,
 * logging "Widget not authorized for this domain". That is expected — leave
 * the env var unset locally and set it only in the production environment,
 * or ask Negishot to authorise the dev/staging host.
 *
 * NOTE: this toolbar is an overlay, not a substitute for the accessibility
 * work in the app itself — see /accessibility for the statement it supports.
 */
export function AccessibilityWidget() {
  const code = process.env.NEXT_PUBLIC_ACCESSIBILITY_WIDGET_CODE?.trim();
  if (!code) return null;

  return (
    <>
      {/* Ahead of <Script> so its guard is in place before the vendor
          registers its keydown listener. */}
      <AccessibilityWidgetEscapeGuard />
      <Script
        id="negishot-widget"
        src={`https://negishot.co.il/cdn/widget.php?code=${encodeURIComponent(code)}`}
        strategy="lazyOnload"
      />
      <AccessibilityWidgetPosition />
    </>
  );
}
