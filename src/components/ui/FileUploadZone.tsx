"use client";

/* eslint-disable @next/next/no-img-element */
import * as React from "react";
import {
  HIDDEN_FILE_INPUT_CLS,
  useFileDrop,
} from "@/components/ui/useFileDrop";

type Props = {
  /** Called when the user selects a file (drag-drop or via picker). */
  onFile?: (file: File) => void;
  accept?: string;
};

/**
 * Dashed-border drop zone with a stacked-document icon, two lines of
 * copy and a "browse files" button. For the prototype this is purely
 * visual — selecting a file calls `onFile` but no upload happens.
 */
// Matches the in-app import dialog's accept list, and `parseSpreadsheetFile`
// handles every entry. Kept in step with ExcelImportExportDialog so the same
// file cannot be accepted in one importer and rejected by the other.
export function FileUploadZone({
  onFile,
  accept = ".csv,.tsv,.xlsx,.xls",
}: Props) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [selectedName, setSelectedName] = React.useState<string | null>(null);

  // Drag mechanics are shared with the in-app import dialog — see useFileDrop
  // for why they are worth centralising.
  const onFileRef = React.useRef<Props["onFile"]>(onFile);
  onFileRef.current = onFile;
  const {
    dragging: isDragging,
    error,
    setError,
    dropProps,
  } = useFileDrop({
    accept,
    onFile: React.useCallback((file: File) => {
      setSelectedName(file.name);
      onFileRef.current?.(file);
    }, []),
  });

  // The picker route bypasses the drop handlers, so it repeats their
  // accept-check rather than trusting the dialog's file input alone.
  const handlePicked = (file: File | undefined | null) => {
    if (!file) return;
    const dot = file.name.lastIndexOf(".");
    const ext = dot === -1 ? "" : file.name.slice(dot).toLowerCase();
    const allowed = accept
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.startsWith("."));
    if (!allowed.includes(ext)) {
      setError(`ניתן להעלות קבצים מסוג ${allowed.join(", ")} בלבד`);
      setSelectedName(null);
      return;
    }
    setError(null);
    setSelectedName(file.name);
    onFile?.(file);
  };

  const openPicker = () => inputRef.current?.click();

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={openPicker}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openPicker();
        }
      }}
      {...dropProps}
      className={[
        "flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed bg-white p-8 transition-colors focus:outline-none focus-visible:border-[var(--color-primary)] focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]/30",
        isDragging
          ? "border-[var(--color-primary)] bg-[var(--color-primary-bg)]/40"
          : "border-[var(--color-border)] hover:border-[var(--color-primary)] hover:bg-[var(--color-bg-soft)]",
      ].join(" ")}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        tabIndex={-1}
        className={HIDDEN_FILE_INPUT_CLS}
        onChange={(e) => handlePicked(e.target.files?.[0])}
      />

      <img
        src="/assets/import.svg"
        alt=""
        width={117}
        height={95}
        draggable={false}
        className="pointer-events-none select-none"
      />

      <div className="flex flex-col items-center gap-1 text-center">
        {/* Names CSV explicitly: the zone has always accepted it, but copy
            that said only "Excel" led users to believe it was the only
            supported format. */}
        <p className="text-[15px] font-medium text-[var(--color-fg)]">
          העלה קובץ Excel או CSV
        </p>
        <p className="text-[13px] text-[var(--color-fg-muted)]">
          עיון במחשב או גרור קובץ לכאן · xlsx, xls, csv, tsv
        </p>
      </div>

      <button
        type="button"
        onClick={(e) => {
          // Prevent the outer zone's click handler from firing twice.
          e.stopPropagation();
          openPicker();
        }}
        className="mt-2 h-[40px] rounded-full border border-[var(--color-border)] bg-white px-5 text-[14px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
      >
        עיון במחשב
      </button>

      {error ? (
        <p
          className="text-[12px] text-[var(--color-error)]"
          role="alert"
        >
          {error}
        </p>
      ) : selectedName ? (
        <p className="text-[12px] text-[var(--color-fg-muted)]">
          נבחר: {selectedName}
        </p>
      ) : null}
    </div>
  );
}
