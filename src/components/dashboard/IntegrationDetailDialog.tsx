"use client";

import * as React from "react";
import {
  connectIntegrationAction,
  disconnectIntegrationAction,
} from "@/app/dashboard/integrations/actions";
import type { Integration } from "@/lib/db/integrations-catalog";
import { BrandIcon } from "@/components/dashboard/IntegrationBrandIcons";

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
        className="dialog-anim-card relative w-full max-w-[860px] overflow-hidden rounded-3xl bg-white p-8 shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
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

        <div className="grid grid-cols-2 gap-6">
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
          <div className="rounded-3xl bg-[var(--color-bg-soft)]/60 p-6">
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

  const handleDisconnect = async () => {
    setSubmitting(true);
    const res = await disconnectIntegrationAction(integration.id);
    setSubmitting(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    setDisconnected();
    onClose();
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
    );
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
        className="mt-5 inline-flex h-11 w-full items-center justify-center rounded-2xl bg-[#0F1115] px-6 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {submitting ? "שומר…" : "שמור הגדרות והתחבר"}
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

  // Placeholder OAuth flow — a real Facebook Lead Forms hookup would
  // redirect to the Facebook OAuth endpoint with the right scopes and
  // round-trip back to a callback that exchanges code → token. For now
  // we mark the integration as connected with a stub config so the rest
  // of the UI/data flow can be wired today; swap this for the real
  // redirect when the FB app credentials are provisioned.
  const handleConnect = async () => {
    setError(null);
    setSubmitting(true);
    const res = await connectIntegrationAction(
      integration.id,
      { provider, oauthConnectedAt: new Date().toISOString() },
      "connected",
    );
    setSubmitting(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    onConnected({ provider });
  };

  return (
    <div className="text-right">
      <h4 className="text-[16px] font-bold text-[var(--color-fg)]">{heading}</h4>

      <p className="mt-3 text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
        החיבור מתבצע באמצעות חשבון {provider} שלך. אנו נבקש הרשאות
        קריאה לטפסי הלידים בלבד — שום פרסום או שינוי אינו מותר.
      </p>

      <button
        type="button"
        onClick={() => void handleConnect()}
        disabled={submitting}
        className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-[#0F1115] px-6 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {submitting
          ? "מתחבר…"
          : isConnected
            ? "התחבר מחדש"
            : `התחבר באמצעות ${provider}`}
      </button>

      {error && (
        <p className="mt-2 text-[12.5px] font-medium text-[#FF2056]">
          {error}
        </p>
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
