"use client";

import { useEffect } from "react";

/**
 * Stops Escape from OPENING the Negishot toolbar (corrections doc, item 2).
 *
 * Escape is a documented vendor shortcut ("open and close the accessibility
 * toolbar"): its document-level keydown listener calls openPanel() whenever
 * the panel is closed. Every CRM dialog also closes on Escape, so closing a
 * dialog popped the toolbar open over the page. Negishot has no setting to
 * turn the shortcut off.
 *
 * Stopping the event isn't an option — the vendor listens on `document`, the
 * same target and phase as our own dialogs' Escape handlers, so that would
 * break those too. Instead we wrap only the vendor's listener as it
 * registers. The wrapper drops a plain Escape unless the toolbar or one of
 * its modals is actually open, so Escape still CLOSES them. Everything else,
 * including the Alt+0 "show hidden launcher" shortcut, passes through.
 *
 * The vendor's listener is recognised by its source text mentioning
 * "negishot" (the `.negishot-modal` selector is a string literal, so this
 * survives minification). If a vendor update stops matching, the guard just
 * does nothing and the toolbar falls back to its stock behaviour.
 *
 * Must be installed before the script runs its setup. AccessibilityWidget
 * renders this ahead of the lazyOnload <Script>, whose loader waits for
 * window load + idle anyway.
 */

const INSTALLED = "__negishotEscapeGuard";

type KeyListener = (this: unknown, e: Event) => unknown;

function toolbarIsOpen(): boolean {
  if (document.querySelector(".negishot-modal")) return true;
  const shadow = document.getElementById("negishot-ui-host")?.shadowRoot;
  const panel = shadow?.getElementById("negishot-panel");
  return !!panel?.classList.contains("show");
}

function isVendorListener(listener: unknown): listener is KeyListener {
  return (
    typeof listener === "function" &&
    Function.prototype.toString.call(listener).includes("negishot")
  );
}

export function installNegishotEscapeGuard(doc: Document = document) {
  const flagged = doc as Document & { [INSTALLED]?: true };
  if (flagged[INSTALLED]) return;
  flagged[INSTALLED] = true;

  const guards = new WeakMap<KeyListener, EventListener>();
  const add = doc.addEventListener;
  const remove = doc.removeEventListener;

  doc.addEventListener = function (
    this: Document,
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ) {
    if (type === "keydown" && isVendorListener(listener)) {
      let guard = guards.get(listener);
      if (!guard) {
        guard = function (this: unknown, e: Event) {
          if ((e as KeyboardEvent).key === "Escape" && !toolbarIsOpen()) return;
          listener.call(this, e);
        };
        guards.set(listener, guard);
      }
      return add.call(this, type, guard, options);
    }
    return add.call(this, type, listener, options);
  } as Document["addEventListener"];

  doc.removeEventListener = function (
    this: Document,
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ) {
    const guard = isVendorListener(listener) ? guards.get(listener) : undefined;
    return remove.call(this, type, guard ?? listener, options);
  } as Document["removeEventListener"];
}

export function AccessibilityWidgetEscapeGuard() {
  useEffect(() => installNegishotEscapeGuard(), []);
  return null;
}
