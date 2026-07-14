/**
 * Dev Corrections §9.1 — Gmail connect handler. Mirrors the
 * google-calendar connect route: 302 to Google consent with a CSRF state
 * cookie + a return-path cookie.
 */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import crypto from "node:crypto";
import { buildGmailAuthUrl } from "@/lib/gmail/client";

export async function GET(req: Request) {
  const reqUrl = new URL(req.url);
  const origin =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || reqUrl.origin;
  const redirectUri = `${origin}/api/integrations/gmail/callback`;

  const state = crypto.randomBytes(24).toString("hex");
  const url = buildGmailAuthUrl({ redirectUri, state });

  const fromParam = reqUrl.searchParams.get("from");
  const returnPath =
    fromParam && fromParam.startsWith("/dashboard")
      ? fromParam
      : "/dashboard/integrations";

  const jar = await cookies();
  jar.set("gmail_oauth_state", state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 10,
    path: "/",
  });
  jar.set("gmail_oauth_from", returnPath, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 10,
    path: "/",
  });

  return NextResponse.redirect(url);
}
