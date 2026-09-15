"use client";

/* eslint-disable @next/next/no-img-element */
import * as React from "react";
import {
  autoMapColumns,
  parseSpreadsheetFile,
  type ParsedTable,
} from "@/lib/import/parse-table";
import {
  HIDDEN_FILE_INPUT_CLS,
  useBlockStrayFileDrops,
  useFileDrop,
} from "@/components/ui/useFileDrop";

/** Kept next to the <input accept> below — the drop zone and the file picker
 *  must agree on what they take. */
const ACCEPTED_FILE_TYPES = ".csv,.tsv,.xlsx,.xls";

/**
 * Reusable Excel import/export dialog. Used by Contacts, Tasks, Documents,
 * and Processes — they all share the same chrome (header + tabs + dropzone)
 * and only differ in their subtitle, export filename, and the rows / columns
 * each page wants to serialize.
 *
 * Export:
 *  - Writes a UTF-8 BOM'd CSV so Excel reads Hebrew correctly.
 *  - Cell-value escaping follows RFC4180 (wrap in quotes when the value
 *    contains a quote, comma, or newline; double-up embedded quotes).
 *
 * Import (only shown when the page passes `onImport`):
 *  - Parses CSV / TSV / XLSX via `parseSpreadsheetFile`.
 *  - Auto-maps the file's headers to the page's columns, then lets the user
 *    correct the mapping before applying.
 *  - Hands the mapped rows (keyed by column key) to `onImport`, which persists
 *    them and returns a `{ created, skipped, error }` summary.
 */
export type ExcelDialogColumn = { key: string; label: string };

export type ExcelImportResult = {
  created: number;
  skipped?: number;
  /** Something the user should know about rows that WERE imported — e.g.
   *  an unknown status replaced by the default (Spec 8 §10). */
  notice?: string;
  error?: string;
};

type ImportStep = "pick" | "map" | "importing" | "done";

