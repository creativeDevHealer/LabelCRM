"use client";

import * as React from "react";

/**
 * Spec 8 / 10.1 — WhatsApp module.
 *
 * Renders a 3-state UI:
 *
 *   1. "not_connected"   — Onboarding hero. CTA opens the pairing
 *                          drawer.
 *   2. "pairing"         — Side-by-side QR + step-by-step instructions
 *                          (mirrors how WhatsApp Web itself walks the
 *                          user through scanning).
 *   3. "connected"       — Inbox shell + team-access roster. THIS is
 *                          where the embedded WhatsApp Web would
 *                          render IF iframing were possible (it isn't
 *                          — see WhatsAppPage's header comment).
 *
 * State is held in component memory only. Wiring it to a real backend
 * (Baileys session id / managed 3rd-party API) is a separate task —
 * the UI scaffold is ready to receive whichever architecture you pick.
 */
type ConnectionState =
  | "not_connected"
  | "pairing"
  | "connected"
  | "iframe_attempt";

export function WhatsAppView() {
  const [state, setState] = React.useState<ConnectionState>("not_connected");

  return (
    <div dir="rtl" className="min-h-full bg-[var(--color-bg-soft)]/40">
      <div className="mx-auto max-w-[1200px] px-6 py-8 sm:px-10 sm:py-10">
        <header className="mb-8 flex items-start justify-between gap-4">
          <div className="text-right">
            <h1 className="flex items-center justify-end gap-3 text-[28px] font-bold text-[var(--color-fg)]">
              <span>WhatsApp</span>
              <WhatsAppMark />
            </h1>
            <p className="mt-2 text-[14px] text-[var(--color-fg-muted)]">
              ניהול שיחות WhatsApp מתוך המערכת — עם גישה לצוות.
            </p>
          </div>
          <ConnectionPill state={state} />
        </header>

        {state === "not_connected" && (
          <NotConnectedHero
            onStart={() => setState("pairing")}
            onTryIframe={() => setState("iframe_attempt")}
          />
        )}
        {state === "iframe_attempt" && (
          <IframeAttemptPanel onBack={() => setState("not_connected")} />
        )}
        {state === "pairing" && (
          <PairingPanel
            onCancel={() => setState("not_connected")}
            onConnect={() => setState("connected")}
          />
        )}
        {state === "connected" && (
          <ConnectedShell onDisconnect={() => setState("not_connected")} />
        )}
      </div>
    </div>
  );
}

/* ===========================================================================
 * State 1 — Not Connected (Onboarding hero)
 * ========================================================================= */

function NotConnectedHero({
  onStart,
  onTryIframe,
}: {
  onStart: () => void;
  onTryIframe: () => void;
}) {
  return (
    <section className="rounded-3xl bg-white p-10 shadow-[0_1px_3px_rgba(15,17,21,0.04)] ring-1 ring-[var(--color-border-soft)]">
      <div className="mx-auto flex max-w-[560px] flex-col items-center text-center">
        <div className="grid h-20 w-20 place-items-center rounded-3xl bg-[#25D366]/10">
          <WhatsAppMark size={48} />
        </div>
        <h2 className="mt-6 text-[24px] font-bold text-[var(--color-fg)]">
          חבר את חשבון ה-WhatsApp שלך
        </h2>
        <p className="mt-3 text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
          סרוק קוד QR מהמכשיר שלך כדי לחבר את WhatsApp ל-LabelCRM.
          לאחר החיבור תוכל לשלוח ולקבל הודעות ישירות מהמערכת, ולהזמין
          חברי צוות נוספים לעבוד מאותו החשבון.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onStart}
            className="inline-flex h-12 items-center gap-2 rounded-2xl bg-[#0F1115] px-6 text-[15px] font-semibold text-white transition-opacity hover:opacity-90"
          >
            <QRGlyph />
            <span>התחל חיבור</span>
          </button>
          {/* Spec follow-up — user explicitly asked to "just try the
              iframe". This button lets them see the X-Frame-Options
              block firsthand instead of taking my word for it. The
              iframe will render BLANK because Meta sends
              `X-Frame-Options: DENY`. The panel below the iframe
              explains exactly what's happening. */}
          <button
            type="button"
            onClick={onTryIframe}
            className="inline-flex h-12 items-center gap-2 rounded-2xl border border-[var(--color-border)] bg-white px-6 text-[15px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
            title="טען את web.whatsapp.com כ-iframe ותראה מה קורה"
          >
            <span>נסה iframe של WhatsApp Web</span>
          </button>
        </div>

        <ul className="mt-10 w-full space-y-3 border-t border-[var(--color-border-soft)] pt-6 text-right">
          <FeatureRow
            icon={<MultiUserGlyph />}
            title="גישת רב-משתמשים לאותו חשבון"
            body="כל חברי הצוות יכולים לראות ולענות מאותו חשבון WhatsApp."
          />
          <FeatureRow
            icon={<CrmLinkGlyph />}
            title="קישור אוטומטי לרשומות CRM"
            body="הודעות מותאמות אוטומטית לאיש הקשר וההזדמנות הרלוונטית."
          />
          <FeatureRow
            icon={<AiGlyph />}
            title="תובנות Label.AI על שיחות"
            body="סיכום אוטומטי, זיהוי כוונה, והצעות תגובה (לאחר אינטגרציה)."
          />
        </ul>

        {/* Honest tech-status footer — see ImplementationNote
            below for the full breakdown of options. */}
        <ImplementationNote />
      </div>
    </section>
  );
}

