import { notFound } from "next/navigation";
import { WhatsAppView } from "@/components/dashboard/WhatsAppView";

/**
 * Feature flag — set `NEXT_PUBLIC_ENABLE_WHATSAPP=1` in the env to
 * make the route render its scaffold. Without it the route 404s,
 * which matches the sidebar (the nav entry is also commented out).
 *
 * When a backend is picked (Baileys / managed platform), set the
 * env var AND uncomment the sidebar entry in `Sidebar.tsx`.
 */
const WHATSAPP_ENABLED = process.env.NEXT_PUBLIC_ENABLE_WHATSAPP === "1";

/**
 * Spec 8 / 10.1 — WhatsApp module.
 *
 * Client vision (per voice message):
 *   - "WhatsApp Web inside the system, on the menu"
 *   - "I want a few people from the team [me, Lee, Oz] to access the
 *      same WhatsApp like multi-user access from the same account"
 *   - "If WhatsApp not connected: Display connection onboarding flow"
 *
 * Hard technical reality (documented inline in the view):
 *   1. `web.whatsapp.com` sends `X-Frame-Options: DENY` + a strict
 *      `Content-Security-Policy: frame-ancestors 'none'`. You CANNOT
 *      iframe it. Period. Any attempt loads as a blank frame.
 *   2. WhatsApp Web binds to ONE device per QR session. "Multi-user
 *      access from the same account" requires either:
 *      a) A custom WhatsApp Web reverse-implementation (Baileys,
 *         whatsapp-web.js) running server-side, broadcasting messages
 *         to multiple users — heavy infra, breaches WhatsApp ToS.
 *      b) WhatsApp Business API with shared inbox via a SaaS like
 *         Wati / Respond.io / 360dialog — client said NO to WhatsApp
 *         API explicitly.
 *      c) A managed 3rd-party multi-user platform (e.g. Trengo).
 *
 * This page implements the onboarding-flow scaffold — pairing UI,
 * connection status, planned multi-user architecture — and surfaces
 * the realistic options so the team can pick a path. The "real"
 * embedded WhatsApp Web isn't shippable without the backend choice
 * above being made first.
 */
export default function WhatsAppPage() {
  if (!WHATSAPP_ENABLED) notFound();
  return <WhatsAppView />;
}
