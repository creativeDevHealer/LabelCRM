/**
 * Client-safe spreadsheet parser shared by the Excel import dialog and the
 * onboarding migration step. Handles CSV / TSV natively (no dependency) and
 * defers to SheetJS (`xlsx`) via a dynamic import for real `.xlsx` / `.xls`
 * workbooks so that heavy parser only loads when the user actually picks a
 * binary spreadsheet.
 */

export type ParsedTable = {
  /** Column headers, in file order. */
  headers: string[];
  /** One object per data row, keyed by the (trimmed) header text. */
  rows: Record<string, string>[];
};

/** Strip a leading UTF-8 BOM if Excel wrote one. */
function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Guess the delimiter from the first non-empty line. Hebrew Excel exports
 * frequently use `;` (locale list separator) or `\t`, so we can't assume `,`.
 * Counts occurrences outside of quoted spans.
 */
function detectDelimiter(text: string): string {
  const firstLine = (text.split(/\r?\n/).find((l) => l.trim().length) ?? "");
  const candidates = [",", ";", "\t"];
  let best = ",";
  let bestCount = -1;
  for (const d of candidates) {
    let count = 0;
    let inQuotes = false;
    for (let i = 0; i < firstLine.length; i++) {
      const ch = firstLine[i];
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === d && !inQuotes) count++;
    }
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return best;
}

/**
 * RFC 4180 delimited parser (handles quoted fields, escaped quotes, and
 * newlines inside quotes). Returns a matrix of raw string cells.
 */
function parseDelimitedRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuotes = false;

  const pushField = () => {
    row.push(field);
    field = "";
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      pushField();
    } else if (ch === "\r") {
      // swallow — the \n (or end) closes the row
    } else if (ch === "\n") {
      pushRow();
    } else {
      field += ch;
    }
  }
  // Flush the trailing field/row unless the file ended on a clean newline.
  if (field.length > 0 || row.length > 0) pushRow();
  return rows;
}

/** Parse CSV/TSV text into a header + rows structure. */
export function parseDelimitedText(raw: string): ParsedTable {
  const text = stripBom(raw);
  const matrix = parseDelimitedRows(text, detectDelimiter(text)).filter(
    (r) => r.some((c) => c.trim().length),
  );
  if (matrix.length === 0) return { headers: [], rows: [] };

  const headers = matrix[0].map((h) => h.trim());
  const rows = matrix.slice(1).map((cells) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = (cells[i] ?? "").trim();
    });
    return obj;
  });
  return { headers, rows };
}

const XLSX_EXTS = new Set([".xlsx", ".xls", ".xlsm", ".xlsb", ".ods"]);
const TEXT_EXTS = new Set([".csv", ".tsv", ".txt"]);

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot).toLowerCase();
}

/**
 * Parse any supported spreadsheet file into headers + row objects. CSV/TSV
 * is read as text; binary workbooks go through SheetJS (dynamically imported).
 */
export async function parseSpreadsheetFile(file: File): Promise<ParsedTable> {
  const ext = extensionOf(file.name);

  if (TEXT_EXTS.has(ext) || (!XLSX_EXTS.has(ext) && file.type.includes("csv"))) {
    return parseDelimitedText(await file.text());
  }

  if (XLSX_EXTS.has(ext) || file.type.includes("sheet") || file.type.includes("excel")) {
    const XLSX = await import("xlsx");
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array" });
    const sheetName = wb.SheetNames[0];
    if (!sheetName) return { headers: [], rows: [] };
    const sheet = wb.Sheets[sheetName];
    // `header: 1` gives us a raw matrix so we control header trimming.
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: "",
      raw: false,
      blankrows: false,
    });
    const cleaned = matrix
      .map((r) => (r as unknown[]).map((c) => String(c ?? "").trim()))
      .filter((r) => r.some((c) => c.length));
    if (cleaned.length === 0) return { headers: [], rows: [] };
    const headers = cleaned[0];
    const rows = cleaned.slice(1).map((cells) => {
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => {
        obj[h] = cells[i] ?? "";
      });
      return obj;
    });
    return { headers, rows };
  }

  // Unknown extension — best-effort as delimited text.
  return parseDelimitedText(await file.text());
}

/** Normalize a header/label for fuzzy matching (lowercase, strip punctuation). */
export function normalizeHeader(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[()[\]{}"'`.,:;/\\|_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export type MappableColumn = {
  key: string;
  label: string;
  /**
   * Extra header spellings that mean this column.
   *
   * Without these, matching only ever succeeded on the Hebrew label or the
   * internal key — so a spreadsheet exported from an English-language tool
   * mapped almost nothing, and every column had to be picked by hand. Aliases
   * are compared exactly (after normalisation), never by substring, so adding
   * one cannot silently capture an unrelated header.
   */
  aliases?: readonly string[];
};

/**
 * Auto-map file headers to target columns. Returns a record of
 * `columnKey -> fileHeader` for every column we could confidently match.
 *
 * Precedence: exact label/key/alias match for ALL columns first, then a
 * looser substring pass. Running exact matches to completion before any fuzzy
 * matching stops a vague near-match on an early column from stealing a header
 * that a later column names exactly.
 */
export function autoMapColumns(
  fileHeaders: string[],
  columns: MappableColumn[],
): Record<string, string> {
  const mapping: Record<string, string> = {};
  const used = new Set<string>();

  const normHeaders = fileHeaders.map((h) => ({
    raw: h,
    norm: normalizeHeader(h),
  }));

  const claim = (col: MappableColumn, hit: { raw: string }) => {
    mapping[col.key] = hit.raw;
    used.add(hit.raw);
  };

  // Pass 1 — exact, including aliases.
  for (const col of columns) {
    if (mapping[col.key]) continue;
    const candidates = new Set(
      [col.label, col.key, ...(col.aliases ?? [])].map(normalizeHeader),
    );
    const hit = normHeaders.find(
      (h) => !used.has(h.raw) && candidates.has(h.norm),
    );
    if (hit) claim(col, hit);
  }

  // Headers that some column names exactly (label, key or alias). Pass 2 never
  // hands one of these to a DIFFERENT column by substring. Concretely: the old
  // export label of the Ad field, "Ad (קריאייטיב/פרסומת)", contains the new
  // Creative label "קריאייטיב" — when the Ad column has already claimed
  // another header, the fuzzy pass would otherwise write ad names into the
  // creative field (Spec 8 §8).
  const exactNames = new Set(
    columns.flatMap((col) =>
      [col.label, col.key, ...(col.aliases ?? [])].map(normalizeHeader),
    ),
  );

  // Pass 2 — substring either direction, on the label only.
  for (const col of columns) {
    if (mapping[col.key]) continue;
    const normLabel = normalizeHeader(col.label);
    const hit = normHeaders.find(
      (h) =>
        !used.has(h.raw) &&
        !exactNames.has(h.norm) &&
        h.norm.length > 1 &&
        (h.norm.includes(normLabel) ||
          // The label containing the header only counts when the header is
          // most of it. Otherwise a short generic header ("ID", "מזהה", "ליד")
          // is swallowed by any label that happens to contain it — "מזהה ליד"
          // would claim a sheet's record-id column.
          (normLabel.includes(h.norm) && h.norm.length * 2 > normLabel.length)),
    );
    if (hit) claim(col, hit);
  }

  return mapping;
}
