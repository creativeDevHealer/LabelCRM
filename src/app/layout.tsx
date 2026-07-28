import type { Metadata } from "next";
import localFont from "next/font/local";
import { GoogleTagManager } from "@next/third-parties/google";
import "./globals.css";
import { NoImageDrag } from "@/components/NoImageDrag";
import { MetaPixel } from "@/components/tracking/MetaPixel";
import { MetaFunnelFlags } from "@/components/tracking/MetaFunnelFlags";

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
  title: "Label — CRM",
  description: "Label CRM platform",
  icons: {
    // SVG for modern browsers; the existing favicon.ico stays as the fallback
    // for those that don't support SVG favicons (mainly older Safari).
    icon: [
      { url: "/assets/logo-symbol.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "any" },
    ],
  },
  verification: {
    // Meta Business Manager domain verification (client-provided token).
    // Renders <meta name="facebook-domain-verification" ...> into <head> on
    // every page, the home page included — which is what Meta crawls.
    other: {
      "facebook-domain-verification": "nj1m16veos4xhexo1b17q4pqwsr7qx",
    },
  },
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
      {/* Renders the GTM loader script AND the <noscript> iframe fallback
          (the two snippets from the client's brief) in the Next-sanctioned
          way — after hydration, without blocking first paint. */}
      {GTM_ID && <GoogleTagManager gtmId={GTM_ID} />}
      {/* Meta Pixel base loader + PageView. Self-gates on
          NEXT_PUBLIC_META_PIXEL_ID, so it's inert until configured. */}
      <MetaPixel />
      <body className="min-h-full" suppressHydrationWarning>
        <NoImageDrag />
        {/* Fires CompleteRegistration once after the OTP verify redirect. */}
        <MetaFunnelFlags />
        {children}
      </body>
    </html>
  );
}
