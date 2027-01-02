import type { Metadata } from "next";
import "./globals.css";
import { SITE_URL } from "@/lib/site";

const DESCRIPTION =
  "A provenance-first API over a multi-source cultural graph of India. Every result cites its independent sources, with a corroboration score and the date of its most recent source.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Khoj — cultural data API for India",
  description: DESCRIPTION,
  openGraph: {
    type: "website",
    siteName: "Khoj",
    title: "Khoj — India's places & living culture, with receipts",
    description: DESCRIPTION,
    url: "/",
    locale: "en_IN",
  },
  twitter: { card: "summary_large_image", title: "Khoj — India's places & living culture, with receipts", description: DESCRIPTION },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {/* SVG displacement filter powering the liquid-glass refraction */}
        <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden>
          <filter id="liquid-glass-filter">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.006 0.012"
              numOctaves={2}
              seed={7}
              result="noise"
            />
            <feGaussianBlur in="noise" stdDeviation="1.2" result="blurred" />
            <feDisplacementMap
              in="SourceGraphic"
              in2="blurred"
              scale="26"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </svg>
        {children}
      </body>
    </html>
  );
}
