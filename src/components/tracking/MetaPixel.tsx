"use client";

/**
 * Meta Pixel base loader. Injects the pixel SDK and fires the initial PageView
 * (the brief's "Landing page view") after hydration, without blocking paint —
 * the same non-blocking approach as the GTM loader in the root layout.
 *
 * Events fired before this script ran are buffered by `trackMeta` and replayed
 * right after `init` (see lib/tracking/meta/client).
 *
 * Rendered only when NEXT_PUBLIC_META_PIXEL_ID is set (see layout.tsx), so
 * staging/dev stay silent.
 */

import Script from "next/script";
import { META_PIXEL_ID } from "@/lib/tracking/meta/config";

export function MetaPixel() {
  if (!META_PIXEL_ID) return null;
  return (
    <>
      <Script id="meta-pixel" strategy="afterInteractive">
        {`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;
n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,
document,'script','https://connect.facebook.net/en_US/fbevents.js');
fbq('init','${META_PIXEL_ID}');
fbq('track','PageView');
(window.__metaPending||[]).forEach(function(a){fbq.apply(null,a)});
window.__metaPending=[];`}
      </Script>
      <noscript>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          height="1"
          width="1"
          style={{ display: "none" }}
          alt=""
          src={`https://www.facebook.com/tr?id=${META_PIXEL_ID}&ev=PageView&noscript=1`}
        />
      </noscript>
    </>
  );
}