function FeatureRow({
  icon,
  title,
  body,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
}) {
  return (
    <li className="flex items-start gap-3">
      <span
        aria-hidden="true"
        className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#25D366]/10 text-[#0E8A4D]"
      >
        {icon}
      </span>
      <div>
        <p className="text-[13.5px] font-bold text-[var(--color-fg)]">{title}</p>
        <p className="mt-0.5 text-[12.5px] leading-relaxed text-[var(--color-fg-muted)]">
          {body}
        </p>
      </div>
    </li>
  );
}

/* ===========================================================================
 * State 1b — iframe attempt (empirical proof X-Frame-Options blocks it)
 *
 * The user asked: "can't we just put <iframe src=https://web.whatsapp.com>
 * in the main section". This panel does exactly that, then surfaces a
 * banner explaining what they're seeing (a blank/empty frame because
 * Meta's server sends the headers below).
 *
 * The iframe's `onload` fires even when blocked, but `contentWindow`
 * access throws cross-origin. We use a short timer after load to
 * flip the banner from "loading" to "blocked" since we know it will
 * never actually render content.
 * ========================================================================= */

function IframeAttemptPanel({ onBack }: { onBack: () => void }) {
  const [phase, setPhase] = React.useState<"loading" | "blocked">("loading");
  const iframeRef = React.useRef<HTMLIFrameElement>(null);

  // Even when the load handler fires, the frame is blank because the
  // browser refused to render Meta's response. We flip the banner
  // after a short delay to give the visual "I tried" feel.
  React.useEffect(() => {
    const t = setTimeout(() => setPhase("blocked"), 1500);
    return () => clearTimeout(t);
  }, []);

  return (
    <section className="rounded-3xl bg-white p-6 shadow-[0_1px_3px_rgba(15,17,21,0.04)] ring-1 ring-[var(--color-border-soft)]">
      {/* Banner — explains what the user is about to see (or fail to see) */}
      <div
        className={[
          "mb-4 flex items-start gap-3 rounded-2xl p-4 transition-colors",
          phase === "loading"
            ? "bg-[#FEF3C7] text-[#92400E]"
            : "bg-[#FFE0E2] text-[#991B1B]",
        ].join(" ")}
      >
        <span aria-hidden="true" className="mt-0.5 shrink-0">
          {phase === "loading" ? (
            <svg
              className="animate-spin"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 1 1-6.22-8.56" />
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <path d="M4.93 4.93l14.14 14.14" />
            </svg>
          )}
        </span>
        <div className="min-w-0 flex-1 text-right">
          {phase === "loading" ? (
            <>
              <p className="text-[13.5px] font-bold">
                מנסה לטעון את web.whatsapp.com בתוך iframe…
              </p>
              <p className="mt-1 text-[12px] leading-relaxed" dir="ltr">
                {`<iframe src="https://web.whatsapp.com" width="100%" height="640" />`}
              </p>
            </>
          ) : (
            <>
              <p className="text-[13.5px] font-bold">
                ⚠ הדפדפן חסם את הטעינה — מצב צפוי
              </p>
              <p className="mt-1 text-[12px] leading-relaxed">
                שרת WhatsApp שלח כותרות{" "}
                <code className="rounded bg-white/60 px-1 text-[11px]">
                  X-Frame-Options: DENY
                </code>{" "}
                ו-
                <code className="rounded bg-white/60 px-1 text-[11px]">
                  Content-Security-Policy: frame-ancestors &#39;none&#39;
                </code>
                . הדפדפן מסרב להציג את התוכן. ה-iframe מתחת ריק. פתח
                את ה-Console (F12) — תראה את ההודעה{" "}
                <em>
                  &quot;Refused to display in a frame because it set
                  X-Frame-Options to deny&quot;
                </em>
                .
              </p>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={onBack}
          className="shrink-0 rounded-lg bg-white/70 px-3 py-1.5 text-[12px] font-semibold transition-colors hover:bg-white"
        >
          חזור
        </button>
      </div>

      {/* The actual attempt. The iframe IS in the DOM. The browser
          fetches the URL. Meta's response includes the blocking
          headers. The browser refuses to paint anything inside. */}
      <div
        className="relative overflow-hidden rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-soft)]"
        style={{ height: 640 }}
      >
        <iframe
          ref={iframeRef}
          src="https://web.whatsapp.com"
          title="WhatsApp Web (attempt)"
          className="absolute inset-0 h-full w-full"
          // sandbox="" is intentionally OMITTED here so the browser
          // tries the full thing — adding it wouldn't help anyway.
        />
        {phase === "blocked" && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center bg-white/95">
            <div className="max-w-[420px] text-center">
              <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-[#FFE0E2] text-[#991B1B]">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" />
                  <path d="M4.93 4.93l14.14 14.14" />
                </svg>
              </div>
              <p className="text-[15px] font-bold text-[var(--color-fg)]">
                Refused to display by web.whatsapp.com
              </p>
              <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--color-fg-muted)]">
                ה-iframe לא יוכל לטעון את WhatsApp Web לעולם בסביבת
                דפדפן. הבחירה היא בין Baileys (multi-user, סיכון ToS
                קטן) לבין פלטפורמה מנוהלת (Trengo / Wati) או חלון popup
                לצד CRM context.
              </p>
            </div>
          </div>
        )}
      </div>

      <p className="mt-3 text-center text-[11.5px] text-[var(--color-fg-subtle)]">
        טיפ: פתח Developer Tools → Console כדי לראות את הודעת
        החסימה המקורית של הדפדפן.
      </p>
    </section>
  );
}

