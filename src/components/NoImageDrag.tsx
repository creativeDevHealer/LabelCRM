"use client";

import * as React from "react";

/**
 * Prevents the browser from initiating a drag-and-drop "ghost" when the user
 * drags an `<img>`. CSS handles this in WebKit/Blink via `-webkit-user-drag`,
 * but Firefox honors only the HTML `draggable` attribute or an explicit
 * dragstart canceller — this component covers that gap globally.
 */
export function NoImageDrag() {
  React.useEffect(() => {
    const onDragStart = (e: DragEvent) => {
      if (e.target instanceof HTMLImageElement) e.preventDefault();
    };
    document.addEventListener("dragstart", onDragStart);
    return () => document.removeEventListener("dragstart", onDragStart);
  }, []);
  return null;
}
