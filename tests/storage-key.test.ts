import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  asciiSlug,
  buildStorageFileName,
  buildStorageObjectKey,
  safeExtension,
  UPLOAD_FAILED_MESSAGE,
} from "@/lib/storage-key";

/**
 * QA BUG-001 — a contact file named "הצעת מחיר.pdf" failed to upload while
 * the same file named in English worked. The storage key was built from the
 * raw filename (Hebrew letters were even kept on purpose), and Supabase
 * Storage rejects non-ASCII object keys. The key is now an internal,
 * ASCII-only id; the original name lives on the row.
 */

// Supabase Storage's object-key allow-list (storage-api `isValidKey`).
const SUPABASE_KEY_ALLOWED = /^(\w|\/|!|-|\.|\*|'|\(|\)| |&|\$|@|=|;|:|\+|,|\?)*$/;

describe("storage key builder", () => {
  it("builds an ASCII-only key for a Hebrew filename, keeping the extension", () => {
    const key = buildStorageObjectKey(["user-1", "contact-1"], "הצעת מחיר.pdf", {
      now: 1700000000000,
      random: "abcd1234",
    });
    expect(key).toBe("user-1/contact-1/1700000000000_abcd1234.pdf");
    expect(SUPABASE_KEY_ALLOWED.test(key)).toBe(true);
  });

  it("keeps a readable slug for English names", () => {
    expect(
      buildStorageFileName("Price Quote (final).PDF", { now: 1, random: "r" }),
    ).toBe("1_r_Price_Quote_final.pdf");
  });

  it("drops the Hebrew part of mixed names and never keeps path separators", () => {
    const name = buildStorageFileName("../../חוזה v2 — final’s.docx", {
      now: 5,
      random: "x",
    });
    expect(name).toBe("5_x_v2_final_s.docx");
    expect(name).not.toContain("/");
  });

  it("is unique for the same filename uploaded twice", () => {
    const a = buildStorageObjectKey(["u"], "הצעת מחיר.pdf");
    const b = buildStorageObjectKey(["u"], "הצעת מחיר.pdf");
    expect(a).not.toBe(b);
  });

  it("always matches the Supabase allow-list, whatever the name", () => {
    for (const n of [
      "שלום עולם.xlsx",
      "emoji 😀 file.png",
      "niqqud שָׁלוֹם.txt",
      "קובץ",
      ".hidden",
      "trailing.",
      "a.verylongextensionname",
    ]) {
      expect(SUPABASE_KEY_ALLOWED.test(buildStorageObjectKey(["u", "c"], n))).toBe(
        true,
      );
    }
  });

  it("safeExtension / asciiSlug edge cases", () => {
    expect(safeExtension("הצעת מחיר.pdf")).toBe("pdf");
    expect(safeExtension("noext")).toBe("");
    expect(safeExtension(".hidden")).toBe("");
    expect(safeExtension("file.קובץ")).toBe("");
    expect(safeExtension("a.verylongextensionname")).toBe("");
    expect(asciiSlug("הצעת מחיר.pdf")).toBe("");
    expect(asciiSlug("café.png")).toBe("cafe");
  });
});

/* ------------------------------------------------------------------ */
/* uploadContactDocument — the DAL that the contact Files section uses */
/* ------------------------------------------------------------------ */

const calls: {
  uploadPath: string | null;
  inserted: Record<string, unknown> | null;
  removed: string[][];
} = { uploadPath: null, inserted: null, removed: [] };
const behaviour = { uploadError: null as string | null, insertError: null as string | null };

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "user-1" } } }) },
    storage: {
      from: () => ({
        upload: async (path: string) => {
          calls.uploadPath = path;
          return {
            error: behaviour.uploadError ? { message: behaviour.uploadError } : null,
          };
        },
        remove: async (paths: string[]) => {
          calls.removed.push(paths);
          return { error: null };
        },
      }),
    },
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        calls.inserted = row;
        return {
          select: () => ({
            single: async () =>
              behaviour.insertError
                ? { data: null, error: { message: behaviour.insertError } }
                : {
                    data: {
                      id: "doc-1",
                      created_at: "2026-10-22T00:00:00.000Z",
                      ...row,
                    },
                    error: null,
                  },
          }),
        };
      },
    }),
  }),
}));

vi.mock("@/lib/billing/dal-gate", () => ({ crmReadAllowed: async () => true }));

describe("uploadContactDocument", () => {
  beforeEach(() => {
    calls.uploadPath = null;
    calls.inserted = null;
    calls.removed = [];
    behaviour.uploadError = null;
    behaviour.insertError = null;
  });

  const hebrewFile = () =>
    new File([new Uint8Array([37, 80, 68, 70])], "הצעת מחיר.pdf", {
      type: "application/pdf",
    });

  it("uploads a Hebrew-named file under an ASCII key and keeps the original name", async () => {
    const { uploadContactDocument } = await import("@/lib/db/contact-children");
    const res = await uploadContactDocument("contact-1", hebrewFile());
    expect(res.error).toBeUndefined();
    expect(calls.uploadPath).toMatch(/^user-1\/contact-1\/\d+_[a-z0-9]+\.pdf$/);
    expect(SUPABASE_KEY_ALLOWED.test(calls.uploadPath!)).toBe(true);
    expect(calls.inserted?.file_name).toBe("הצעת מחיר.pdf");
    expect(calls.inserted?.file_path).toBe(calls.uploadPath);
    expect(res.data?.fileName).toBe("הצעת מחיר.pdf");
  });

  it("returns a Hebrew error (not the raw storage message) when the upload fails", async () => {
    behaviour.uploadError = "Invalid key: user-1/…";
    const { uploadContactDocument } = await import("@/lib/db/contact-children");
    const res = await uploadContactDocument("contact-1", hebrewFile());
    expect(res.error).toBe(UPLOAD_FAILED_MESSAGE);
    expect(calls.inserted).toBeNull();
  });

  it("removes the uploaded object when the row insert fails", async () => {
    behaviour.insertError = "boom";
    const { uploadContactDocument } = await import("@/lib/db/contact-children");
    const res = await uploadContactDocument("contact-1", hebrewFile());
    expect(res.error).toBeTruthy();
    expect(res.data).toBeUndefined();
    expect(calls.removed).toEqual([[calls.uploadPath]]);
  });
});
