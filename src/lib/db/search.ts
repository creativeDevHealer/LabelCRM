import { listContacts } from "@/lib/db/contacts";
import { listTasks } from "@/lib/db/tasks";
import { listPipelineItems } from "@/lib/db/pipelines";
import { listDocuments } from "@/lib/db/documents";
import { contactTypeLabel } from "@/lib/db/contact-types";
import { crmReadAllowed } from "@/lib/billing/dal-gate";

export type SearchResultType = "contact" | "task" | "pipeline" | "document";

export type SearchResult = {
  id: string;
  type: SearchResultType;
  title: string;
  subtitle: string;
  href: string;
};

export type SearchResults = {
  contacts: SearchResult[];
  tasks: SearchResult[];
  pipeline: SearchResult[];
  documents: SearchResult[];
  total: number;
};

const PER_GROUP = 6;

const EMPTY: SearchResults = {
  contacts: [],
  tasks: [],
  pipeline: [],
  documents: [],
  total: 0,
};

function match(haystack: (string | null | undefined)[], q: string): boolean {
  return haystack.some((h) => (h ?? "").toLowerCase().includes(q));
}

/**
 * Cross-entity global search over the signed-in user's data. Runs each list
 * query (all RLS-scoped) in parallel, then filters + caps in memory. Volumes
 * per workspace are small enough that this is faster and simpler than four
 * separate `ilike` round-trips, and it reuses the canonical row mappers.
 */
export async function globalSearch(query: string): Promise<SearchResults> {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return EMPTY;
  if (!(await crmReadAllowed())) return EMPTY;

  const [contacts, tasks, items, documents] = await Promise.all([
    listContacts().catch(() => []),
    listTasks().catch(() => []),
    listPipelineItems().catch(() => []),
    listDocuments().catch(() => []),
  ]);

  const contactResults: SearchResult[] = contacts
    .filter((c) => match([c.fullName, c.company, c.email, c.phone], q))
    .slice(0, PER_GROUP)
    .map((c) => ({
      id: c.id,
      type: "contact",
      title: c.fullName || c.company || c.email || "איש קשר",
      subtitle:
        [contactTypeLabel(c.type), c.company, c.phone]
          .filter(Boolean)
          .join(" · ") || "איש קשר",
      href: `/dashboard/contacts?openContact=${c.id}`,
    }));

  const taskResults: SearchResult[] = tasks
    .filter((t) => match([t.title, t.description, t.assignee], q))
    .slice(0, PER_GROUP)
    .map((t) => ({
      id: t.id,
      type: "task",
      title: t.title || "משימה",
      subtitle:
        [t.status, t.assignee && `אחראי: ${t.assignee}`]
          .filter(Boolean)
          .join(" · ") || "משימה",
      href: `/dashboard/tasks?openTask=${t.id}`,
    }));

  const pipelineResults: SearchResult[] = items
    .filter((i) =>
      match([i.title, i.contactName, i.contactEmail, i.contactPhone], q),
    )
    .slice(0, PER_GROUP)
    .map((i) => ({
      id: i.id,
      type: "pipeline",
      title: i.title || i.contactName || "כרטיס",
      subtitle:
        [i.contactName, i.source].filter(Boolean).join(" · ") || "פייפליין",
      href: `/dashboard/pipeline?openItem=${i.id}`,
    }));

  const documentResults: SearchResult[] = documents
    .filter((d) =>
      match([d.title, d.docNumber, d.recipientName, d.recipientEmail], q),
    )
    .slice(0, PER_GROUP)
    .map((d) => ({
      id: d.id,
      type: "document",
      title: d.title || d.docNumber || "מסמך",
      subtitle:
        [d.docNumber, d.recipientName].filter(Boolean).join(" · ") || "מסמך",
      href: `/dashboard/documents?openDoc=${d.id}`,
    }));

  return {
    contacts: contactResults,
    tasks: taskResults,
    pipeline: pipelineResults,
    documents: documentResults,
    total:
      contactResults.length +
      taskResults.length +
      pipelineResults.length +
      documentResults.length,
  };
}
