"use client";

import * as React from "react";
import Link from "next/link";
import {
  connectIntegrationAction,
  disconnectIntegrationAction,
} from "@/app/dashboard/integrations/actions";
import type { Integration } from "@/lib/db/integrations-catalog";
import { BrandIcon } from "@/components/dashboard/IntegrationBrandIcons";
import { LeadWebhooksPanel } from "@/components/dashboard/LeadWebhooksPanel";
import { WahaConnectPanel } from "@/components/dashboard/WahaConnectPanel";
import { ButtonSpinner } from "@/components/ui/Spinner";
import { Skeleton } from "@/components/ui/Skeleton";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { TutorialVideoButton } from "@/components/help/TutorialVideo";
import { tutorialForIntegration } from "@/lib/help/tutorial-videos";

/**
 * Per-integration detail / configuration dialog.
 *
 * Layout matches the design exactly, right-to-left:
 *
 *   [config card]   ←   [integration header + description + features]
 *   RTL end                                              RTL start
 *
 * The right column has the brand info; the left column has the
 * provider-specific config form. The form's content depends on the
 * integration's `setup` discriminator:
 *
 *   webhook → single Webhook URL field
 *   oauth   → "Connect with X" button (placeholder: marks state =
 *             waiting; a real OAuth round-trip would replace this)
 *   manual  → a textarea + connect button
 */
