"use server";

import { globalSearch, type SearchResults } from "@/lib/db/search";
import { billingReadGateError } from "@/lib/billing/access";

const EMPTY: SearchResults = {
  contacts: [],
  tasks: [],
  pipeline: [],
  events: [],
  documents: [],
  total: 0,
};

/** Server-action wrapper around `globalSearch` for the header command palette. */
export async function globalSearchAction(query: string): Promise<SearchResults> {
  const gate = await billingReadGateError();
  if (gate) return EMPTY;
  try {
    return await globalSearch(query);
  } catch {
    return EMPTY;
  }
}
