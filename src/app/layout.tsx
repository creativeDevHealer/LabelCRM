import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { NoImageDrag } from "@/components/NoImageDrag";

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
      <body className="min-h-full" suppressHydrationWarning>
        <NoImageDrag />
        {children}
      </body>
    </html>
  );
}
