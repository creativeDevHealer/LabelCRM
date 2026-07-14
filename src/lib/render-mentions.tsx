"use client";

/**
 * Activity-body mention renderer.
 *
 * Activities are saved as plain text bodies that may contain `@Label`
 * fragments inserted via the ActivityComposer. This helper scans the
 * body, matches each `@Label` against the supplied `MentionOption[]`,
 * and renders the matches as styled pills that navigate to the
 * referenced entity's drawer. Unresolved fragments stay as plain text
 * — we never delete a fragment we don't recognise.
 *
 * Navigation strategy:
 *   - Contact mentions      → `/dashboard/contacts?openContact=<id>`
 *   - Opportunity mentions  → `/dashboard/pipeline?openItem=<id>`
 *   - Task mentions         → `/dashboard/tasks?openTask=<id>`
 *   - Team-member / synthetic mentions (ids that look like `team-N` or
 *     `opportunity-N`, i.e. weren't pulled from a real DB row) render
 *     as a non-clickable pill since there's no entity drawer to open.
 *
 * Matching uses the longest-first strategy so a label like "Aiden Lee"
 * isn't pre-empted by "Aiden". Word-boundary lookahead prevents a
 * `@Aiden` match inside an `@AidenLeeman` fragment.
 */

import * as React from "react";
import Link from "next/link";
import type { MentionOption } from "@/components/dashboard/ActivityComposer";

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Decide whether a mention id can be resolved to a real entity URL.
 *  Synthetic ids (the hardcoded team-member list, or pipeline names
 *  surfaced via `pipeline-N`) point at no record and stay text-only.
 *  Team members of either flavour are deliberately non-navigable —
 *  there's no "users" drawer in the system, and routing them to the
 *  contacts page is wrong (a team member is a user, not a customer). */
function mentionHref(option: MentionOption): string | null {
  if (!option.id) return null;
  if (
    option.id.startsWith("team-") ||
    option.id.startsWith("opportunity-") ||
    // Legacy synthetic prefix from earlier builds — still treat as
    // non-navigable so any saved activity bodies don't blow up.
    option.id.startsWith("pipeline-")
  ) {
    return null;
  }
  // kind "חבר צוות" includes the hardcoded team list (handled above) AND
  // any real contact whose type happens to be `צוות`. Treat both the
  // same — don't open a contacts drawer for what the user thinks of as a
  // teammate.
  if (option.kind === "חבר צוות") return null;
  // פרויקט = project (PipelineItem, current client terminology). The
  // legacy kinds "הזדמנות" (opportunity) and "תהליך" (process) route
  // here too so options built by older code paths stay usable.
  if (
    option.kind === "פרויקט" ||
    option.kind === "הזדמנות" ||
    option.kind === "תהליך"
  ) {
    return `/dashboard/pipeline?openItem=${encodeURIComponent(option.id)}`;
  }
  if (option.kind === "משימה") {
    return `/dashboard/tasks?openTask=${encodeURIComponent(option.id)}`;
  }
  // Everything else under the catalog of "contact kinds" routes to the
  // contacts view: "ליד", "לקוח", "ספק", "שיתוף פעולה", etc.
  return `/dashboard/contacts?openContact=${encodeURIComponent(option.id)}`;
}

/** Callbacks the caller can pass to override navigation. Each takes the
 *  matched entity id; returning truthy means "I handled this, don't
 *  navigate". When the handler is omitted or returns falsy, the pill
 *  falls back to a real `<Link>` so the existing route-based open flow
 *  continues to work. */
export type MentionClickHandlers = {
  onContactClick?: (id: string) => boolean | void;
  /** Opportunity (PipelineItem) click — formerly named `onPipelineClick`
   *  back when mentions referenced process definitions. The old name is
   *  kept as an alias below for ABI compatibility with existing callers
   *  that haven't been renamed yet. */
  onOpportunityClick?: (id: string) => boolean | void;
  onPipelineClick?: (id: string) => boolean | void;
  onTaskClick?: (id: string) => boolean | void;
};

