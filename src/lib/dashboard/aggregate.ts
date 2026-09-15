/**
 * Pure dashboard aggregation helpers — no server imports, so they are
 * unit-testable and safe to import from either side.
 *
 * Spec 8 §5.2 — the lead-source donut counts CONTACTS (the only table every
 * acquisition path writes: Facebook, landing-page webhook, import, manual,
 * API, WhatsApp) and groups them by channel.
 *
 * Spec 8 §10 / §5 — a pipeline stage's `type` is an outcome only: success /
 * failure / irrelevant are closed, everything else is "open".
 */

/* ===========================================================================
 * Stage openness
 * ========================================================================= */

const CLOSED_STAGE_TYPES = new Set(["success", "failure", "irrelevant"]);

/**
 * Whether a stage of this `type` holds OPEN deals. Only the three outcome
 * types close a deal; start / in-progress / on-hold, legacy values and an
 * absent type (pre-`type` stages) are all open.
 */
export function isOpenStageType(type: string | null | undefined): boolean {
  return !CLOSED_STAGE_TYPES.has((type ?? "").trim());
}

/**
 * Spec 8 §21 — PostgREST `or=` filter that narrows the dashboard's
 * pipeline-items read to what any widget can actually use:
 *   - every item currently in an OPEN stage (KPIs, active list, insights),
 *   - every item whose stage changed since `sinceIso` (closings in the
 *     range, the previous period and the revenue chart's months),
 *   - every item whose stage key no pipeline knows (treated as open by the
 *     builders, so it must not silently drop out).
 *
 * The result is a superset — the builders still classify each row — so a
 * key that collides across pipelines only costs a few extra rows.
 *
 * Returns null when a stage key can't be quoted safely; the caller then
 * falls back to the unfiltered read rather than risk a malformed filter.
 */
