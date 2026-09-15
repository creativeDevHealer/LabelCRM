import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { GoogleTagManager } from "@next/third-parties/google";
import "./globals.css";
import { NoImageDrag } from "@/components/NoImageDrag";
import { AccessibilityWidget } from "@/components/AccessibilityWidget";
import { MetaPixel } from "@/components/tracking/MetaPixel";
import { MetaFunnelFlags } from "@/components/tracking/MetaFunnelFlags";
import { LandingAttribution } from "@/components/tracking/LandingAttribution";

// Google Tag Manager container (client marketing setup). Configurable so
// staging/dev can run without firing tags; unset = GTM not rendered.
const GTM_ID = process.env.NEXT_PUBLIC_GTM_ID;

const talent = localFont({
  src: [
    {
      path: "../../public/fonts/TalentFS/TalentFS-Light.ttf",
      weight: "300",
      style: "normal",
    },
    {
      path: "../../public/fonts/TalentFS/TalentFS-Regular.ttf",
      weight: "400",
      style: "normal",
    },
  ],
  variable: "--font-talent",
  display: "swap",
});

export const metadata: Metadata = {
  // The product name is "Label" — plain, with no qualifier. It must match the
  // name registered on the Google OAuth consent screen exactly: Google's
  // verification review rejects a homepage whose <title> brands the app
  // differently from the consent screen ("Label — CRM" read as a different
  // product). For the same reason the description below never pairs "Label"
  // with a qualifier that could be mistaken for part of the name.
  // Child routes that set their own `title` (the legal pages) still override
  // this — they already brand themselves "... | Label".
  title: "Label",
  // Wording supplied by the client for the Google OAuth verification review.
  description: "Label - מערכת חכמה לניהול העסק",
  // No `icons` block: the icons come from the app-router file conventions —
  // app/favicon.ico (16/32/48), app/icon.svg (crisp at any size) and
  // app/apple-icon.png (180px, white ground — iOS paints transparency black).
  // Next injects the <link> tags itself; declaring them here as well would
  // emit duplicates. All three are generated from public/assets/logo-symbol.svg.
  verification: {
    // Meta Business Manager domain verification (client-provided token).
    // Renders <meta name="facebook-domain-verification" ...> into <head> on
    // every page, the home page included — which is what Meta crawls.
    other: {
      "facebook-domain-verification": "nj1m16veos4xhexo1b17q4pqwsr7qx",
    },
  },
};

// Spec 8 §22 — `viewport-fit=cover` is what makes iOS report real
// env(safe-area-inset-*) values; without it they are always 0, so every sheet
// and bar that pads with them still sat under the home indicator. Cover also
// lets the page paint under the notch, which is why globals.css pads <body>
// left/right and every fixed layer floors its own offsets with the insets.
// width / initialScale restate Next's defaults — declaring `viewport` must not
// drop them. Must live in a Server Component (this layout), not in metadata.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    // suppressHydrationWarning silences the diff caused by browser
    // translation extensions (e.g. Google Translate adds a `translated-ltr`
    // class and flips `lang` on <html> before React hydrates). The warning
    // only applies to the element it sits on — actual mismatches inside the
    // tree still surface.
    <html
      lang="he"
      dir="rtl"
      className={`${talent.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      {/* Renders the GTM loader script in the Next-sanctioned way — after
          hydration, without blocking first paint. */}
      {GTM_ID && <GoogleTagManager gtmId={GTM_ID} />}
      <body className="min-h-full" suppressHydrationWarning>
        {/* Meta Pixel base loader + PageView. Self-gates on
            NEXT_PUBLIC_META_PIXEL_ID, so it's inert until configured. Lives
            inside <body> because it renders the pixel's <noscript> fallback
            <img>, and a <noscript> may only appear within the document —
            between <html> and <body> React refuses to render it. */}
        <MetaPixel />
        {/* Stashes the landing URL + UTMs in a cookie so checkout can still
            attribute the visit several pages later. */}
        <LandingAttribution />
        <NoImageDrag />
        {/* Fires CompleteRegistration once after the OTP verify redirect. */}
        <MetaFunnelFlags />
        {children}
        {/* Last in <body>, per the vendor's install instructions. */}
        <AccessibilityWidget />
      </body>
    </html>
  );
}