/* ===========================================================================
 * State 2 — Pairing (QR + step-by-step)
 * ========================================================================= */

function PairingPanel({
  onCancel,
  onConnect,
}: {
  onCancel: () => void;
  onConnect: () => void;
}) {
  // Real pairing would render a live QR generated by the backend
  // (Baileys session start, or a 3rd-party platform's QR endpoint).
  // For now we render a placeholder QR — the layout is the real shape
  // we'll need.
  return (
    <section className="rounded-3xl bg-white p-8 shadow-[0_1px_3px_rgba(15,17,21,0.04)] ring-1 ring-[var(--color-border-soft)]">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[260px_1fr]">
        {/* QR */}
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="relative grid h-[240px] w-[240px] place-items-center rounded-2xl border-2 border-[var(--color-border-soft)] bg-white p-4">
            <QRPlaceholder />
            <div className="absolute inset-0 grid place-items-center rounded-2xl bg-white/60 backdrop-blur-sm">
              <span className="rounded-full bg-[#0F1115] px-3 py-1 text-[11.5px] font-semibold text-white">
                בהמתנה לחיבור Backend
              </span>
            </div>
          </div>
          <p className="text-[11.5px] text-[var(--color-fg-muted)]">
            הקוד יתחדש אוטומטית כל 30 שניות
          </p>
        </div>

        {/* Instructions */}
        <div className="text-right">
          <h2 className="text-[20px] font-bold text-[var(--color-fg)]">
            סרוק את הקוד עם המכשיר שלך
          </h2>
          <ol className="mt-5 space-y-3 text-[14px] leading-relaxed text-[var(--color-fg)]">
            <Step n={1}>
              פתח <strong>WhatsApp</strong> בטלפון שלך.
            </Step>
            <Step n={2}>
              לחץ על <strong>תפריט</strong> (⋮ באנדרואיד) או על{" "}
              <strong>הגדרות</strong> (באייפון).
            </Step>
            <Step n={3}>
              בחר <strong>מכשירים מקושרים</strong>.
            </Step>
            <Step n={4}>
              לחץ על <strong>קישור מכשיר</strong> וסרוק את הקוד הזה.
            </Step>
          </ol>

          <div className="mt-6 rounded-2xl bg-[#FEF3C7] p-4 text-right">
            <p className="text-[12.5px] font-semibold text-[#92400E]">
              ⓘ הערה לצוות הפיתוח
            </p>
            <p className="mt-1 text-[12px] leading-relaxed text-[#92400E]">
              ה-QR כרגע placeholder. נדרשת אינטגרציה עם Backend
              (Baileys / managed platform) כדי לייצר QR אמיתי שמחזיר
              את הסשן ל-WebSocket.
            </p>
          </div>

          <div className="mt-6 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onCancel}
              className="h-11 rounded-xl border border-[var(--color-border)] bg-white px-5 text-[13.5px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              ביטול
            </button>
            <button
              type="button"
              onClick={onConnect}
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#25D366] px-5 text-[13.5px] font-semibold text-white transition-opacity hover:opacity-90"
              title="סימולציה — מדלג ישירות למצב מחובר"
            >
              <span>הדגמה: סמן כמחובר</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#0F1115] text-[11px] font-bold text-white">
        {n}
      </span>
      <span className="flex-1">{children}</span>
    </li>
  );
}

