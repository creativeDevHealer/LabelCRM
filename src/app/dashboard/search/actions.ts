"use server";

import { globalSearch, type SearchResults } from "@/lib/db/search";

/** Server-action wrapper around `globalSearch` for the header command palette. */
export async function globalSearchAction(query: string): Promise<SearchResults> {
  try {
    return await globalSearch(query);
  } catch {
    return {
      contacts: [],
      tasks: [],
      pipeline: [],
      documents: [],
      total: 0,
    };
  }
}
