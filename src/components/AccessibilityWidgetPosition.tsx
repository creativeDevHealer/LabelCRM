"use client";

import { useEffect } from "react";

/**
 * Moves the Negishot toolbar from the bottom-right to the bottom-left.
 *
 * The corner comes from the vendor's server-side config (`position:
 * "bottom-right"` baked into widget.php), so the real fix is to flip it to
 * bottom-left in the Negishot dashboard. Until that's done this pins it from
 * our side.
 *
 * It has to be done in JS: the widget lives in a shadow root
 * (`#negishot-ui-host`, mode "open"), so nothing in globals.css can reach it.
 * We append a stylesheet to that shadow root instead — last child, so it wins
 * the source-order tie against the vendor's own `!important` rules, and
 * `!important` beats the inline `right: 20px` on the button.
 *
 * The panel override is desktop-only: under 768px the vendor pins the panel to
 * both edges (full-width), and we don't want to undo that.
 *
 * QA 31/08 §1 — `bottom` is pinned here too, even though 20px is already the
 * vendor's value. The AI assistant button sits directly above this toolbar at a
 * hard-coded 92px (see AssistantWidget), and that clearance is only correct
 * while the toolbar stays in the corner. Pinning it means a vendor-side config
 * change cannot silently slide the two back on top of each other.
 *
 * Spec 8 §22 — both offsets are measured from the safe-area edge, so on an
 * iPhone the toolbar clears the home indicator and the landscape notch. The
 * assistant button adds the SAME insets to its own offsets, which keeps the
 * two stacked exactly as above; env() is 0 everywhere else. (env() resolves
 * inside a shadow root like anywhere else — it is not an inherited property.)
 */
const OVERRIDE_ID = "negishot-position-override";

const OVERRIDE_CSS = `
  #negishot-widget {
    right: auto !important;
    left: calc(20px + env(safe-area-inset-left)) !important;
    bottom: calc(20px + env(safe-area-inset-bottom)) !important;
  }

  @media (min-width: 769px) {
    #negishot-panel {
      right: auto !important;
      left: calc(20px + env(safe-area-inset-left)) !important;
    }
  }
`;

function applyOverride(): boolean {
  const shadow = document.getElementById("negishot-ui-host")?.shadowRoot;
  if (!shadow) return false;
  if (shadow.getElementById(OVERRIDE_ID)) return true;

  const style = document.createElement("style");
  style.id = OVERRIDE_ID;
  style.textContent = OVERRIDE_CSS;
  shadow.appendChild(style);
  return true;
}

export function AccessibilityWidgetPosition() {
  useEffect(() => {
    if (applyOverride()) return;

    // The widget mounts its host on <html> whenever the lazy-loaded script
    // finishes, which is after this effect. Watch for it, then stop.
    const observer = new MutationObserver(() => {
      if (applyOverride()) observer.disconnect();
    });
    observer.observe(document.documentElement, { childList: true });

    return () => observer.disconnect();
  }, []);

  return null;
}