export function IntegrationDetailDialog({
  integration,
  onClose,
  onConnectionChange,
}: {
  integration: Integration;
  onClose: () => void;
  onConnectionChange: (next: Integration) => void;
}) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card relative max-h-[92dvh] w-full max-w-[860px] overflow-y-auto rounded-3xl bg-white p-5 shadow-[0_20px_60px_rgba(15,17,21,0.25)] sm:p-8"
      >
        {/* Title bar — DOM order swapped: title FIRST → sits at the
            visual right (RTL start); close X SECOND → sits at the
            visual left (RTL end). */}
        <div className="mb-6 flex items-start justify-between gap-4">
          <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
            הוספת תוסף: {integration.name}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]"
          >
            <XGlyph />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
          {/* DOM order swapped so the columns flip side: integration
              header FIRST → RTL start (visual right); config card
              SECOND → RTL end (visual left). */}
          <div className="text-right">
            {/* DOM order: icon FIRST → sits at the visual right edge
                (RTL start); title block SECOND → sits to the icon's
                left. Reads right-to-left as: [icon] [title]. */}
            <div className="flex items-start justify-end gap-3">
              <span
                className="grid h-12 w-12 shrink-0 place-items-center rounded-full"
                style={{
                  backgroundColor: integration.iconBg,
                  color: integration.iconFg ?? "#FFFFFF",
                }}
              >
                <BrandIcon
                  id={integration.id}
                  fallback={integration.iconText}
                />
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="text-[22px] font-bold text-[var(--color-fg)]">
                  {integration.name}
                </h3>
                {/* English brand under the Hebrew title (Lee §2) —
                    small muted LTR line, right-aligned to sit under
                    the RTL title. */}
                {integration.brandName && (
                  <p
                    dir="ltr"
                    className="mt-0.5 text-right text-[11.5px] text-[var(--color-fg-muted)]"
                  >
                    {integration.brandName}
                  </p>
                )}
                {integration.verified && (
                  <p className="mt-1 inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--color-primary-strong)]">
                    <VerifiedGlyph />
                    תוסף מאושר ומאובטח
                  </p>
                )}
              </div>
            </div>

            <p className="mt-4 text-[13.5px] leading-relaxed text-[var(--color-fg-muted)]">
              {integration.longDescription ?? integration.description}
            </p>

            {/* Client video library — how to connect this integration. */}
            {(() => {
              const video = tutorialForIntegration(integration.id);
              return video ? (
                <TutorialVideoButton video={video} className="mt-4" />
              ) : null;
            })()}

            {integration.features && integration.features.length > 0 && (
              <div className="mt-5">
                <p className="mb-2 inline-flex items-center gap-1.5 text-[13px] font-bold text-[var(--color-primary-strong)]">
                  <BoltGlyph />
                  תכונות מרכזיות
                </p>
                <ul className="space-y-1.5 text-[12.5px] text-[var(--color-fg)]">
                  {integration.features.map((f, i) => (
                    // DOM order: dot first → sits at the visual right
                    // edge (RTL start), text second → sits to the dot's
                    // left. Reads right-to-left as: [•] [text].
                    <li
                      key={i}
                      className="flex items-center justify-start gap-2"
                    >
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-primary)]"
                      />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Config card — RTL end (visual left) */}
          <div className="rounded-3xl bg-[var(--color-bg-soft)]/60 p-4 sm:p-6">
            <ConfigPane
              integration={integration}
              onConnectionChange={onConnectionChange}
              onClose={onClose}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/* ===========================================================================
 * Config pane — provider-specific form. The `setup` discriminator picks
 * which sub-form renders.
 * ========================================================================= */

function ConfigPane({
  integration,
  onConnectionChange,
  onClose,
}: {
  integration: Integration;
  onConnectionChange: (next: Integration) => void;
  onClose: () => void;
}) {
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [confirmGoogle, setConfirmGoogle] = React.useState(false);

  const setConnected = (config: Record<string, unknown>) => {
    onConnectionChange({
      ...integration,
      state: "connected",
      config,
      connectedAt: new Date().toISOString(),
    });
  };

  const setDisconnected = () => {
    onConnectionChange({
      ...integration,
      state: "disconnected",
      config: {},
      connectedAt: null,
    });
  };

  const runDisconnect = async () => {
    setSubmitting(true);
    const res = await disconnectIntegrationAction(integration.id);
    setSubmitting(false);
    setConfirmGoogle(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    setDisconnected();
    onClose();
  };

  // Disconnecting Google also removes its calendars and imported meetings,
  // so it is confirmed first — same wording as the calendar screen.
  const handleDisconnect = () => {
    if (integration.id === "google-calendar") setConfirmGoogle(true);
    else void runDisconnect();
  };

  const heading = "פרטי התחברות";

  // ---------- Webhook ----------
  if (integration.setup?.type === "webhook") {
    return (
      <WebhookForm
        integration={integration}
        heading={heading}
        submitting={submitting}
        setSubmitting={setSubmitting}
        error={error}
        setError={setError}
        onConnected={(cfg) => {
          setConnected(cfg);
          onClose();
        }}
        onDisconnect={handleDisconnect}
      />
    );
  }

  // ---------- OAuth ----------
  if (integration.setup?.type === "oauth") {
    return (
      <>
        <OAuthPane
          integration={integration}
          heading={heading}
          submitting={submitting}
          setSubmitting={setSubmitting}
          error={error}
          setError={setError}
          onConnected={(cfg) => {
            setConnected(cfg);
            onClose();
          }}
          onDisconnect={handleDisconnect}
        />
        <ConfirmDialog
          open={confirmGoogle}
          title="לנתק את חשבון Google?"
          body={
            <>
              יומני Google והאירועים שיובאו מהם יוסרו מ-Label, וגם שליחת
              תפוצות המייל מהכתובת שלך תנותק.
              <br />
              פגישות שנוצרו ב-Label יישארו.
            </>
          }
          confirmLabel="ניתוק"
          tone="danger"
          busy={submitting}
          onConfirm={() => void runDisconnect()}
          onCancel={() => setConfirmGoogle(false)}
        />
      </>
    );
  }

  // ---------- Custom (bespoke per-integration panels) ----------
  if (integration.setup?.type === "custom") {
    // Lee §8 — landing-page lead webhooks get a full management panel.
    if (integration.id === "lead-webhooks") {
      return (
        <LeadWebhooksPanel
          onStateChange={(state) => {
            if (state !== integration.state) {
              onConnectionChange({ ...integration, state });
            }
          }}
        />
      );
    }
    // WhatsApp via WAHA — connect + QR happen right here, no credentials.
    if (integration.id === "whatsapp-waha") {
      return <WahaConnectPanel heading={heading} />;
    }
  }

  // ---------- Manual / fallback ----------
  return (
    <div className="text-right">
      <h4 className="text-[16px] font-bold text-[var(--color-fg)]">{heading}</h4>
      <p className="mt-3 text-[13px] text-[var(--color-fg-muted)]">
        {integration.setup?.type === "manual"
          ? integration.setup.instructions
          : "אינטגרציה זו עדיין לא הוגדרה לחיבור."}
      </p>
    </div>
  );
}

/* ---------------------- Webhook form ---------------------- */

function WebhookForm({
  integration,
  heading,
  submitting,
  setSubmitting,
  error,
  setError,
  onConnected,
  onDisconnect,
}: {
  integration: Integration;
  heading: string;
  submitting: boolean;
  setSubmitting: (v: boolean) => void;
  error: string | null;
  setError: (v: string | null) => void;
  onConnected: (cfg: Record<string, unknown>) => void;
  onDisconnect: () => void;
}) {
  const setup =
    integration.setup?.type === "webhook" ? integration.setup : null;
  const [url, setUrl] = React.useState<string>(
    (integration.config.url as string | undefined) ?? "",
  );
  const isConnected = integration.state === "connected";

  const submit = async () => {
    setError(null);
    if (!url.trim() || !url.startsWith("http")) {
      setError("כתובת ה-Webhook לא תקינה");
      return;
    }
    setSubmitting(true);
    const res = await connectIntegrationAction(
      integration.id,
      { url: url.trim() },
      "connected",
    );
    setSubmitting(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    onConnected({ url: url.trim() });
  };

  return (
    <div className="text-right">
      <h4 className="text-[16px] font-bold text-[var(--color-fg)]">{heading}</h4>

      <div className="mt-3 rounded-xl bg-[var(--color-primary-bg)]/40 px-3 py-2.5 text-[12px] leading-relaxed text-[var(--color-primary-strong)]">
        <span aria-hidden="true" className="me-1">
          ⓘ
        </span>
        יש להזין פרטים אלו בקפידה. ניתן למצוא את המזהים והמפתחות בהגדרות
        המפתחים (Developer Console) של {integration.name}.
      </div>

      <label className="mt-5 block">
        <span className="mb-1.5 block text-[12.5px] font-medium text-[var(--color-fg-muted)]">
          {integration.name} Webhook URL
        </span>
        <input
          dir="ltr"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder={setup?.placeholder ?? "https://…"}
          className="h-11 w-full rounded-xl bg-white px-3 text-[13.5px] text-[var(--color-fg)] outline-none ring-1 ring-[var(--color-border-soft)] placeholder:text-[var(--color-fg-subtle)] focus:ring-1 focus:ring-[var(--color-primary)]"
        />
      </label>

      <button
        type="button"
        onClick={() => void submit()}
        disabled={submitting || !url.trim()}
        aria-busy={submitting || undefined}
        className="relative mt-5 inline-flex h-11 w-full items-center justify-center rounded-2xl bg-[#0F1115] px-6 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        <span className={submitting ? "invisible" : ""}>שמור הגדרות והתחבר</span>
        <ButtonSpinner loading={submitting} />
      </button>

      {error && (
        <p className="mt-2 text-[12.5px] font-medium text-[#FF2056]">
          {error}
        </p>
      )}

      {setup?.helpUrl && (
        <a
          href={setup.helpUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-4 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--color-primary-strong)] hover:underline"
        >
          קרא את המדריך המלא לחיבור ({setup.helpLabel ?? integration.name})
          <ExternalGlyph />
        </a>
      )}

      {isConnected && (
        <button
          type="button"
          onClick={onDisconnect}
          disabled={submitting}
          className="mt-4 block text-[12.5px] font-semibold text-[#FF2056] hover:underline"
        >
          ניתוק האינטגרציה
        </button>
      )}
    </div>
  );
}

/* ---------------------- OAuth pane ---------------------- */

function OAuthPane({
  integration,
  heading,
  submitting,
  setSubmitting,
  error,
  setError,
  onConnected,
  onDisconnect,
}: {
  integration: Integration;
  heading: string;
  submitting: boolean;
  setSubmitting: (v: boolean) => void;
  error: string | null;
  setError: (v: string | null) => void;
  onConnected: (cfg: Record<string, unknown>) => void;
  onDisconnect: () => void;
}) {
  const provider =
    integration.setup?.type === "oauth"
      ? integration.setup.providerLabel
      : integration.name;
  const isConnected = integration.state === "connected";

  // OAuth flow per integration. Known providers redirect to a real
  // OAuth endpoint; unknown or coming-soon integrations show an error.
  const handleConnect = async () => {
    setError(null);
    setSubmitting(true);
    // Facebook Lead Forms — real OAuth via /api/integrations/facebook/connect.
    if (integration.id === "facebook-lead-forms") {
      window.location.assign(
        "/api/integrations/facebook/connect?from=/dashboard/integrations",
      );
      return; // navigation happens; no submit-state to reset
    }
    // Google Calendar — same pattern (route is already in place for
    // the calendar sidebar; integrations page can also kick it off).
    if (integration.id === "google-calendar") {
      window.location.assign(
        "/api/integrations/google-calendar/connect?from=/dashboard/integrations",
      );
      return;
    }
    // Fallback — only wired OAuth providers are supported.
    if (integration.comingSoon) {
      setSubmitting(false);
      setError("אינטגרציה זו עדיין בפיתוח — בקרוב!");
      return;
    }
    setSubmitting(false);
    setError("חיבור לא זמין לאינטגרציה זו. פנה לתמיכה לקבלת עדכון.");
  };

  return (
    <div className="text-right">
      <h4 className="text-[16px] font-bold text-[var(--color-fg)]">{heading}</h4>

      <p className="mt-3 text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
        {integration.id === "google-calendar"
          ? `החיבור מתבצע באמצעות חשבון ${provider} שלך. חיבור אחד מפעיל סנכרון יומן דו-כיווני ושליחת תפוצות מייל מהכתובת שלך.`
          : `החיבור מתבצע באמצעות חשבון ${provider} שלך. אנו נבקש הרשאות קריאה לטפסי הלידים בלבד — שום פרסום או שינוי אינו מותר.`}
      </p>

      <button
        type="button"
        onClick={() => void handleConnect()}
        disabled={submitting}
        aria-busy={submitting || undefined}
        className="relative mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-[#0F1115] px-6 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        <span className={submitting ? "invisible" : ""}>
          {isConnected ? "התחבר מחדש" : `התחבר באמצעות ${provider}`}
        </span>
        <ButtonSpinner loading={submitting} />
      </button>

      {error && (
        <p className="mt-2 text-[12.5px] font-medium text-[#FF2056]">
          {error}
        </p>
      )}

      {/* Facebook-specific post-connect UI: pages list with subscription
          toggles. Only renders for facebook-lead-forms in connected state. */}
      {isConnected && integration.id === "facebook-lead-forms" && (
        <FacebookPagesSection />
      )}

      {isConnected && (
        <button
          type="button"
          onClick={onDisconnect}
          disabled={submitting}
          className="mt-4 block text-[12.5px] font-semibold text-[#FF2056] hover:underline"
        >
          ניתוק האינטגרציה
        </button>
      )}
    </div>
  );
}

/* ---------------------- Facebook pages section ----------------------
 * Renders the list of authorized pages with a toggle for each. The
 * toggle subscribes / unsubscribes the page to the leadgen webhook;
 * once ON, lead form submissions on that page flow into the CRM.
 * Without at least one page subscribed, the integration is connected
 * but inert — so this section is the actual "make it work" surface.
 * -------------------------------------------------------------- */

/** Human phrasing for how soon the FB token expires ("בעוד 3 ימים" / "מחר" /
 *  "היום"). Falls back to a generic "בקרוב" when the date can't be parsed. */
function expiryPhrase(expiresAt?: string): string {
  if (!expiresAt) return "בקרוב";
  const ms = Date.parse(expiresAt);
  if (Number.isNaN(ms)) return "בקרוב";
  const days = Math.ceil((ms - Date.now()) / (24 * 60 * 60 * 1000));
  if (days <= 0) return "היום";
  if (days === 1) return "מחר";
  return `בעוד ${days} ימים`;
}

function FacebookPagesSection() {
  const [status, setStatus] = React.useState<{
    userName?: string;
    expiresAt?: string;
    expired: boolean;
    expiresSoon: boolean;
    pages: Array<{
      pageId: string;
      pageName: string;
      isSubscribed: boolean;
      lastError: string | null;
    }>;
  } | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [webhook, setWebhook] = React.useState<{
    leadgenActive: boolean;
    configured: boolean;
    envReady: boolean;
    callbackUrl: string | null;
  } | null>(null);
  const [configuringWebhook, setConfiguringWebhook] = React.useState(false);
  const [webhookMsg, setWebhookMsg] = React.useState<string | null>(null);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    const mod = await import("@/app/dashboard/integrations/facebook-actions");
    // Re-ask Facebook which pages we may access BEFORE reading status.
    // Reading status alone only replays the cached `facebook_pages` rows, so
    // pages the user just granted (or revoked) on Facebook's side would never
    // appear here — which is exactly what "רענן רשימה" is expected to fix.
    await mod.syncFacebookPagesAction().catch(() => undefined);
    const [s, w] = await Promise.all([
      mod.getFacebookStatusAction(),
      mod.getFacebookWebhookStatusAction().catch(() => null),
    ]);
    setStatus({
      userName: s.userName,
      expiresAt: s.expiresAt,
      expired: s.expired,
      expiresSoon: s.expiresSoon,
      pages: s.pages,
    });
    if (w) {
      setWebhook({
        leadgenActive: w.status.leadgenActive,
        configured: w.status.configured,
        envReady: w.status.envReady,
        callbackUrl: w.callbackUrl,
      });
    }
    setLoading(false);
  }, []);

  const configureWebhook = async () => {
    setConfiguringWebhook(true);
    setWebhookMsg(null);
    const mod = await import("@/app/dashboard/integrations/facebook-actions");
    const res = await mod.configureFacebookWebhookAction();
    if (res.error) {
      setWebhookMsg(res.error);
    } else {
      setWebhookMsg("ה-Webhook הוגדר בהצלחה — לידים חדשים ייקלטו אוטומטית.");
      await refresh();
    }
    setConfiguringWebhook(false);
  };

  const reconnect = () =>
    window.location.assign(
      "/api/integrations/facebook/connect?from=/dashboard/integrations",
    );

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const toggle = async (pageId: string, subscribe: boolean) => {
    setBusy(pageId);
    const mod = await import("@/app/dashboard/integrations/facebook-actions");
    await mod.toggleFacebookPageSubscriptionAction({ pageId, subscribe });
    await refresh();
    setBusy(null);
  };

  return (
    <div className="mt-6 rounded-2xl border border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]/40 p-4 text-right">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => void refresh()}
          className="text-[11.5px] font-semibold text-[var(--color-primary-strong)] hover:underline"
        >
          רענן רשימה
        </button>
        <div>
          <p className="text-[13px] font-bold text-[var(--color-fg)]">
            עמודי פייסבוק
          </p>
          {status?.userName && (
            <p className="mt-0.5 text-[11.5px] text-[var(--color-fg-muted)]">
              מחובר כ-{status.userName}
            </p>
          )}
        </div>
      </div>
      <p className="mt-2 text-[12px] leading-relaxed text-[var(--color-fg-muted)]">
        הפעל מעקב על העמודים שלך כדי שטפסי הלידים יקלטו אוטומטית כפניות חדשות
        ב-CRM. עמוד שלא מסומן — לא ייקלט.
      </p>

      {/* App-level webhook — the Meta-side plumbing that must exist for
          Facebook to actually deliver leads to us. We surface its status
          and offer one-click registration so the admin doesn't have to
          configure it manually in the Meta App Dashboard. */}
      {!loading && webhook && (
        <div className="mt-3 rounded-xl bg-white p-3 ring-1 ring-[var(--color-border-soft)]">
          <div className="flex items-center justify-between gap-3">
            <span
              className={[
                "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold",
                webhook.leadgenActive
                  ? "bg-[#DCFCE7] text-[#166534]"
                  : "bg-[#FEE2E5] text-[#8A1030]",
              ].join(" ")}
            >
              <span
                className={[
                  "h-1.5 w-1.5 rounded-full",
                  webhook.leadgenActive ? "bg-[#16A34A]" : "bg-[#FF2056]",
                ].join(" ")}
              />
              {webhook.leadgenActive ? "Webhook פעיל" : "Webhook לא מוגדר"}
            </span>
            <p className="text-[12.5px] font-bold text-[var(--color-fg)]">
              קליטת לידים אוטומטית (Webhook)
            </p>
          </div>

          {!webhook.envReady ? (
            <p className="mt-2 text-[12px] leading-relaxed text-[var(--color-fg-muted)]">
              חסרים משתני סביבה (FB_APP_ID / FB_APP_SECRET /
              FB_WEBHOOK_VERIFY_TOKEN / NEXT_PUBLIC_SITE_URL). יש להגדיר אותם
              לפני שניתן לרשום את ה-Webhook.
            </p>
          ) : (
            <>
              {webhook.callbackUrl && (
                <p
                  dir="ltr"
                  className="mt-2 truncate rounded-md bg-[var(--color-bg-soft)] px-2 py-1 text-[11px] text-[var(--color-fg-muted)]"
                  title={webhook.callbackUrl}
                >
                  {webhook.callbackUrl}
                </p>
              )}
              {!webhook.leadgenActive && (
                <p className="mt-2 text-[12px] leading-relaxed text-[var(--color-fg-muted)]">
                  לחיצה על הכפתור תרשום את כתובת ה-Webhook אצל Meta עם ה-Verify
                  Token שלך ותירשם לאירועי leadgen — אין צורך להגדיר ידנית ב-Meta
                  App Dashboard.
                </p>
              )}
              {webhookMsg && (
                <p className="mt-2 text-[12px] leading-relaxed text-[var(--color-primary-strong)]">
                  {webhookMsg}
                </p>
              )}
              <div className="mt-2.5 flex justify-start">
                <button
                  type="button"
                  onClick={() => void configureWebhook()}
                  disabled={configuringWebhook}
                  className="rounded-lg bg-[var(--color-fg)] px-3 py-1.5 text-[12px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {configuringWebhook
                    ? "מגדיר..."
                    : webhook.leadgenActive
                      ? "רשום מחדש את ה-Webhook"
                      : "הגדר Webhook אוטומטית"}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {!loading && status && (status.expired || status.expiresSoon) && (
        <div
          className={[
            "mt-3 flex items-start justify-between gap-3 rounded-xl p-3 ring-1",
            status.expired
              ? "bg-[#FEE2E5] ring-[#FF2056]/30"
              : "bg-[#FEF3C7] ring-[#F59E0B]/40",
          ].join(" ")}
        >
          <button
            type="button"
            onClick={reconnect}
            className="shrink-0 rounded-lg bg-[var(--color-fg)] px-3 py-1.5 text-[12px] font-semibold text-white transition-opacity hover:opacity-90"
          >
            התחבר מחדש
          </button>
          <p
            className={[
              "text-right text-[12px] leading-relaxed",
              status.expired ? "text-[#8A1030]" : "text-[#92400E]",
            ].join(" ")}
          >
            {status.expired
              ? "החיבור לפייסבוק פג — לידים חדשים לא נקלטים. חבר מחדש כדי לחדש את הקליטה."
              : `החיבור לפייסבוק יפוג ${expiryPhrase(status.expiresAt)}. מומלץ להתחבר מחדש כדי למנוע הפסקה בקליטת הלידים.`}
          </p>
        </div>
      )}

      {loading && (
        /* Skeleton page-list — three rows of toggle + label so the
           shape matches the eventual content. */
        <ul className="mt-3 space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <li
              key={i}
              className="flex items-center justify-between gap-3 rounded-xl bg-white p-3 ring-1 ring-[var(--color-border-soft)]"
            >
              <Skeleton variant="rect" width={44} height={24} />
              <div className="min-w-0 flex-1 text-right">
                <Skeleton width="60%" height={12} className="mb-2" />
                <Skeleton width="40%" height={10} />
              </div>
            </li>
          ))}
        </ul>
      )}

      {!loading && status?.pages.length === 0 && (
        <p className="mt-3 rounded-xl bg-white p-3 text-[12.5px] text-[var(--color-fg-muted)] ring-1 ring-[var(--color-border-soft)]">
          לא נמצאו עמודים עם הרשאת ניהול בחשבון. צריך להיות מנהל של עמוד עסקי
          לפחות אחד עם טופס לידים.
        </p>
      )}

      {!loading && status && status.pages.length > 0 && (
        <ul className="mt-3 space-y-2">
          {status.pages.map((p) => (
            <li
              key={p.pageId}
              className="rounded-xl bg-white p-3 ring-1 ring-[var(--color-border-soft)]"
            >
              <div className="flex items-center justify-between gap-3">
                {/* dir="ltr" is deliberate. The knob is positioned with
                    translate-x, which is PHYSICAL (always rightwards), but the
                    flex container inherits the page's RTL direction and lays
                    the knob out from the right edge — so the translate pushed
                    it clean outside the track. Pinning the control to LTR makes
                    the two agree, and a switch reads the same either way. */}
                <button
                  type="button"
                  role="switch"
                  dir="ltr"
                  aria-checked={p.isSubscribed}
                  // QA BUG-012 — the switch had no accessible name at all.
                  aria-label={`קבלת לידים מהעמוד ${p.pageName}`}
                  disabled={busy === p.pageId}
                  onClick={() => void toggle(p.pageId, !p.isSubscribed)}
                  className={[
                    "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50",
                    p.isSubscribed
                      ? "bg-[#12B76A]"
                      : "bg-[var(--color-border)]",
                  ].join(" ")}
                >
                  <span
                    aria-hidden="true"
                    className={[
                      "inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform",
                      p.isSubscribed ? "translate-x-[22px]" : "translate-x-0.5",
                    ].join(" ")}
                  />
                </button>
                <div className="min-w-0 flex-1 text-right">
                  <p className="truncate text-[13px] font-semibold text-[var(--color-fg)]">
                    {p.pageName}
                  </p>
                  {p.lastError && (
                    <p className="mt-0.5 truncate text-[11px] text-[#FF2056]">
                      שגיאה אחרונה: {p.lastError}
                    </p>
                  )}
                  {!p.lastError && (
                    <p className="mt-0.5 text-[11px] text-[var(--color-fg-muted)]">
                      {p.isSubscribed
                        ? "פעיל — לידים נקלטים אוטומטית"
                        : "לא פעיל"}
                    </p>
                  )}
                </div>
              </div>
              {p.isSubscribed && (
                <>
                  <FacebookFormPicker pageId={p.pageId} />
                  {/* Import is scoped by the form selection above, so it
                      follows it — pick the forms, then pull their history. */}
                  <FacebookLeadImport pageId={p.pageId} />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------------------- Facebook form picker ----------------------
 * Per-SUBSCRIBED-page expander that lets the user choose WHICH lead
 * forms sync into the CRM (§10 "Lead Forms"). Semantics mirror the
 * `facebook_pages.selected_form_ids` column:
 *   null  → ALL forms sync (legacy default, master checkbox checked)
 *   array → only the listed form ids sync (empty array = none)
 * Forms are lazy-loaded from Graph only when the expander first opens.
 * -------------------------------------------------------------- */

function FacebookFormPicker({ pageId }: { pageId: string }) {
  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [forms, setForms] = React.useState<
    Array<{ id: string; name: string; status?: string }>
  >([]);
  // null = "all forms" (matches the DB semantics 1:1).
  const [selected, setSelected] = React.useState<string[] | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [dirty, setDirty] = React.useState(false);
  const [saved, setSaved] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    const mod = await import("@/app/dashboard/integrations/facebook-actions");
    const res = await mod.listPageFormsAction(pageId);
    if (res.error || !res.forms) {
      setError(res.error ?? "טעינת הטפסים נכשלה");
    } else {
      setForms(res.forms);
      setSelected(res.selectedFormIds ?? null);
      setLoaded(true);
    }
    setLoading(false);
  }, [pageId]);

  const toggleOpen = () => {
    const next = !open;
    setOpen(next);
    if (next && !loaded && !loading) void load();
  };

  const allChecked = selected === null;
  const isChecked = (id: string) =>
    selected === null || selected.includes(id);

  const markDirty = () => {
    setDirty(true);
    setSaved(false);
  };

  const toggleAll = () => {
    markDirty();
    // Unchecking the master keeps every form individually checked so the
    // user can then uncheck specific ones (instead of starting from zero).
    setSelected(allChecked ? forms.map((f) => f.id) : null);
  };

  const toggleOne = (id: string) => {
    markDirty();
    setSelected((prev) => {
      const base = prev === null ? forms.map((f) => f.id) : prev;
      return base.includes(id)
        ? base.filter((x) => x !== id)
        : [...base, id];
    });
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    const mod = await import("@/app/dashboard/integrations/facebook-actions");
    const res = await mod.savePageFormSelectionAction({
      pageId,
      formIds: selected,
    });
    if (res.error) {
      setError(res.error);
    } else {
      setDirty(false);
      setSaved(true);
    }
    setSaving(false);
  };

  return (
    <div className="mt-2 border-t border-[var(--color-border-soft)] pt-2">
      <button
        type="button"
        onClick={toggleOpen}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--color-primary-strong)] hover:underline"
      >
        <span
          aria-hidden="true"
          className={[
            "inline-block text-[9px] transition-transform",
            open ? "rotate-90" : "",
          ].join(" ")}
        >
          ◀
        </span>
        בחירת טפסים
      </button>

      {open && (
        <div className="mt-2">
          {loading && (
            <p className="text-[11.5px] text-[var(--color-fg-muted)]">
              טוען טפסים...
            </p>
          )}

          {error && (
            <p className="text-[11.5px] font-medium text-[#FF2056]">
              {error}
            </p>
          )}

          {!loading && loaded && forms.length === 0 && (
            <p className="text-[11.5px] text-[var(--color-fg-muted)]">
              לא נמצאו טפסי לידים לעמוד זה.
            </p>
          )}

          {!loading && loaded && forms.length > 0 && (
            <>
              <label className="flex cursor-pointer items-center justify-end gap-2 rounded-lg px-1 py-1 text-[12px] font-semibold text-[var(--color-fg)] hover:bg-[var(--color-bg-soft)]">
                <span>כל הטפסים</span>
                <input
                  type="checkbox"
                  checked={allChecked}
                  onChange={toggleAll}
                  className="h-3.5 w-3.5 accent-[var(--color-primary)]"
                />
              </label>
              <ul className="mt-0.5 max-h-40 space-y-0.5 overflow-y-auto">
                {forms.map((f) => (
                  <li key={f.id}>
                    <label className="flex cursor-pointer items-center justify-end gap-2 rounded-lg px-1 py-1 text-[12px] text-[var(--color-fg)] hover:bg-[var(--color-bg-soft)]">
                      <span className="min-w-0 flex-1 truncate text-right">
                        {f.name}
                        {f.status && f.status !== "ACTIVE" && (
                          <span className="ms-1.5 text-[10.5px] text-[var(--color-fg-subtle)]">
                            ({f.status})
                          </span>
                        )}
                      </span>
                      <input
                        type="checkbox"
                        checked={isChecked(f.id)}
                        onChange={() => toggleOne(f.id)}
                        className="h-3.5 w-3.5 shrink-0 accent-[var(--color-primary)]"
                      />
                    </label>
                  </li>
                ))}
              </ul>
              <div className="mt-2 flex items-center justify-between gap-2">
                {saved && !dirty ? (
                  <span className="text-[11.5px] font-medium text-[var(--color-primary-strong)]">
                    הבחירה נשמרה
                  </span>
                ) : (
                  <span className="text-[11px] text-[var(--color-fg-muted)]">
                    {allChecked
                      ? "כל הטפסים ייקלטו"
                      : `${selected?.length ?? 0} טפסים נבחרו`}
                  </span>
                )}
                {/* Enabled even when nothing changed. It used to be gated on
                    `dirty`, which meant that on first open — where the default
                    is already "all forms" and there is nothing to change — the
                    primary button sat greyed out and read as broken. The write
                    is an idempotent update, so a redundant save costs nothing
                    and confirming the current selection is a legitimate action. */}
                <button
                  type="button"
                  onClick={() => void save()}
                  disabled={saving}
                  className="rounded-lg bg-[var(--color-fg)] px-3 py-1 text-[11.5px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {saving ? "שומר..." : "שמור בחירה"}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------------------- Facebook lead import ----------------------
 * Per-SUBSCRIBED-page recovery control.
 *
 * Meta never replays leadgen webhooks, so a lead submitted BEFORE the
 * page was switched on here — or missed while the receiver was down —
 * can only be recovered by pulling it back out of the Graph API. This
 * is that pull.
 *
 * Safe to press repeatedly: the importer keys on `facebook_leads`
 * (workspace_user_id, leadgen_id) and skips anything already present,
 * so a re-run reports "already in the CRM" rather than duplicating a
 * contact. The result deliberately separates newly-imported from
 * already-present, so a run that finds nothing new reads as success
 * rather than as a failure.
 * -------------------------------------------------------------- */

/** Meta retains lead data for 90 days; anything older is unfetchable,
 *  so a longer window would only promise what we can't deliver. */
const IMPORT_RANGES = [
  { days: 7, label: "7 ימים" },
  { days: 30, label: "30 יום" },
  { days: 90, label: "90 יום" },
] as const;

type ImportResult = {
  scanned: number;
  imported: number;
  alreadyImported: number;
  failed: number;
  forms: number;
  warnings: string[];
};

function FacebookLeadImport({ pageId }: { pageId: string }) {
  const [open, setOpen] = React.useState(false);
  const [days, setDays] = React.useState<number>(30);
  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<ImportResult | null>(null);

  const run = async () => {
    setRunning(true);
    setError(null);
    setResult(null);
    const mod = await import("@/app/dashboard/integrations/facebook-actions");
    try {
      const res = await mod.importFacebookLeadsAction({
        pageId,
        sinceDays: days,
      });
      if (res.error) {
        setError(res.error);
      } else {
        setResult({
          scanned: res.scanned ?? 0,
          imported: res.imported ?? 0,
          alreadyImported: res.alreadyImported ?? 0,
          failed: res.failed ?? 0,
          forms: res.forms ?? 0,
          warnings: res.warnings ?? [],
        });
      }
    } catch {
      setError("הייבוא נכשל. נסה שוב.");
    }
    setRunning(false);
  };

  return (
    <div className="mt-2 border-t border-[var(--color-border-soft)] pt-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--color-primary-strong)] hover:underline"
      >
        <span
          aria-hidden="true"
          className={[
            "inline-block text-[9px] transition-transform",
            open ? "rotate-90" : "",
          ].join(" ")}
        >
          ◀
        </span>
        ייבוא לידים קודמים
      </button>

      {open && (
        <div className="mt-2">
          <p className="text-[11.5px] leading-relaxed text-[var(--color-fg-muted)]">
            פייסבוק שולח רק לידים שנוצרו אחרי הפעלת המעקב. כאן אפשר למשוך לידים
            קיימים מהטפסים שנבחרו. אפשר להריץ שוב בלי חשש — לידים שכבר נקלטו לא
            ייווצרו פעמיים.
          </p>

          <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
            {/* Unlike the form-selection save next door, this fires several
                Graph round trips — so it carries a spinner, matching the
                other genuinely-slow submits in this dialog. */}
            <button
              type="button"
              onClick={() => void run()}
              disabled={running}
              aria-busy={running || undefined}
              className="relative rounded-lg bg-[var(--color-fg)] px-3 py-1 text-[11.5px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              <span className={running ? "invisible" : ""}>ייבא לידים</span>
              <ButtonSpinner loading={running} />
            </button>
            {/* dir="ltr" on the group only: the range reads as a physical
                left-to-right progression (7 → 90), while its labels stay RTL. */}
            <div
              dir="ltr"
              role="group"
              aria-label="טווח זמן לייבוא"
              className="inline-flex overflow-hidden rounded-lg ring-1 ring-[var(--color-border-soft)]"
            >
              {IMPORT_RANGES.map((r) => (
                <button
                  key={r.days}
                  type="button"
                  aria-pressed={days === r.days}
                  disabled={running}
                  onClick={() => setDays(r.days)}
                  className={[
                    "px-2.5 py-1 text-[11.5px] font-semibold transition-colors disabled:opacity-50",
                    days === r.days
                      ? "bg-[var(--color-fg)] text-white"
                      : "bg-white text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]",
                  ].join(" ")}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          {running && (
            <p className="mt-2 text-[11.5px] text-[var(--color-fg-muted)]">
              סורק את הטפסים בפייסבוק — זה עשוי לקחת מספר שניות.
            </p>
          )}

          {error && (
            <p className="mt-2 text-[11.5px] font-medium text-[#FF2056]">
              {error}
            </p>
          )}

          {result && (
            <div className="mt-2 rounded-lg bg-[var(--color-bg-soft)] p-2.5">
              {result.scanned === 0 ? (
                <p className="text-[11.5px] text-[var(--color-fg-muted)]">
                  לא נמצאו לידים בטווח שנבחר.
                </p>
              ) : (
                <>
                  <p className="text-[12px] font-semibold text-[var(--color-fg)]">
                    {result.imported > 0
                      ? `יובאו ${result.imported} לידים חדשים`
                      : "כל הלידים בטווח כבר נמצאים ב-CRM"}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--color-fg-muted)]">
                    נסרקו {result.scanned} לידים ב-{result.forms} טפסים
                    {result.alreadyImported > 0 &&
                      ` · ${result.alreadyImported} כבר היו קיימים`}
                  </p>
                  {result.failed > 0 && (
                    <p className="mt-0.5 text-[11px] font-medium text-[#FF2056]">
                      {result.failed} לידים לא נקלטו — בדוק את הגדרות הסטטוסים
                      של הצוות ונסה שוב.
                    </p>
                  )}
                  {result.imported > 0 && (
                    <Link
                      href="/dashboard/contacts"
                      className="mt-1.5 inline-block text-[11.5px] font-semibold text-[var(--color-primary-strong)] hover:underline"
                    >
                      מעבר לאנשי הקשר
                    </Link>
                  )}
                </>
              )}
              {result.warnings.length > 0 && (
                <ul className="mt-1.5 space-y-0.5 border-t border-[var(--color-border-soft)] pt-1.5">
                  {result.warnings.map((w, i) => (
                    <li
                      key={i}
                      className="text-[10.5px] text-[var(--color-fg-subtle)]"
                    >
                      {w}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------------------- Glyphs ---------------------- */

function XGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

function VerifiedGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m8.5 12.5 2.5 2.5 4.5-5.5" />
    </svg>
  );
}

function BoltGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M13 2 3 14h7l-1 8 10-12h-7l1-8z" />
    </svg>
  );
}

function ExternalGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <path d="M15 3h6v6M10 14 21 3" />
    </svg>
  );
}
