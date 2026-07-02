/**
 * Hebrew auth email templates for Supabase Send Email Hook → Resend.
 */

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

function wrapHtml(body: string): string {
  return `<!doctype html>
<html dir="rtl" lang="he">
<head><meta charset="utf-8" /></head>
<body style="margin:0;background:#F4F5F8;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#0F1115;">
  <div style="max-width:560px;margin:32px auto;background:#fff;border-radius:16px;padding:32px;text-align:right;">
    <p style="margin:0 0 20px;font-size:13px;font-weight:700;color:#7C5CFF;">Label CRM</p>
    ${body}
    <p style="margin:28px 0 0;font-size:12px;color:#9CA3AF;line-height:1.5;">
      אם לא ביקשת פעולה זו, אפשר להתעלם מהמייל.
    </p>
  </div>
</body>
</html>`;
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
      return {
        subject: "קוד אימות להרשמה ל-Label",
        text: `שלום,\n\nקוד האימות שלך: ${token}\n\nהזן את הקוד בדף האימות כדי להשלים את ההרשמה.\n\nLabel CRM`,
        html: wrapHtml(`
          <h1 style="margin:0 0 12px;font-size:22px;">ברוכים הבאים ל-Label</h1>
          <p style="margin:0 0 20px;color:#4B5563;line-height:1.55;">הזן את קוד האימות הבא כדי להשלים את ההרשמה:</p>
          <p style="margin:0;font-size:32px;font-weight:800;letter-spacing:6px;color:#0F1115;" dir="ltr">${escapeHtml(token)}</p>
        `),
      };

    case "recovery":
      return {
        subject: "איפוס סיסמה — Label",
        text: `שלום,\n\nלאיפוס הסיסמה לחץ על הקישור:\n${verifyUrl}\n\nLabel CRM`,
        html: wrapHtml(`
          <h1 style="margin:0 0 12px;font-size:22px;">איפוס סיסמה</h1>
          <p style="margin:0 0 20px;color:#4B5563;line-height:1.55;">קיבלנו בקשה לאיפוס הסיסמה שלך. לחץ על הכפתור כדי לבחור סיסמה חדשה.</p>
          <a href="${verifyUrl}" style="display:inline-block;background:#7C5CFF;color:#fff;font-weight:600;padding:12px 24px;border-radius:9999px;text-decoration:none;">איפוס סיסמה</a>
          <p style="margin:20px 0 0;font-size:13px;color:#6B7280;word-break:break-all;" dir="ltr">${verifyUrl}</p>
        `),
      };

    case "magiclink":
      return {
        subject: "קישור התחברות ל-Label",
        text: `שלום,\n\nלהתחברות לחץ על הקישור:\n${verifyUrl}\n\nLabel CRM`,
        html: wrapHtml(`
          <h1 style="margin:0 0 12px;font-size:22px;">התחברות ל-Label</h1>
          <p style="margin:0 0 20px;color:#4B5563;line-height:1.55;">לחץ על הכפתור כדי להתחבר. הקישור חד-פעמי ותקף לזמן מוגבל.</p>
          <a href="${verifyUrl}" style="display:inline-block;background:#7C5CFF;color:#fff;font-weight:600;padding:12px 24px;border-radius:9999px;text-decoration:none;">התחברות</a>
        `),
      };

    case "invite":
      return {
        subject: "הזמנה ל-Label",
        text: `שלום,\n\nהוזמנת ליצור חשבון ב-Label:\n${verifyUrl}\n\nLabel CRM`,
        html: wrapHtml(`
          <h1 style="margin:0 0 12px;font-size:22px;">הוזמנת ל-Label</h1>
          <p style="margin:0 0 20px;color:#4B5563;line-height:1.55;">לחץ על הכפתור כדי לקבל את ההזמנה ולהשלים את ההרשמה.</p>
          <a href="${verifyUrl}" style="display:inline-block;background:#7C5CFF;color:#fff;font-weight:600;padding:12px 24px;border-radius:9999px;text-decoration:none;">קבלת ההזמנה</a>
        `),
      };

    case "email_change":
      return {
        subject:
          opts?.variant === "new"
            ? "אימות כתובת אימייל חדשה — Label"
            : "אישור שינוי אימייל — Label",
        text: `שלום,\n\nלאישור שינוי האימייל לחץ על הקישור:\n${verifyUrl}\n\nLabel CRM`,
        html: wrapHtml(`
          <h1 style="margin:0 0 12px;font-size:22px;">אישור שינוי אימייל</h1>
          <p style="margin:0 0 20px;color:#4B5563;line-height:1.55;">לאישור כתובת האימייל ${escapeHtml(user.email_new ?? to)} לחץ על הכפתור.</p>
          <a href="${verifyUrl}" style="display:inline-block;background:#7C5CFF;color:#fff;font-weight:600;padding:12px 24px;border-radius:9999px;text-decoration:none;">אישור אימייל</a>
        `),
      };

    case "reauthentication":
      return {
        subject: "קוד אימות — Label",
        text: `קוד האימות שלך: ${token}\n\nLabel CRM`,
        html: wrapHtml(`
          <h1 style="margin:0 0 12px;font-size:22px;">אימות זהות</h1>
          <p style="margin:0 0 20px;color:#4B5563;line-height:1.55;">הזן את הקוד הבא כדי לאשר את הפעולה:</p>
          <p style="margin:0;font-size:32px;font-weight:800;letter-spacing:6px;" dir="ltr">${escapeHtml(token)}</p>
        `),
      };

    case "password_changed_notification":
      return {
        subject: "הסיסמה שלך עודכנה — Label",
        text: "הסיסמה של חשבון Label שלך עודכנה בהצלחה.",
        html: wrapHtml(`
          <h1 style="margin:0 0 12px;font-size:22px;">הסיסמה עודכנה</h1>
          <p style="margin:0;color:#4B5563;line-height:1.55;">הסיסמה של חשבון Label שלך עודכנה בהצלחה.</p>
        `),
      };

    case "email_changed_notification":
      return {
        subject: "כתובת האימייל עודכנה — Label",
        text: `כתובת האימייל של חשבון Label עודכנה ל-${to}.`,
        html: wrapHtml(`
          <h1 style="margin:0 0 12px;font-size:22px;">אימייל עודכן</h1>
          <p style="margin:0;color:#4B5563;line-height:1.55;">כתובת האימייל של החשבון עודכנה ל-<strong dir="ltr">${escapeHtml(to)}</strong>.</p>
        `),
      };

    default:
      return {
        subject: "הודעה מ-Label",
        text: token
          ? `קוד: ${token}\n${verifyUrl}`
          : `הודעה מ-Label CRM.\n${verifyUrl}`,
        html: wrapHtml(`
          <h1 style="margin:0 0 12px;font-size:22px;">הודעה מ-Label</h1>
          ${token ? `<p dir="ltr" style="font-size:24px;font-weight:700;">${escapeHtml(token)}</p>` : ""}
          ${verifyUrl ? `<p dir="ltr" style="font-size:13px;color:#6B7280;">${verifyUrl}</p>` : ""}
        `),
      };
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
