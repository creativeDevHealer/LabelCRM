import type { Metadata } from "next";
import localFont from "next/font/local";
import { GoogleTagManager } from "@next/third-parties/google";
import "./globals.css";
import { NoImageDrag } from "@/components/NoImageDrag";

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
      <body className="min-h-full" suppressHydrationWarning>
        <NoImageDrag />
        {children}
      </body>
    </html>
  );
}
