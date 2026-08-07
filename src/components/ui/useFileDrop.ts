"use client";

import * as React from "react";

/**
 * Drag-and-drop file selection for a drop zone.
 *
 * Exists because the mechanics are easy to get subtly wrong and were, in fact,
 * wrong: the Excel import dialog told users to drag a file onto it while
 * binding no drag handlers at all, so the drop reached the browser and it
 * navigated away to display the file. A shared hook keeps the two zones we have
 * from drifting again.
 *
 * The load-bearing detail is `onDragOver` calling `preventDefault()`. An
 * element is not a drop target until it cancels the dragover event — without
 * it, `onDrop` never fires and the browser opens the file instead. That one
 * line is the whole difference between "works" and the reported bug.
 */
/**
 * Class for a hidden `<input type="file">` that a script still needs to open.
 *
 * It must stay RENDERED. Safari refuses to show the file picker when
 * `.click()` is called on an input that is `display: none` (which is what
 * Tailwind's `hidden` and the `hidden` attribute both produce) — the call is
 * silently ignored, so "click to upload" does nothing while drag-and-drop
 * keeps working. Chrome and Firefox allow it, which is why this survives
 * desktop testing and only shows up on a client's Mac.
 *
 * `sr-only` keeps the input in the layout at 1px, clipped and invisible. Pair
 * it with `tabIndex={-1}` so it doesn't become a second tab stop next to the
 * visible button.
 */
export const HIDDEN_FILE_INPUT_CLS = "sr-only";

export type FileDropProps = {
  onDragEnter: (e: React.DragEvent) => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
};

export function useFileDrop({
  accept,
  onFile,
}: {
  /** Comma-separated extension list, e.g. ".csv,.xlsx". Matches the `accept`
   *  attribute of the paired <input type="file">, which is what makes the two
   *  selection routes agree on what is allowed. */
  accept: string;
  onFile: (file: File) => void;
}): {
  dragging: boolean;
  /** Set when a dropped file was rejected by extension. Consumers render it,
   *  and may clear it via `setError` when resetting their own flow. */
  error: string | null;
  setError: (message: string | null) => void;
  dropProps: FileDropProps;
} {
  const [dragging, setDragging] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Dragging over a child fires dragleave on the parent. Counting enter/leave
  // pairs keeps the highlight steady instead of flickering over the zone's
  // icon and text.
  const depth = React.useRef(0);

  const exts = React.useMemo(
    () =>
      accept
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.startsWith(".")),
    [accept],
  );

  const take = React.useCallback(
    (file: File | null | undefined) => {
      if (!file) return;
      const dot = file.name.lastIndexOf(".");
      const ext = dot === -1 ? "" : file.name.slice(dot).toLowerCase();
      if (!exts.includes(ext)) {
        setError(`ניתן להעלות קבצים מסוג ${exts.join(", ")} בלבד`);
        return;
      }
      setError(null);
      onFile(file);
    },
    [exts, onFile],
  );

  const stopDragging = React.useCallback(() => {
    depth.current = 0;
    setDragging(false);
  }, []);

  const dropProps = React.useMemo<FileDropProps>(
    () => ({
      onDragEnter: (e) => {
        e.preventDefault();
        depth.current += 1;
        setDragging(true);
      },
      onDragOver: (e) => {
        // Required every time, not just on enter: the browser re-asks on each
        // dragover tick whether this element accepts the drop.
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      },
      onDragLeave: (e) => {
        e.preventDefault();
        depth.current -= 1;
        if (depth.current <= 0) stopDragging();
      },
      onDrop: (e) => {
        e.preventDefault();
        stopDragging();
        take(e.dataTransfer.files?.[0]);
      },
    }),
    [stopDragging, take],
  );

  return { dragging, error, setError, dropProps };
}

/**
 * Swallow file drops that land outside a drop zone while `active`.
 *
 * A near-miss — dropping on the dialog's padding rather than the dashed box —
 * otherwise navigates the tab to the dropped file, losing whatever the user was
 * in the middle of. Scope this to modal surfaces: while it is on, nothing else
 * on the page can receive a drop.
 */
export function useBlockStrayFileDrops(active: boolean): void {
  React.useEffect(() => {
    if (!active) return;
    // Zone handlers run at the target before these fire on the way up, so a
    // real drop is already handled by the time we cancel the default here.
    const swallow = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", swallow);
    window.addEventListener("drop", swallow);
    return () => {
      window.removeEventListener("dragover", swallow);
      window.removeEventListener("drop", swallow);
    };
  }, [active]);
}