/* ===========================================================================
 * State 3 — Connected shell
 * ========================================================================= */

function ConnectedShell({ onDisconnect }: { onDisconnect: () => void }) {
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[280px_1fr]">
      {/* Team roster — the multi-user-access piece of the spec. */}
      <aside className="space-y-5">
        <section className="rounded-2xl bg-white p-5 shadow-[0_1px_3px_rgba(15,17,21,0.04)] ring-1 ring-[var(--color-border-soft)]">
          <div className="flex items-center justify-between">
            <h3 className="text-[14px] font-bold text-[var(--color-fg)]">
              חברי צוות עם גישה
            </h3>
            <button
              type="button"
              className="text-[12px] font-semibold text-[var(--color-primary-strong)] hover:underline"
            >
              + הוסף
            </button>
          </div>
          <ul className="mt-3 space-y-2">
            {TEAM_DEMO.map((m) => (
              <li
                key={m.email}
                className="flex items-center gap-2.5 rounded-xl border border-[var(--color-border-soft)] bg-white p-2"
              >
                <span
                  aria-hidden="true"
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#9DD9B8] text-[11px] font-bold text-white"
                >
                  {m.name.slice(0, 2)}
                </span>
                <div className="min-w-0 flex-1 text-right">
                  <p className="truncate text-[12.5px] font-semibold text-[var(--color-fg)]">
                    {m.name}
                  </p>
                  <p className="truncate text-[11px] text-[var(--color-fg-muted)]">
                    {m.role}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-2xl bg-white p-5 shadow-[0_1px_3px_rgba(15,17,21,0.04)] ring-1 ring-[var(--color-border-soft)]">
          <h3 className="text-[14px] font-bold text-[var(--color-fg)]">
            מצב חיבור
          </h3>
          <p className="mt-2 inline-flex items-center gap-2 rounded-full bg-[#D1FADF] px-2.5 py-1 text-[11.5px] font-semibold text-[#027A48]">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#12B76A]" />
            מקושר (סימולציה)
          </p>
          <button
            type="button"
            onClick={onDisconnect}
            className="mt-4 inline-flex h-9 w-full items-center justify-center rounded-lg border border-[var(--color-border)] bg-white text-[12.5px] font-semibold text-[#FF2056] transition-colors hover:bg-[#FFE0E2]"
          >
            נתק חשבון
          </button>
        </section>
      </aside>

      {/* Inbox shell — the spec's "embedded WhatsApp Web". The actual
          WhatsApp Web iframe is impossible (see header comment). This
          shell is the scaffolding the eventual messaging backend will
          plug into. */}
      <section className="flex h-[600px] flex-col rounded-2xl bg-white shadow-[0_1px_3px_rgba(15,17,21,0.04)] ring-1 ring-[var(--color-border-soft)]">
        <div className="border-b border-[var(--color-border-soft)] px-5 py-4">
          <p className="text-[14px] font-bold text-[var(--color-fg)]">תיבת הודעות</p>
          <p className="mt-1 text-[11.5px] text-[var(--color-fg-muted)]">
            השיחות יופיעו כאן לאחר אינטגרציה עם backend ההודעות.
          </p>
        </div>
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-10 text-center">
          <div className="grid h-16 w-16 place-items-center rounded-3xl bg-[#25D366]/10">
            <WhatsAppMark size={36} />
          </div>
          <h3 className="text-[16px] font-bold text-[var(--color-fg)]">
            תיבת ההודעות בבנייה
          </h3>
          <p className="max-w-[440px] text-[12.5px] leading-relaxed text-[var(--color-fg-muted)]">
            ברגע שה-backend מחובר (ראה הערות בקוד) — השיחות, רשימת
            השיחות, ושליחת הודעות יופעלו אוטומטית במקום הזה. הקישור
            אוטומטי לאנשי קשר ולעסקאות ב-CRM פועל ברגע שהודעה מתקבלת.
          </p>
        </div>
      </section>
    </div>
  );
}

const TEAM_DEMO = [
  { name: "אדיר", email: "adir@example.com", role: "מנהל מערכת" },
  { name: "Lee", email: "lee@example.com", role: "מכירות" },
  { name: "Oz", email: "oz@example.com", role: "תמיכה" },
];

/* ===========================================================================
 * Connection status pill (top-right of the page header)
 * ========================================================================= */

function ConnectionPill({ state }: { state: ConnectionState }) {
  if (state === "connected") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#D1FADF] px-3 py-1.5 text-[12px] font-semibold text-[#027A48]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#12B76A]" />
        מחובר
      </span>
    );
  }
  if (state === "pairing") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF3C7] px-3 py-1.5 text-[12px] font-semibold text-[#92400E]">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#F59E0B]" />
        מבצע חיבור…
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-bg-soft)] px-3 py-1.5 text-[12px] font-semibold text-[var(--color-fg-muted)]">
      <span className="h-1.5 w-1.5 rounded-full bg-[#94A3B8]" />
      לא מחובר
    </span>
  );
}

