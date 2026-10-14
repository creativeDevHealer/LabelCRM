/**
 * Hebrew auth email templates for Supabase Send Email Hook → Resend.
 */

import { renderBrandedEmail } from "@/lib/email/templates";

export type AuthEmailPayload = {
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

export function buildSupabaseVerifyUrl(
  emailData: AuthEmailPayload["email_data"],
  opts?: { tokenHash?: string; type?: string },
): string {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  if (!base) return emailData.redirect_to || emailData.site_url;
  const params = new URLSearchParams({
    token: opts?.tokenHash ?? emailData.token_hash,
    type: opts?.type ?? emailData.email_action_type,
    redirect_to: emailData.redirect_to || emailData.site_url,
  });
  return `${base}/auth/v1/verify?${params.toString()}`;
}

type RenderedEmail = { subject: string; text: string; html: string };

const IGNORE_NOTE = "אם לא ביקשת פעולה זו, אפשר להתעלם מהמייל.";

/** The shared branded layout, with the "didn't ask for this?" note. */
function branded(
  subject: string,
  opts: Omit<Parameters<typeof renderBrandedEmail>[0], "supportNote">,
): RenderedEmail {
  return { subject, ...renderBrandedEmail({ ...opts, supportNote: IGNORE_NOTE }) };
}

export function renderAuthEmail(
  payload: AuthEmailPayload,
  opts?: { variant?: "current" | "new" },
): RenderedEmail {
  const { user, email_data: d } = payload;
  const to = user.email;
  const token = opts?.variant === "new" ? (d.token_new ?? d.token) : d.token;
  const verifyUrl = buildSupabaseVerifyUrl(d, {
    tokenHash:
      opts?.variant === "new"
        ? d.token_hash_new || d.token_hash
        : d.token_hash,
    type: d.email_action_type,
  });

  switch (d.email_action_type) {
    case "signup":
      return branded("קוד אימות להרשמה ל-Label", {
        badge: "אימות הרשמה",
        heading: "ברוכים הבאים ל-Label",
        paragraphs: ["הזן את קוד האימות הבא כדי להשלים את ההרשמה:"],
        code: token,
      });

    case "recovery":
      return branded("איפוס סיסמה — Label", {
        heading: "איפוס סיסמה",
        paragraphs: [
          "קיבלנו בקשה לאיפוס הסיסמה שלך. לחץ על הכפתור כדי לבחור סיסמה חדשה.",
        ],
        cta: { label: "איפוס סיסמה", url: verifyUrl },
      });

    case "magiclink":
      return branded("קישור התחברות ל-Label", {
        heading: "התחברות ל-Label",
        paragraphs: [
          "לחץ על הכפתור כדי להתחבר. הקישור חד-פעמי ותקף לזמן מוגבל.",
        ],
        cta: { label: "התחברות", url: verifyUrl },
      });

    case "invite":
      return branded("הזמנה ל-Label", {
        heading: "הוזמנת ל-Label",
        paragraphs: ["לחץ על הכפתור כדי לקבל את ההזמנה ולהשלים את ההרשמה."],
        cta: { label: "קבלת ההזמנה", url: verifyUrl },
      });

    case "email_change":
      return branded(
        opts?.variant === "new"
          ? "אימות כתובת אימייל חדשה — Label"
          : "אישור שינוי אימייל — Label",
        {
          heading: "אישור שינוי אימייל",
          paragraphs: ["לאישור כתובת האימייל החדשה לחץ על הכפתור."],
          details: [{ label: "כתובת חדשה", value: user.email_new ?? to }],
          cta: { label: "אישור אימייל", url: verifyUrl },
        },
      );

    case "reauthentication":
      return branded("קוד אימות — Label", {
        heading: "אימות זהות",
        paragraphs: ["הזן את הקוד הבא כדי לאשר את הפעולה:"],
        code: token,
      });

    case "password_changed_notification":
      return branded("הסיסמה שלך עודכנה — Label", {
        heading: "הסיסמה עודכנה",
        paragraphs: ["הסיסמה של חשבון Label שלך עודכנה בהצלחה."],
      });

    case "email_changed_notification":
      return branded("כתובת האימייל עודכנה — Label", {
        heading: "אימייל עודכן",
        paragraphs: ["כתובת האימייל של החשבון עודכנה."],
        details: [{ label: "כתובת חדשה", value: to }],
      });

    default:
      return branded("הודעה מ-Label", {
        heading: "הודעה מ-Label",
        paragraphs: [],
        code: token || undefined,
        cta: verifyUrl ? { label: "המשך", url: verifyUrl } : undefined,
      });
  }
}
