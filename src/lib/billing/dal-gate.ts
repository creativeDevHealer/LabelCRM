/**
 * Central CRM read gate for the data-access layer.
 *
 * Server pages and actions also gate, but calling this from every list/get
 * helper ensures new code paths cannot accidentally leak data when billing
 * enforcement is on.
 *
 * Server-only.
 */

import { billingReadAllowed } from "@/lib/billing/access";

export { billingReadAllowed };

/** True when CRM list/get helpers may query the database. */
export async function crmReadAllowed(): Promise<boolean> {
  return billingReadAllowed();
}