export function dashboardItemsOrFilter(
  stagesByPipeline: { key: string; type?: string | null }[][],
  sinceIso: string,
): string | null {
  const open = new Set<string>();
  const all = new Set<string>();
  for (const stages of stagesByPipeline) {
    for (const s of stages) {
      if (typeof s.key !== "string" || !s.key) continue;
      all.add(s.key);
      if (isOpenStageType(s.type)) open.add(s.key);
    }
  }
  const unsafe = (k: string) => /["\\]/.test(k);
  if ([...all].some(unsafe) || unsafe(sinceIso)) return null;

  const quote = (keys: Set<string>) =>
    [...keys].map((k) => `"${k}"`).join(",");
  const parts = [`last_stage_change_at.gte."${sinceIso}"`];
  if (open.size > 0) parts.push(`stage_key.in.(${quote(open)})`);
  if (all.size > 0) parts.push(`stage_key.not.in.(${quote(all)})`);
  return parts.join(",");
}

/* ===========================================================================
 * Lead sources
 * ========================================================================= */

/** The subset of `contacts.utm` the grouping reads. */
export type LeadSourceUtm = {
  platform?: string | null;
  source?: string | null;
  medium?: string | null;
};

export type LeadSourceRow = LeadSourceUtm & { type?: string | null };

export type LeadSourceGroup = { source: string; count: number };

/** Overflow bucket once there are more than `LEAD_SOURCE_TOP_N` channels. */
export const LEAD_SOURCE_OTHER = "אחר";
/** Contacts that carry no attribution at all (created before UTM stamping). */
export const LEAD_SOURCE_UNKNOWN = "ללא מקור";
export const LEAD_SOURCE_TOP_N = 5;

/**
 * Contact types that are relationships rather than acquisitions — a supplier
 * or a colleague added by hand is not a lead and would skew the chart.
 */
const NON_LEAD_CONTACT_TYPES = new Set(["ספק", "קולגה", "צוות"]);

export function countsAsLead(type: string | null | undefined): boolean {
  return !NON_LEAD_CONTACT_TYPES.has((type ?? "").trim());
}

// Facebook arrives under many spellings: platform "Facebook" from the lead
// processor, campaign names in `source`, hand-typed "fb" / "פייסבוק" / "Meta".
const FACEBOOK_RE = /facebook|פייסבוק|\bfb\b|\bmeta\b/i;

/** Well-known channels typed by hand in many spellings → one display name. */
const KNOWN_CHANNELS: { re: RegExp; label: string }[] = [
  { re: /google|גוגל/i, label: "Google" },
  { re: /instagram|אינסטגרם/i, label: "Instagram" },
  { re: /tik\s*tok|טיקטוק/i, label: "TikTok" },
  { re: /linked\s*in|לינקדאין/i, label: "LinkedIn" },
  { re: /you\s*tube|יוטיוב/i, label: "YouTube" },
  // Optional א also catches the common hand-typed misspelling in lead data;
  // the label shown is always the approved spelling (Spec 8 §19).
  { re: /whats\s*app|וו?א?טסאפ/i, label: "וואטסאפ" },
];

function clean(v: string | null | undefined): string {
  return typeof v === "string" ? v.trim() : "";
}

function canonicalChannel(raw: string): string {
  for (const c of KNOWN_CHANNELS) if (c.re.test(raw)) return c.label;
  return raw;
}

/**
 * One contact's acquisition channel, as shown on the donut.
 *
 * Priority mirrors how the create paths stamp `utm` (see
 * `resolveContactUtm`): the origin fills `platform`/`medium`, and a real
 * `source` the caller supplied (a campaign, a spreadsheet column, a value
 * typed in the contact form) sits on top.
 */
export function leadSourceLabel(utm: LeadSourceUtm): string {
  const platform = clean(utm.platform);
  const source = clean(utm.source);
  const p = platform.toLowerCase();
  const medium = clean(utm.medium).toLowerCase();

  // Every Facebook variant — each campaign used to be its own slice.
  if (FACEBOOK_RE.test(platform) || FACEBOOK_RE.test(source)) return "Facebook";
  // Landing-page webhooks store the webhook's name in `source`; the chart
  // answers "which channel", so they fold into one slice.
  if (p === "landing page" || medium === "webhook") return "דף נחיתה";
  if (p === "whatsapp" || medium === "whatsapp") return "WhatsApp";

  // "Excel" is the import origin's filler, not a source anyone chose.
  const isOriginFiller = p === "import" && source.toLowerCase() === "excel";
  if (source && !isOriginFiller) return canonicalChannel(source);

  switch (p) {
    case "manual":
      return "ידני";
    case "import":
      return "ייבוא";
    case "api":
      return "API";
    case "label ai":
      return "Label AI";
  }
  if (platform) return canonicalChannel(platform);
  return LEAD_SOURCE_UNKNOWN;
}

/**
 * Count rows per channel and keep the top `topN`, folding the rest (and any
 * channel literally named "אחר") into a trailing "אחר" slice.
 *
 * Channels are merged case-insensitively ("google" / "Google"); the first
 * spelling seen is the one displayed. Ties sort alphabetically so the chart
 * doesn't reshuffle between identical refreshes.
 */
export function groupLeadSources(
  rows: LeadSourceRow[],
  topN: number = LEAD_SOURCE_TOP_N,
): LeadSourceGroup[] {
  const groups = new Map<string, LeadSourceGroup>();
  for (const row of rows) {
    if (!countsAsLead(row.type)) continue;
    const label = leadSourceLabel(row);
    const key = label.toLowerCase();
    const g = groups.get(key);
    if (g) g.count += 1;
    else groups.set(key, { source: label, count: 1 });
  }

  let overflow = 0;
  const ranked: LeadSourceGroup[] = [];
  for (const g of groups.values()) {
    if (g.source === LEAD_SOURCE_OTHER) overflow += g.count;
    else ranked.push(g);
  }
  ranked.sort(
    (a, b) => b.count - a.count || a.source.localeCompare(b.source, "he"),
  );

  const top = ranked.slice(0, Math.max(0, topN));
  for (const g of ranked.slice(top.length)) overflow += g.count;
  if (overflow > 0) top.push({ source: LEAD_SOURCE_OTHER, count: overflow });
  return top;
}