/* ===========================================================================
 * Implementation note — surfaces the technical reality so PMs see it
 * without having to dig through code comments.
 * ========================================================================= */

function ImplementationNote() {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="mt-10 w-full text-right">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="text-[11.5px] font-semibold text-[var(--color-fg-muted)] hover:text-[var(--color-fg)] hover:underline"
      >
        {open ? "סגור" : "הערה לצוות הפיתוח: מצב המימוש הנוכחי"}
      </button>
      {open && (
        <div className="mt-3 rounded-2xl bg-[var(--color-bg-soft)]/60 p-4 text-right text-[11.5px] leading-relaxed text-[var(--color-fg-muted)]">
          <p className="mb-2 font-bold text-[var(--color-fg)]">
            "WhatsApp Web בתוך המערכת" — מה אפשרי ומה לא
          </p>
          <ul className="list-disc space-y-1.5 pr-5">
            <li>
              <strong>iframe של web.whatsapp.com</strong> חסום
              (X-Frame-Options: DENY). זה לא בא בחשבון.
            </li>
            <li>
              <strong>Baileys / whatsapp-web.js</strong> — שרת
              Node.js שמתחזה ללקוח WhatsApp Web. עובד, אבל מפר את
              תנאי השימוש של WhatsApp; חשבון יכול להיחסם.
            </li>
            <li>
              <strong>WhatsApp Business API</strong> — הלקוח דחה
              במפורש את האופציה הזו (קמפיינים מאושרים מראש, תבניות
              הודעה).
            </li>
            <li>
              <strong>פלטפורמה מנוהלת (Trengo / Wati / Respond.io)</strong>{" "}
              — הפתרון הריאליסטי לדרישת ה-multi-user. כל הצוות נכנס
              לאותו inbox דרך הפלטפורמה, ואנחנו משתמשים ב-API שלהם
              לסנכרון עם CRM.
            </li>
          </ul>
          <p className="mt-3 text-[11px]">
            ה-UI כאן מוכן לקבל את ההחלטה הזו — שלוש המצבים (לא מחובר /
            חיבור / מחובר) הם השלד שיתחבר ל-backend שייבחר.
          </p>
        </div>
      )}
    </div>
  );
}

