/**
 * Close the §4 admin session without signing out of Label itself.
 *
 * POST-only: a GET would let any page on the internet log an admin out of the
 * console with an <img> tag.
 */

import { NextResponse, type NextRequest } from "next/server";
import { checkSuperAdminAccess } from "@/lib/superadmin/access";
import { endAdminSession } from "@/lib/superadmin/two-factor";
import { endImpersonation } from "@/lib/superadmin/impersonation";
import { logAdminAction } from "@/lib/superadmin/audit";

export async function POST(request: NextRequest) {
  const check = await checkSuperAdminAccess();
  if (check.ok) {
    // Leaving the console must also leave any customer workspace the admin was
    // inside — otherwise the impersonation row outlives the session that
    // authorised it, and its RLS branch keeps granting access.
    await endImpersonation(check.ctx.userId);
    await logAdminAction({
      adminUserId: check.ctx.userId,
      adminEmail: check.ctx.email,
      action: "super_admin_logout",
    });
    await endAdminSession({
      userId: check.ctx.userId,
      email: check.ctx.email,
    });
  }
  // 303 rather than the default 307: a 307 preserves the method, so the
  // browser would re-POST to /dashboard.
  return NextResponse.redirect(new URL("/dashboard", request.url), 303);
}