function MentionPill({
  option,
  handlers,
}: {
  option: MentionOption;
  handlers?: MentionClickHandlers;
}) {
  const href = mentionHref(option);
  const baseCls =
    "inline-flex items-center rounded-md px-1.5 py-[1px] text-[12px] font-semibold transition-colors";
  const activeCls =
    "bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)] hover:bg-[var(--color-primary)] hover:text-white";
  if (!href) {
    return (
      <span
        className={`${baseCls} bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)]`}
        title={`${option.label} · ${option.kind}`}
      >
        @{option.label}
      </span>
    );
  }

  // Pick the right click handler for the entity kind. When one is
  // provided we render a real button instead of a Link so we have
  // unambiguous control over the click — Next's <Link> sometimes still
  // navigates even after preventDefault() in onClick, but a button never
  // navigates on its own.
  const handler =
    option.kind === "פרויקט" ||
    option.kind === "הזדמנות" ||
    option.kind === "תהליך"
      ? handlers?.onOpportunityClick ?? handlers?.onPipelineClick
      : option.kind === "משימה"
        ? handlers?.onTaskClick
        : handlers?.onContactClick;

  if (handler) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const handled = handler(option.id);
          if (handled === false && typeof window !== "undefined") {
            // Caller explicitly declined → fall back to the route-based
            // open so the user still lands somewhere useful.
            window.location.assign(href);
          }
        }}
        title={`${option.label} · ${option.kind}`}
        className={`${baseCls} ${activeCls} cursor-pointer`}
      >
        @{option.label}
      </button>
    );
  }

  // No handler — plain link that does the existing route-based open.
  return (
    <Link
      href={href}
      title={`${option.label} · ${option.kind}`}
      className={`${baseCls} ${activeCls}`}
    >
      @{option.label}
    </Link>
  );
}

/**
 * Render a saved activity body with clickable @-mention pills.
 *
 * `options` should be the same MentionOption list available to the
 * composer — that way mentions inserted at write-time stay resolvable
 * at read-time (assuming the underlying entity still exists).
 */
export function renderActivityBody(
  body: string,
  options: MentionOption[],
  handlers?: MentionClickHandlers,
): React.ReactNode {
  if (!body) return null;
  if (options.length === 0) return body;
  // Longest-first ordering — important because labels often share a
  // prefix ("Aiden" vs "Aiden Lee"). Using the longer match first
  // prevents the shorter one from swallowing only part of the run.
  const sorted = [...options].sort(
    (a, b) => b.label.length - a.label.length,
  );
  const labelsAlt = sorted.map((o) => escapeRegex(o.label)).join("|");
  if (!labelsAlt) return body;
  // The lookahead `(?=...)` keeps `@Aiden` from matching inside
  // `@AidenLeeman` — only allow the match to end at a non-word boundary
  // (end of string, whitespace, punctuation). `\p{L}` and `\p{N}` cover
  // Hebrew / Latin / digits without listing every Unicode block.
  const regex = new RegExp(
    `@(${labelsAlt})(?=$|[^\\p{L}\\p{N}])`,
    "gu",
  );

  const nodes: React.ReactNode[] = [];
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(body)) !== null) {
    if (m.index > lastIdx) {
      nodes.push(body.slice(lastIdx, m.index));
    }
    const label = m[1];
    const option = sorted.find((o) => o.label === label);
    if (option) {
      nodes.push(
        <MentionPill
          key={`${m.index}-${label}`}
          option={option}
          handlers={handlers}
        />,
      );
    } else {
      nodes.push(m[0]);
    }
    lastIdx = m.index + m[0].length;
  }
  if (lastIdx < body.length) {
    nodes.push(body.slice(lastIdx));
  }
  return nodes;
}
