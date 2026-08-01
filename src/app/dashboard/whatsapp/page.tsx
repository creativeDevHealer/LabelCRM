import { WhatsAppView } from "@/components/dashboard/WhatsAppView";

/**
 * Spec 8 / 10.1 — WhatsApp module.
 *
 * The route was feature-flagged off while the backend was undecided. WAHA is
 * now that backend (docs/waha-setup.md), so the page renders the real inbox:
 * conversations persisted by the WAHA webhook, with replies sent through the
 * same provider the broadcast worker uses.
 *
 * On the client's original ask for "WhatsApp Web inside the system": embedding
 * web.whatsapp.com remains impossible — it serves `X-Frame-Options: DENY` and
 * `frame-ancestors 'none'`. We render our own inbox over the WAHA session
 * instead, which also satisfies the harder half of the request (several team
 * members sharing one number) because the conversation rows are team-scoped
 * rather than bound to a single linked device.
 *
 * The view self-gates: with no connected session it shows the QR connect panel
 * rather than an empty inbox, so the route is safe to reach at any time.
 */
export default function WhatsAppPage() {
  return <WhatsAppView />;
}
