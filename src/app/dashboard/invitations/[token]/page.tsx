import * as React from "react";
import { redirect } from "next/navigation";
import { lookupInvitationAction } from "@/app/dashboard/teams/actions";
import { AcceptInvitationCard } from "@/components/dashboard/AcceptInvitationCard";
import { createClient } from "@/lib/supabase/server";

/* ===========================================================================
 * /dashboard/invitations/[token] — landing page for clicked invitation
 * links. We look the invitation up by token (via a security-definer rpc
 * so non-members can read it), validate its state (pending / accepted /
 * revoked / expired), and either:
 *   - Render an accept card → user clicks → server action joins team
 *   - Show the relevant error state (already accepted, revoked, expired,
 *     email mismatch — that last one is caught server-side at accept
 *     time, not here)
 *
 * Sign-in: the user must be signed in for the accept flow to verify
 * the email match. Middleware already gates /dashboard/* on auth, so by
 * the time this page renders we know there's a signed-in user.
 * ========================================================================= */

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ token: string }>;
};

export default async function AcceptInvitationPage({ params }: PageProps) {
  const { token } = await params;
  const invitation = await lookupInvitationAction(token);
  if (!invitation) {
    return (
      <CenteredCard
        title="ההזמנה לא נמצאה"
        description="הקישור שלחצת עליו אינו תקין או שההזמנה הוסרה."
      />
    );
  }
  if (invitation.revokedAt) {
    return (
      <CenteredCard
        title="ההזמנה בוטלה"
        description="מנהל הצוות ביטל את ההזמנה. פנה אליו לבקשת הזמנה חדשה."
      />
    );
  }
  if (invitation.acceptedAt) {
    // Already accepted — push the user into the dashboard. If they
    // weren't signed in, middleware would have redirected; if they
    // are signed in but it's their first time here, send them home.
    redirect("/dashboard");
  }
  if (new Date(invitation.expiresAt) < new Date()) {
    return (
      <CenteredCard
        title="תוקף ההזמנה פג"
        description="ההזמנה הזו פגה. בקש ממנהל הצוות לשלוח הזמנה חדשה."
      />
    );
  }

  // Check that the signed-in user's email matches — if it doesn't,
  // showing them the Accept button would result in a server error.
  // Catch it here for a clean UX.
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const signedInEmail =
    (claims?.claims?.email as string | undefined) ?? "";
  const emailMismatch =
    !!signedInEmail &&
    signedInEmail.trim().toLowerCase() !== invitation.email.trim().toLowerCase();

  if (emailMismatch) {
    return (
      <CenteredCard
        title="ההזמנה אינה תואמת לחשבון שלך"
        description={
          <>
            ההזמנה נשלחה לכתובת <b>{invitation.email}</b> אך אתה מחובר עם
            כתובת אחרת. צא מהחשבון הנוכחי והיכנס עם הכתובת המוזמנת כדי
            לקבל את ההזמנה.
          </>
        }
      />
    );
  }

  return (
    <div
      dir="rtl"
      className="mx-auto flex min-h-[calc(100dvh-80px)] max-w-md flex-col items-center justify-center px-6 py-12"
    >
      <AcceptInvitationCard
        token={token}
        teamName={invitation.teamName}
        email={invitation.email}
        roleName={invitation.roleName}
      />
    </div>
  );
}

function CenteredCard({
  title,
  description,
}: {
  title: string;
  description: React.ReactNode;
}) {
  return (
    <div
      dir="rtl"
      className="mx-auto flex min-h-[calc(100dvh-80px)] max-w-md flex-col items-center justify-center px-6 py-12"
    >
      <div className="w-full rounded-3xl border border-[var(--color-border-soft)] bg-white p-8 text-center shadow-[0_4px_24px_rgba(15,17,21,0.06)]">
        <h1 className="mb-3 text-[20px] font-bold text-[var(--color-fg)]">
          {title}
        </h1>
        <p className="text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
          {description}
        </p>
        <a
          href="/dashboard"
          className="mt-6 inline-block rounded-full bg-[var(--color-primary)] px-6 py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)]"
        >
          חזרה לדשבורד
        </a>
      </div>
    </div>
  );
}