export function ExcelImportExportDialog<T>({
  items,
  columns,
  getCellValue,
  fileName,
  totalCount,
  subtitle,
  importHelpText,
  onImport,
  requireAnyOf,
  onClose,
}: {
  items: T[];
  columns: ExcelDialogColumn[];
  getCellValue: (item: T, key: string) => string;
  /** CSV filename when exporting (extension included). Gets a "-מסונן" suffix
   *  automatically when the export covers a filtered subset. */
  fileName: string;
  /** How many records exist in total, ignoring filters. When this exceeds
   *  `items.length` the dialog states that the export is a filtered subset —
   *  otherwise a partial export is indistinguishable from a complete one,
   *  both on screen and in the resulting file. */
  totalCount?: number;
  /** Subtitle shown under the dialog title — describes which list it's
   *  importing / exporting. e.g. "ייבוא או ייצוא של רשימת אנשי הקשר". */
  subtitle: string;
  /** Helper text shown under the "upload" tab title. Defaults to a generic
   *  contacts/leads line for backwards compatibility. */
  importHelpText?: string;
  /** Persist parsed + mapped rows (keyed by column key). When omitted the
   *  import tab is hidden entirely (export-only dialog). */
  onImport?: (rows: Record<string, string>[]) => Promise<ExcelImportResult>;
  /** Columns that identify a record — at least one must be mapped for the
   *  import to produce anything. Without this the dialog happily accepts a
   *  mapping of only, say, "status", then every row is discarded server-side
   *  and the user gets a failure they had no way to anticipate. */
  requireAnyOf?: { keys: string[]; message: string };
  onClose: () => void;
}) {
  const importable = typeof onImport === "function";
  // A filtered export has to announce itself. Writing a subset under a name
  // like "contacts.csv" produces a file that looks complete and is not — and
  // whoever opens it later has no way to tell.
  const isFiltered = totalCount != null && totalCount > items.length;
  const [tab, setTab] = React.useState<"import" | "export">("export");

  // Import flow state.
  const [step, setStep] = React.useState<ImportStep>("pick");
  const [parsed, setParsed] = React.useState<ParsedTable | null>(null);
  const [pickedName, setPickedName] = React.useState<string | null>(null);
  /** columnKey -> fileHeader ("" means "don't import this column"). */
  const [mapping, setMapping] = React.useState<Record<string, string>>({});
  const [parseError, setParseError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<ExcelImportResult | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleFileRef = React.useRef<(file: File) => void>(() => {});
  const { dragging, error: dropError, setError: setDropError, dropProps } =
    useFileDrop({
      accept: ACCEPTED_FILE_TYPES,
      // Routed through a ref so the hook's handlers keep a stable identity —
      // `handleFile` is redefined every render.
      onFile: React.useCallback((file: File) => handleFileRef.current(file), []),
    });

  // A drop that misses the dashed box would otherwise navigate the tab to the
  // file and lose the dialog entirely.
  useBlockStrayFileDrops(true);

  const resetImport = () => {
    setStep("pick");
    setParsed(null);
    setPickedName(null);
    setMapping({});
    setParseError(null);
    setDropError(null);
    setResult(null);
  };

  const exportCsv = () => {
    const esc = (v: string) =>
      /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    const header = columns.map((c) => esc(c.label)).join(",");
    const rows = items.map((it) =>
      columns.map((col) => esc(getCellValue(it, col.key))).join(","),
    );
    // BOM so Excel reads Hebrew/UTF-8 correctly.
    const csv = "\uFEFF" + [header, ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    // Marked in the filename rather than as a comment row: a leading comment
    // line would break the header for anything re-importing the file.
    a.download = isFiltered
      ? fileName.replace(/(\.[^.]+)?$/, (ext) => `-מסונן${ext}`)
      : fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFile = async (file: File | null | undefined) => {
    if (!file) return;
    setParseError(null);
    setPickedName(file.name);
    try {
      const table = await parseSpreadsheetFile(file);
      if (table.headers.length === 0 || table.rows.length === 0) {
        setParseError("הקובץ ריק או שלא זוהו עמודות/שורות");
        return;
      }
      setParsed(table);
      setMapping(autoMapColumns(table.headers, columns));
      setStep("map");
    } catch {
      setParseError("קריאת הקובץ נכשלה. נסה קובץ CSV או Excel תקין.");
    }
  };

  handleFileRef.current = (file: File) => void handleFile(file);

  const mappedCount = Object.values(mapping).filter(Boolean).length;
  const missingIdentifier =
    requireAnyOf != null &&
    !requireAnyOf.keys.some((k) => Boolean(mapping[k]));
  const blockReason =
    mappedCount === 0
      ? "יש להתאים לפחות עמודה אחת כדי לייבא."
      : missingIdentifier
        ? requireAnyOf!.message
        : null;

  const applyImport = async () => {
    if (!parsed || !onImport) return;
    setStep("importing");
    // Build rows keyed by column key from the chosen mapping.
    const rows = parsed.rows.map((r) => {
      const out: Record<string, string> = {};
      for (const col of columns) {
        const header = mapping[col.key];
        if (header) out[col.key] = r[header] ?? "";
      }
      return out;
    });
    try {
      const res = await onImport(rows);
      setResult(res);
    } catch (err) {
      // Show what actually broke. Swallowing it behind "try again" made every
      // failure look identical and left users (and support) with nothing to go
      // on — the same import failed repeatedly with no way to tell why.
      console.error("[import] failed", err);
      const message = err instanceof Error ? err.message.trim() : "";
      setResult({
        created: 0,
        error: message || "הייבוא נכשל מסיבה לא ידועה. נסו שוב.",
      });
    }
    setStep("done");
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
        className="dialog-anim-card flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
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

        <div className="min-h-0 flex-1 overflow-y-auto p-6">
          {/* Tabs — only when the page supports import. */}
          {importable && (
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
          )}

          {/* ---------------- Export ---------------- */}
          {(!importable || tab === "export") && (
            <div className="mt-5 flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-[var(--color-border)] px-6 py-10 text-center">
              <img
                src="/assets/export.svg"
                alt=""
                width={120}
                height={98}
                className="select-none"
                draggable={false}
              />
              <p className="text-[18px] font-bold text-[var(--color-fg)]">
                {isFiltered
                  ? "ייצוא הרשומות המסוננות לקובץ Excel / CSV"
                  : "ייצוא כל העמודות והנתונים לקובץ Excel / CSV"}
              </p>
              <p className="text-[14px] text-[var(--color-fg-muted)]">
                {isFiltered
                  ? `הייצוא כולל ${items.length} מתוך ${totalCount} רשומות, בהתאם לסינון הפעיל. שם הקובץ יסומן כמסונן.`
                  : "ייצוא של כל הנתונים הקיימים במערכת לקובץ אקסל מסודר."}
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
            </div>
          )}

          {/* ---------------- Import ---------------- */}
          {importable && tab === "import" && (
            <div className="mt-5">
              {step === "pick" && (
                // The whole box is the target: it promises both "click to
                // upload" and "drag here", so both have to actually work.
                //
                // Deliberately not role="button" — that would nest the real
                // "עיון במחשב" button inside another control. The box is a
                // mouse/drag convenience; keyboard and assistive tech get the
                // one genuine button below.
                <div
                  onClick={() => inputRef.current?.click()}
                  {...dropProps}
                  className={[
                    "flex cursor-pointer flex-col items-center gap-3 rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors",
                    dragging
                      ? "border-[var(--color-primary)] bg-[var(--color-primary-bg)]/40"
                      : "border-[var(--color-border)] hover:border-[var(--color-primary)] hover:bg-[var(--color-bg-soft)]",
                  ].join(" ")}
                >
                  <img
                    src="/assets/import.svg"
                    alt=""
                    width={120}
                    height={98}
                    className="pointer-events-none select-none"
                    draggable={false}
                  />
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
                    accept={ACCEPTED_FILE_TYPES}
                    tabIndex={-1}
                    className={HIDDEN_FILE_INPUT_CLS}
                    onChange={(e) => {
                      void handleFile(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    onClick={(e) => {
                      // The zone opens the picker too — without this the click
                      // bubbles and opens it twice.
                      e.stopPropagation();
                      inputRef.current?.click();
                    }}
                    className="mt-2 h-11 rounded-full border border-[var(--color-border)] bg-white px-6 text-[14px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
                  >
                    עיון במחשב
                  </button>
                  {(dropError || parseError) && (
                    <p className="text-[13px] text-[var(--color-error)]" role="alert">
                      {dropError ?? parseError}
                    </p>
                  )}
                </div>
              )}

              {step === "map" && parsed && (
                <div className="flex flex-col gap-4">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[14px] font-semibold text-[var(--color-fg)]">
                      התאמת עמודות
                    </p>
                    <p className="text-[12px] text-[var(--color-fg-muted)]">
                      {pickedName} · {parsed.rows.length} שורות
                    </p>
                  </div>
                  <p className="text-[13px] text-[var(--color-fg-muted)]">
                    התאמנו אוטומטית את העמודות מהקובץ שלך. אפשר לשנות כל התאמה
                    לפני הייבוא.
                  </p>

                  <div className="flex flex-col gap-2 rounded-2xl border border-[var(--color-border-soft)] p-3">
                    {columns.map((col) => (
                      <div
                        key={col.key}
                        className="grid grid-cols-[1fr_auto_1fr] items-center gap-2"
                      >
                        <span className="truncate text-[13px] font-medium text-[var(--color-fg)]">
                          {col.label}
                        </span>
                        <span
                          aria-hidden="true"
                          className="text-[var(--color-fg-muted)]"
                        >
                          ←
                        </span>
                        <select
                          value={mapping[col.key] ?? ""}
                          onChange={(e) =>
                            setMapping((m) => ({
                              ...m,
                              [col.key]: e.target.value,
                            }))
                          }
                          className="h-9 w-full rounded-lg border border-[var(--color-border)] bg-white px-2 text-[13px] text-[var(--color-fg)] outline-none focus:border-[var(--color-primary)]"
                        >
                          <option value="">— דלג —</option>
                          {parsed.headers.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={resetImport}
                      className="h-11 rounded-full border border-[var(--color-border)] bg-white px-5 text-[14px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
                    >
                      בחר קובץ אחר
                    </button>
                    <button
                      type="button"
                      onClick={applyImport}
                      disabled={blockReason !== null}
                      className="h-11 rounded-full bg-[var(--color-fg)] px-6 text-[14px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      ייבא {parsed.rows.length} שורות
                    </button>
                  </div>
                  {blockReason && (
                    <p className="text-[12px] text-[var(--color-error)]">
                      {blockReason}
                    </p>
                  )}
                </div>
              )}

              {step === "importing" && (
                <div className="flex flex-col items-center gap-3 py-12 text-center">
                  <span className="h-10 w-10 animate-spin rounded-full border-[3px] border-[var(--color-border)] border-t-[var(--color-primary)]" />
                  <p className="text-[15px] font-medium text-[var(--color-fg)]">
                    מייבא נתונים...
                  </p>
                </div>
              )}

              {step === "done" && result && (
                <div className="flex flex-col items-center gap-3 py-10 text-center">
                  {result.error ? (
                    <>
                      <span className="grid h-12 w-12 place-items-center rounded-full bg-[#FEE2E5]">
                        <svg
                          width="24"
                          height="24"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="#FF2056"
                          strokeWidth="2"
                          strokeLinecap="round"
                          aria-hidden="true"
                        >
                          <path d="M18 6 6 18M6 6l12 12" />
                        </svg>
                      </span>
                      <p className="text-[16px] font-bold text-[var(--color-fg)]">
                        הייבוא נכשל
                      </p>
                      <p className="text-[13px] text-[var(--color-error)]">
                        {result.error}
                      </p>
                    </>
                  ) : (
                    <>
                      <span className="grid h-12 w-12 place-items-center rounded-full bg-[#D1FADF]">
                        <svg
                          width="24"
                          height="24"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="#027A48"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M20 6 9 17l-5-5" />
                        </svg>
                      </span>
                      <p className="text-[16px] font-bold text-[var(--color-fg)]">
                        הייבוא הושלם
                      </p>
                      <p className="text-[13px] text-[var(--color-fg-muted)]">
                        יובאו {result.created} רשומות
                        {result.skipped
                          ? ` · דולגו ${result.skipped} שורות ריקות`
                          : ""}
                      </p>
                      {result.notice && (
                        <p
                          role="status"
                          className="max-w-[360px] rounded-xl bg-[#FFF7E6] px-4 py-2.5 text-center text-[13px] font-medium text-[#92400E]"
                        >
                          {result.notice}
                        </p>
                      )}
                    </>
                  )}
                  <div className="mt-2 flex gap-3">
                    <button
                      type="button"
                      onClick={resetImport}
                      className="h-11 rounded-full border border-[var(--color-border)] bg-white px-5 text-[14px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
                    >
                      ייבוא נוסף
                    </button>
                    <button
                      type="button"
                      onClick={onClose}
                      className="h-11 rounded-full bg-[var(--color-fg)] px-6 text-[14px] font-medium text-white transition-opacity hover:opacity-90"
                    >
                      סיום
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
