import { fetchAllPages } from "@/lib/db/contact-groups-types";

/** One page as PostgREST returns it. `count` is present only on the page that
 *  asked for it (`select(cols, { count: "exact" })`). */
export type CountedPage<T> = {
  data: T[] | null;
  error: { message: string } | null;
  count?: number | null;
};

/**
 * Spec 8 §21 — read every row of a team-wide list, paged past PostgREST's
 * `max_rows` cap (1,000 on hosted Supabase), without paying for it on the
 * teams that never get near the cap.
 *
 * `fetchAllPages` alone is correct but always costs one extra sequential round
 * trip: it can only stop once a page comes back EMPTY, because a short page
 * might just mean `max_rows` is smaller than the page size. On a screen whose
 * lists are almost always one page long, that doubles the list's latency.
 *
 * So the first page also asks for the exact row count (same request — no extra
 * round trip), and once the rows read reach it the remaining "is there more?"
 * probe is answered locally. The common one-page list is ONE request again,
 * and a large list is exactly ceil(rows / page) requests.
 *
 * Every page still advances by the rows actually received (fetchAllPages), so
 * a `max_rows` below the page size stays correct. If the count is missing the
 * helper degrades to the plain empty-page rule.
 *
 * The caller's query needs a deterministic order (a unique tie-breaker such as
 * `.order("id")`) or offset paging can skip or repeat rows.
 */
export async function fetchAllRows<T>(
  fetchPage: (
    from: number,
    to: number,
    withCount: boolean,
  ) => PromiseLike<CountedPage<T>>,
  pageSize = 1000,
): Promise<{ rows: T[]; error: string | null }> {
  let total: number | null = null;
  let first = true;
  return fetchAllPages<T>(async (from, to) => {
    if (total !== null && from >= total) return { data: [], error: null };
    const withCount = first;
    first = false;
    const res = await fetchPage(from, to, withCount);
    if (withCount && typeof res.count === "number") total = res.count;
    return { data: res.data, error: res.error };
  }, pageSize);
}
