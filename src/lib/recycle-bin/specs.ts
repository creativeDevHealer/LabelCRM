/**
 * Recycle Bin — per-entity description of everything a delete destroys.
 *
 * Derived from the foreign keys in supabase/migrations (checked 2026-10-22):
 *
 *   contacts ──cascade──▶ contact_tasks, contact_processes,
 *                          contact_linked_processes, contact_quotes,
 *                          contact_documents, contact_meetings,
 *                          contact_activities                (20260519130000)
 *                          contact_group_members             (20260717120000)
 *            ──set null─▶ tasks.linked_contact_id            (20260522130000)
 *                          documents.recipient_contact_id    (20260601120000)
 *                          pipeline_items.contact_id         (20260602120000)
 *                          facebook_leads.contact_id         (20260611120000)
 *   pipeline_items ─cascade─▶ pipeline_item_activities       (20260602120000)
 *                             pipeline_item_attachments      (20260603120000)
 *                  ─set null▶ facebook_leads.pipeline_item_id
 *   tasks     ──cascade──▶ task_activities                   (20260520120000)
 *   documents ──cascade──▶ document_activities               (20260601120000)
 *   calendar_events — nothing references them.
 *   pipelines ──cascade──▶ pipeline_items (and, through them, everything
 *                          above)                            (20260602120000)
 *   calendars ──cascade──▶ calendar_events                   (20260604120000)
 *
 * (pipeline_items.assignee_id points at team_members since 20260812120000,
 * not at contacts, so it is not a contact reference.)
 *
 * A new FK onto one of these tables must be added here, or the bin will not
 * capture (and restore) what that FK cascades / nulls.
 */

import type { RecycleBinEntityType } from "@/lib/recycle-bin/types";

export type Row = Record<string, unknown>;

/** A storage object the entity owns. `prefix` = a folder that belongs to the
 *  entity alone (every object under it goes at purge). `url` is the value a
 *  live row would hold if it still pointed at the object. */
export type StorageObject = {
  bucket: string;
  path?: string;
  prefix?: string;
  url?: string;
};

export type RefSpec = { table: string; column: string };

/** A reference held BY a row that may have been deleted while the row sat in
 *  the bin. "null" clears it (and reports); "fail" refuses to restore — and
 *  when the referenced row is itself in the bin as `binType`, says so with
 *  `binMessage` ("restore the pipeline first"). */
export type FkSpec = {
  column: string;
  table: string;
  mode: "null" | "fail";
  message: string;
  binType?: RecycleBinEntityType;
  binMessage?: string;
};

export type ChildSpec = {
  table: string;
  /** Column pointing at the parent (ON DELETE CASCADE). */
  fk: string;
  /** Conflict target for the idempotent re-insert. */
  key: string;
  /** Other parents the child row needs; rows whose parent has since been
   *  deleted are skipped on restore (reported). */
  requires?: { column: string; table: string; message: string }[];
  /** Nullable references held by the child rows (cleared when gone). */
  fks?: FkSpec[];
  /** Rows that cascade from THIS child (a pipeline's projects' timelines). */
  children?: ChildSpec[];
  /** ON DELETE SET NULL references onto this child's rows. */
  refs?: RefSpec[];
};

export type EntitySpec = {
  table: string;
  title: (row: Row) => string;
  /** Short "what's inside" line for containers ("12 פרויקטים"). */
  details?: (row: Row, children: Record<string, Row[]>) => string;
  children: ChildSpec[];
  refs: RefSpec[];
  fks: FkSpec[];
  storage: (row: Row, children: Record<string, Row[]>) => StorageObject[];
};

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Storage path of a pipeline attachment from its public URL
 *  (`…/object/public/pipeline-attachments/<path>`); null for external links. */
export function pipelineAttachmentPath(url: unknown): string | null {
  if (typeof url !== "string") return null;
  const marker = "/pipeline-attachments/";
  const i = url.indexOf(marker);
  if (i < 0) return null;
  const raw = url.slice(i + marker.length).split("?")[0];
  try {
    return decodeURIComponent(raw) || null;
  } catch {
    return raw || null;
  }
}

const CONTACT_CHILD_TABLES = [
  "contact_tasks",
  "contact_processes",
  "contact_linked_processes",
  "contact_quotes",
  "contact_documents",
  "contact_meetings",
  "contact_activities",
];

function countLabel(n: number, one: string, many: string): string {
  if (n === 0) return "ריק";
  return n === 1 ? one : `${n} ${many}`;
}

const PIPELINE_ITEM_CHILDREN: ChildSpec[] = [
  { table: "pipeline_item_activities", fk: "item_id", key: "id" },
  { table: "pipeline_item_attachments", fk: "item_id", key: "id" },
];

const PIPELINE_ITEM_REFS: RefSpec[] = [
  { table: "facebook_leads", column: "pipeline_item_id" },
];

const PIPELINE_ITEM_FKS: FkSpec[] = [
  {
    column: "contact_id",
    table: "contacts",
    mode: "null",
    message: "איש הקשר שהיה מקושר לפרויקט כבר לא קיים",
  },
  {
    column: "assignee_id",
    table: "team_members",
    mode: "null",
    message: "המטפל בפרויקט כבר אינו חבר בצוות",
  },
];

function attachmentObjects(children: Record<string, Row[]>): StorageObject[] {
  return (children.pipeline_item_attachments ?? []).flatMap((a) => {
    const path = pipelineAttachmentPath(a.url);
    return path
      ? [{ bucket: "pipeline-attachments", path, url: String(a.url) }]
      : [];
  });
}

