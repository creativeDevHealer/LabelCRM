"use client";

/* eslint-disable @next/next/no-img-element */
import * as React from "react";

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
export function FileUploadZone({ onFile, accept = ".csv,.xlsx,.xls" }: Props) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = React.useState(false);
  const [selectedName, setSelectedName] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const allowedExts = React.useMemo(
    () =>
      accept
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.startsWith(".")),
    [accept],
  );

  const isAllowed = (file: File) => {
    const dot = file.name.lastIndexOf(".");
    if (dot === -1) return false;
    return allowedExts.includes(file.name.slice(dot).toLowerCase());
  };

  const handleFile = (file: File | undefined | null) => {
    if (!file) return;
    if (!isAllowed(file)) {
      setError("ניתן להעלות רק קבצי CSV או Excel (xls / xlsx)");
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
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        handleFile(e.dataTransfer.files?.[0]);
      }}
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
        className="hidden"
        onChange={(e) => handleFile(e.target.files?.[0])}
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
        <p className="text-[15px] font-medium text-[var(--color-fg)]">
          העלה קובץ Excel
        </p>
        <p className="text-[13px] text-[var(--color-fg-muted)]">
          עיון במחשב או גרור קובץ לכאן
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