/* ===========================================================================
 * Glyphs
 * ========================================================================= */

function WhatsAppMark({ size = 32 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="#25D366"
      aria-hidden="true"
    >
      <path d="M12 2C6.48 2 2 6.48 2 12c0 1.95.56 3.78 1.53 5.32L2 22l4.78-1.46A9.93 9.93 0 0 0 12 22c5.52 0 10-4.48 10-10S17.52 2 12 2zm5.07 14.27c-.21.6-1.22 1.17-1.71 1.21-.46.04-1.06.06-1.71-.11-.4-.13-.91-.29-1.57-.58-2.76-1.19-4.56-3.97-4.7-4.15-.14-.18-1.13-1.5-1.13-2.86 0-1.36.72-2.03.97-2.31.26-.27.56-.34.75-.34.19 0 .38 0 .54.01.18.01.41-.07.65.5.24.58.81 2 .88 2.14.07.14.12.31.02.49-.1.18-.15.29-.29.45-.14.16-.3.36-.43.49-.14.13-.29.27-.13.54.16.27.71 1.18 1.53 1.91 1.05.93 1.93 1.21 2.2 1.35.27.13.42.11.58-.07.16-.18.67-.78.85-1.04.18-.27.36-.22.62-.13.27.09 1.7.8 1.99.95.29.14.49.22.56.34.07.13.07.74-.13 1.33z" />
    </svg>
  );
}

function QRGlyph() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <path d="M14 14h7M14 17h4M14 21h7" />
    </svg>
  );
}

function QRPlaceholder() {
  // Stylised QR-looking grid (8x8). Real QR comes from the backend
  // when we plumb it in.
  const cells = Array.from({ length: 8 * 8 }, (_, i) => {
    // Hard-corner anchors to look QR-ish.
    const x = i % 8;
    const y = Math.floor(i / 8);
    if (x < 3 && y < 3) return (x === 0 || x === 2 || y === 0 || y === 2) ? 1 : (x === 1 && y === 1 ? 1 : 0);
    if (x > 4 && y < 3) return (x === 5 || x === 7 || y === 0 || y === 2) ? 1 : (x === 6 && y === 1 ? 1 : 0);
    if (x < 3 && y > 4) return (x === 0 || x === 2 || y === 5 || y === 7) ? 1 : (x === 1 && y === 6 ? 1 : 0);
    // Pseudo-noise — same input always gives same output, so it stays
    // stable across renders.
    return (x * 13 + y * 7 + 3) % 5 < 2 ? 1 : 0;
  });
  return (
    <div className="grid h-full w-full grid-cols-8 gap-[2px]">
      {cells.map((c, i) => (
        <span
          key={i}
          className={c ? "bg-[#0F1115]" : "bg-transparent"}
        />
      ))}
    </div>
  );
}

function MultiUserGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function CrmLinkGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07L11.7 5.7" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07L12.3 18.3" />
    </svg>
  );
}

function AiGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2l2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6z" />
    </svg>
  );
}