export const ENTITY_SPECS: Record<RecycleBinEntityType, EntitySpec> = {
  contact: {
    table: "contacts",
    title: (r) =>
      str(r.full_name) ||
      str(r.company) ||
      str(r.phone) ||
      str(r.email) ||
      "איש קשר ללא שם",
    children: [
      ...CONTACT_CHILD_TABLES.map((table) => ({
        table,
        fk: "contact_id",
        key: "id",
      })),
      {
        table: "contact_group_members",
        fk: "contact_id",
        key: "group_id,contact_id",
        requires: [
          {
            column: "group_id",
            table: "contact_groups",
            message: "חלק מהקבוצות שאיש הקשר היה משויך אליהן נמחקו",
          },
        ],
      },
    ],
    refs: [
      { table: "tasks", column: "linked_contact_id" },
      { table: "documents", column: "recipient_contact_id" },
      { table: "pipeline_items", column: "contact_id" },
      { table: "facebook_leads", column: "contact_id" },
    ],
    fks: [],
    storage: (_row, children) =>
      (children.contact_documents ?? [])
        .map((d) => str(d.file_path))
        .filter(Boolean)
        .map((path) => ({ bucket: "contact-documents", path })),
  },

  pipeline_item: {
    table: "pipeline_items",
    title: (r) => str(r.title) || str(r.contact_name) || "פרויקט ללא שם",
    children: PIPELINE_ITEM_CHILDREN,
    refs: PIPELINE_ITEM_REFS,
    fks: [
      {
        column: "pipeline_id",
        table: "pipelines",
        mode: "fail",
        message: "הפייפליין שאליו השתייך הפרויקט נמחק לצמיתות, ולכן לא ניתן לשחזר אותו",
        binType: "pipeline",
        binMessage:
          "הפייפליין שאליו שייך הפרויקט נמצא בסל המחזור — יש לשחזר קודם את הפייפליין, ואז את הפרויקט",
      },
      ...PIPELINE_ITEM_FKS,
    ],
    storage: (_row, children) => attachmentObjects(children),
  },

  task: {
    table: "tasks",
    title: (r) => str(r.title) || "משימה ללא כותרת",
    children: [{ table: "task_activities", fk: "task_id", key: "id" }],
    refs: [],
    fks: [
      {
        column: "linked_contact_id",
        table: "contacts",
        mode: "null",
        message: "איש הקשר שהיה מקושר למשימה כבר לא קיים",
      },
    ],
    storage: () => [],
  },

  document: {
    table: "documents",
    title: (r) => {
      const title = str(r.title);
      const num = str(r.doc_number);
      if (title && num) return `${title} (${num})`;
      return title || num || "מסמך ללא כותרת";
    },
    children: [{ table: "document_activities", fk: "document_id", key: "id" }],
    refs: [],
    fks: [
      {
        column: "recipient_contact_id",
        table: "contacts",
        mode: "null",
        message: "איש הקשר שהיה מקושר למסמך כבר לא קיים",
      },
    ],
    storage: (row) => {
      const out: StorageObject[] = [];
      const pdf = str(row.pdf_path);
      const id = str(row.id);
      if (pdf) out.push({ bucket: "documents", path: pdf });
      // Every document's PDF lives in its own `<uploader>/<document id>/`
      // folder (older uploads of the same document can linger there). The
      // folder is claimed only when it is THIS document's — a duplicated
      // document can point its pdf_path into the original's folder.
      const folder = pdf
        ? pdf.split("/").slice(0, -1).join("/")
        : str(row.user_id) && id
          ? `${str(row.user_id)}/${id}`
          : "";
      if (folder && id && folder.split("/").pop() === id) {
        out.push({ bucket: "documents", prefix: folder });
      }
      return out;
    },
  },

  calendar_event: {
    table: "calendar_events",
    title: (r) => str(r.title) || "אירוע ללא כותרת",
    children: [],
    refs: [],
    // calendar_id is handled by the engine (falls back to another calendar
    // of the team, or asks to restore the binned calendar first).
    fks: [],
    storage: () => [],
  },

  pipeline: {
    table: "pipelines",
    title: (r) => str(r.name) || "פייפליין ללא שם",
    details: (_r, children) =>
      countLabel((children.pipeline_items ?? []).length, "פרויקט אחד", "פרויקטים"),
    // stages / statuses config lives on the pipeline row itself (jsonb).
    children: [
      {
        table: "pipeline_items",
        fk: "pipeline_id",
        key: "id",
        fks: PIPELINE_ITEM_FKS,
        children: PIPELINE_ITEM_CHILDREN,
        refs: PIPELINE_ITEM_REFS,
      },
    ],
    refs: [],
    fks: [],
    storage: (_row, children) => attachmentObjects(children),
  },

  calendar: {
    table: "calendars",
    title: (r) => str(r.name) || "יומן ללא שם",
    details: (_r, children) =>
      countLabel((children.calendar_events ?? []).length, "אירוע אחד", "אירועים"),
    children: [{ table: "calendar_events", fk: "calendar_id", key: "id" }],
    refs: [],
    fks: [],
    storage: () => [],
  },
};

/** Restore order when several items come back at once: parents first, so a
 *  task restored together with its contact keeps its link. */
export const RESTORE_ORDER: RecycleBinEntityType[] = [
  "pipeline",
  "calendar",
  "contact",
  "pipeline_item",
  "document",
  "task",
  "calendar_event",
];
