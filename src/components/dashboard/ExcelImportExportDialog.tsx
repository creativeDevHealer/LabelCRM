"use client";

import * as React from "react";

/**
 * Reusable Excel import/export dialog. Used by Contacts, Tasks, Documents,
 * and Processes — they all share the same chrome (header + tabs + dropzone)
 * and only differ in their subtitle, export filename, and the rows / columns
 * each page wants to serialize.
 *
 * Notes:
 *  - Export writes a UTF-8 BOM'd CSV so Excel reads Hebrew correctly.
 *  - Cell-value escaping follows the standard RFC4180 rules (wrap in quotes
 *    when the value contains a quote, comma, or newline; double-up embedded
 *    quotes).
 *  - Import is intentionally a UI stub right now (matches Tasks/Contacts) —
 *    pages can still pass `onImport` to be notified when a file is chosen;
 *    if omitted, the dialog just tracks the picked filename locally.
 */
export type ExcelDialogColumn = { key: string; label: string };

export function ExcelImportExportDialog<T>({
  items,
  columns,
  getCellValue,
  fileName,
  subtitle,
  importHelpText,
  onImport,
  onClose,
}: {
  items: T[];
  columns: ExcelDialogColumn[];
  getCellValue: (item: T, key: string) => string;
  /** CSV filename when exporting (extension included). */
  fileName: string;
  /** Subtitle shown under the dialog title — describes which list it's
   *  importing / exporting. e.g. "ייבוא או ייצוא של רשימת אנשי הקשר". */
  subtitle: string;
  /** Helper text shown under the "upload" tab title. Defaults to a generic
   *  contacts/leads line for backwards compatibility. */
  importHelpText?: string;
  /** Optional notification when a file is picked. The dialog still shows the
   *  filename locally even if this is omitted. */
  onImport?: (file: File) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = React.useState<"import" | "export">("export");
  const [pickedName, setPickedName] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const exportCsv = () => {
    const esc = (v: string) =>
      /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    const header = columns.map((c) => esc(c.label)).join(",");
    const rows = items.map((it) =>
      columns.map((col) => esc(getCellValue(it, col.key))).join(","),
    );
    // BOM so Excel reads Hebrew/UTF-8 correctly.
    const csv = "﻿" + [header, ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const tabClass = (active: boolean) =>
    [
      "flex-1 rounded-xl py-2.5 text-[14px] font-semibold transition-colors",
      active
        ? "bg-white text-[var(--color-primary-strong)] shadow-[0_1px_3px_rgba(15,17,21,0.08)]"
        : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
    ].join(" ");

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="ניהול נתוני אקסל"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 p-6">
          <div>
            <h2 className="text-[20px] font-bold text-[var(--color-fg)]">
              ניהול נתוני אקסל
            </h2>
            <p className="mt-1 text-[14px] text-[var(--color-fg-muted)]">
              {subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="h-px bg-[var(--color-border-soft)]" />

        <div className="p-6">
          {/* Tabs — import on the right (RTL start), export on the left. */}
          <div className="flex gap-1 rounded-2xl bg-[var(--color-bg-soft)] p-1">
            <button
              type="button"
              onClick={() => setTab("import")}
              className={tabClass(tab === "import")}
            >
              העלאת קובץ
            </button>
            <button
              type="button"
              onClick={() => setTab("export")}
              className={tabClass(tab === "export")}
            >
              ייצוא נתונים
            </button>
          </div>

          {/* Content */}
          <div className="mt-5 flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-[var(--color-border)] px-6 py-10 text-center">
            <img
              src={
                tab === "export"
                  ? "/assets/export.svg"
                  : "/assets/import.svg"
              }
              alt=""
              width={120}
              height={98}
              className="select-none"
              draggable={false}
            />
            {tab === "export" ? (
              <>
                <p className="text-[18px] font-bold text-[var(--color-fg)]">
                  ייצוא כל העמודות והנתונים לקובץ Excel / CSV
                </p>
                <p className="text-[14px] text-[var(--color-fg-muted)]">
                  ייצוא של כל הנתונים הקיימים במערכת לקובץ אקסל מסודר.
                </p>
                <button
                  type="button"
                  onClick={exportCsv}
                  className="mt-2 inline-flex h-12 items-center gap-2 rounded-full bg-[var(--color-fg)] px-6 text-[14px] font-medium text-white transition-opacity hover:opacity-90"
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <path d="M7 10l5 5 5-5" />
                    <path d="M12 15V3" />
                  </svg>
                  <span>הורדת הנתונים לאקסל</span>
                </button>
              </>
            ) : (
              <>
                <p className="text-[18px] font-bold text-[var(--color-fg)]">
                  לחץ להעלאת קובץ Excel / CSV
                </p>
                <p className="text-[14px] text-[var(--color-fg-muted)]">
                  {importHelpText ??
                    "גרור את הקובץ לכאן כדי לייבא את כל הלקוחות והלידים"}
                </p>
                <input
                  ref={inputRef}
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    setPickedName(file?.name ?? null);
                    if (file && onImport) onImport(file);
                  }}
                />
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="mt-2 h-11 rounded-full border border-[var(--color-border)] bg-white px-6 text-[14px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
                >
                  עיון במחשב
                </button>
                {pickedName && (
                  <p className="text-[12px] text-[var(--color-fg-muted)]">
                    נבחר: {pickedName}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
