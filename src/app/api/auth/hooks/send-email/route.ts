/**
 * Supabase Auth — Send Email Hook → Resend.
 *
 * Configure in Supabase Dashboard → Authentication → Hooks → Send Email:
 *   URL: {NEXT_PUBLIC_SITE_URL}/api/auth/hooks/send-email
 *   Secret: SEND_EMAIL_HOOK_SECRET (same value in Vercel env)
 *
 * When enabled, Supabase calls this instead of its built-in SMTP for
 * signup OTP, password recovery, magic links, invites, etc.
 */

import { NextResponse } from "next/server";
import { Webhook } from "standardwebhooks";
import { renderAuthEmail } from "@/lib/email/auth-templates";
import { sendResendEmail } from "@/lib/email/resend-client";

type HookPayload = {
  user: {
    email: string;
    email_new?: string;
  };
  email_data: {
    token: string;
    token_hash: string;
    token_new?: string;
    token_hash_new?: string;
    redirect_to: string;
    email_action_type: string;
    site_url: string;
  };
};

export async function POST(req: Request) {
  const secretRaw = process.env.SEND_EMAIL_HOOK_SECRET;
  if (!secretRaw) {
    return NextResponse.json(
      { error: { message: "SEND_EMAIL_HOOK_SECRET not configured" } },
      { status: 500 },
    );
  }

  const payload = await req.text();
  const headers = Object.fromEntries(req.headers);

  let body: HookPayload;
  try {
    const hookSecret = secretRaw.replace(/^v1,whsec_/, "");
    const wh = new Webhook(hookSecret);
    body = wh.verify(payload, headers) as HookPayload;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "invalid signature";
    return NextResponse.json({ error: { message: msg } }, { status: 401 });
  }

  const sends: Array<{ to: string; subject: string; text: string; html: string }> =
    [];

  // Secure email change — two separate emails when both hashes present.
  if (
    body.email_data.email_action_type === "email_change" &&
    body.email_data.token_hash_new
  ) {
    sends.push({
      to: body.user.email,
      ...renderAuthEmail(body, { variant: "current" }),
    });
    if (body.user.email_new) {
      sends.push({
        to: body.user.email_new,
        ...renderAuthEmail(
          {
            user: { ...body.user, email: body.user.email_new },
            email_data: body.email_data,
          },
          { variant: "new" },
        ),
      });
    }
  } else {
    sends.push({
      to: body.user.email,
      ...renderAuthEmail(body),
    });
  }

  for (const msg of sends) {
    const res = await sendResendEmail({
      to: msg.to,
      subject: msg.subject,
      text: msg.text,
      html: msg.html,
    });
    if (!res.sent) {
      return NextResponse.json(
        { error: { message: res.reason } },
        { status: 500 },
      );
    }
  }

  return NextResponse.json({});
}
