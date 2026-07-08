import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { lookupInvitationByToken } from "@/lib/db/teams";
import {
  InviteAcceptCard,
  InviteSignupCard,
} from "@/app/invite/[token]/InviteClient";

export const dynamic = "force-dynamic";

type PageProps = { params: Promise<{ token: string }> };

export default async function InvitePage({ params }: PageProps) {
  const { token } = await params;
  const invitation = await lookupInvitationByToken(token);

  if (!invitation) {
    return (
      <InviteShell
        title="ההזמנה לא נמצאה"
        description="הקישור אינו תקין או שההזמנה הוסרה."
      />
    );
  }
  if (invitation.revokedAt) {
    return (
      <InviteShell
        title="ההזמנה בוטלה"
        description="מנהל הצוות ביטל את ההזמנה. פנה אליו לבקשת הזמנה חדשה."
      />
    );
  }
  if (invitation.acceptedAt) {
    redirect("/dashboard");
  }
  if (new Date(invitation.expiresAt) < new Date()) {
    return (
      <InviteShell
        title="תוקף ההזמנה פג"
        description="בקש ממנהל הצוות לשלוח הזמנה חדשה."
      />
    );
  }

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const signedInEmail =
    (claims?.claims?.email as string | undefined)?.trim().toLowerCase() ?? "";
  const inviteEmail = invitation.email.trim().toLowerCase();

  return (
    <div
      dir="rtl"
      className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-6 py-12"
    >
      {signedInEmail && signedInEmail === inviteEmail ? (
        <InviteAcceptCard
          token={token}
          teamName={invitation.teamName}
          email={invitation.email}
          roleName={invitation.roleName}
        />
      ) : signedInEmail && signedInEmail !== inviteEmail ? (
        <InviteShell
          title="ההזמנה אינה תואמת לחשבון שלך"
          description={
            <>
              ההזמנה נשלחה ל־<b dir="ltr">{invitation.email}</b> אך אתה מחובר עם
              כתובת אחרת.{" "}
              <a
                href={`/login?next=${encodeURIComponent(`/invite/${token}`)}&email=${encodeURIComponent(invitation.email)}`}
                className="font-semibold text-[var(--color-primary-strong)]"
              >
                התחבר עם הכתובת המוזמנת
              </a>
            </>
          }
        />
      ) : (
        <InviteSignupCard
          token={token}
          email={invitation.email}
          teamName={invitation.teamName}
          roleName={invitation.roleName}
        />
      )}
    </div>
  );
}

function InviteShell({
  title,
  description,
}: {
  title: string;
  description: React.ReactNode;
}) {
  return (
    <div
      dir="rtl"
      className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-6 py-12"
    >
      <div className="w-full rounded-3xl border border-[var(--color-border-soft)] bg-white p-8 text-center shadow-[0_4px_24px_rgba(15,17,21,0.06)]">
        <h1 className="mb-3 text-[20px] font-bold text-[var(--color-fg)]">
          {title}
        </h1>
        <p className="text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
          {description}
        </p>
      </div>
    </div>
  );
}
