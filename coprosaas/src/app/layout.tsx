import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import Script from "next/script";
import { SpeedInsights } from "@vercel/speed-insights/next";
import GoogleAnalytics from "@/components/GoogleAnalytics";
import CookieBanner from "@/components/CookieBanner";
import "./globals.css";

const geist = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
  preload: true,
  display: 'swap',
});

const APP_URL = "https://www.mon-syndic-benevole.fr";
const TITLE   = "Logiciel syndic bénévole | Mon Syndic Bénévole";
const DESC    = "Logiciel pour syndic bénévole : gérez appels de fonds, charges, AG, documents et incidents simplement. Essai gratuit 14 jours. Dès 360 €/an.";

// Les pages statiques sont régénérées au plus toutes les heures : sans cela, ce qui dépend
// de la date (l'année du copyright) resterait figé jusqu'au prochain déploiement.
export const revalidate = 3600;

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export const metadata: Metadata = {
  metadataBase: new URL(APP_URL),

  icons: {
    icon: [
      { url: '/favicon.svg', type: 'image/svg+xml' },
    ],
    shortcut: '/favicon.svg',
    // apple-touch-icon généré via app/apple-icon.tsx (180×180, PNG)
  },

  title: {
    default: TITLE,
    template: "%s | Mon Syndic Bénévole",
  },
  description: DESC,

  keywords: [
    "syndic bénévole",
    "gestion copropriété",
    "logiciel syndic",
    "logiciel gestion copropriété",
    "logiciel syndic bénévole",
    "assemblée générale copropriété",
    "appel de fonds",
    "charges copropriété",
    "PV assemblée générale",
    "convocation AG",
    "tantièmes",
    "copropriété logiciel",
    "syndic non professionnel",
    "gestion copropriété sans syndic professionnel",
    "petite copropriété",
    "fonds de travaux ALUR",
    "loi ALUR copropriété",
    "répartition charges copropriété",
    "incidents copropriété",
    "documents copropriété",
  ],

  authors: [{ name: "Mon Syndic Bénévole", url: APP_URL }],
  creator: "Mon Syndic Bénévole",
  publisher: "Mon Syndic Bénévole",

  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large" },
  },

  openGraph: {
    type: "website",
    locale: "fr_FR",
    url: APP_URL,
    siteName: "Mon Syndic Bénévole",
    title: TITLE,
    description: DESC,
    images: [
      {
        url: "/opengraph-image",
        width: 1200,
        height: 630,
        alt: "Mon Syndic Bénévole — Logiciel de gestion de copropriété",
      },
    ],
  },

  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESC,
    images: ["/opengraph-image"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const gaId = process.env.NEXT_PUBLIC_GA_ID;
  const gtmId = process.env.NEXT_PUBLIC_GTM_ID;
  const hasGoogleTagging = Boolean(gtmId || gaId);

  return (
    <html lang="fr">
      <head>
        <link rel="dns-prefetch" href="https://js.stripe.com" />
      </head>
      <body className={`${geist.variable} ${geist.className} antialiased overflow-x-hidden`}>
        {children}
        {hasGoogleTagging && (
          <>
            {/* Consent Mode par défaut (sans requête réseau). GTM / gtag.js ne sont chargés
                qu'après consentement, par loadGoogleTagging() dans src/lib/gtag.ts. */}
            <Script id="gtag-consent" strategy="beforeInteractive">
              {`
                window.dataLayer = window.dataLayer || [];
                window.gtag = function gtag(){window.dataLayer.push(arguments);};
                gtag('consent', 'default', {
                  analytics_storage: 'denied',
                  ad_storage: 'denied',
                  ad_user_data: 'denied',
                  ad_personalization: 'denied',
                  functionality_storage: 'granted',
                  security_storage: 'granted'
                });
                gtag('set', 'ads_data_redaction', true);
                gtag('set', 'url_passthrough', false);
                try {
                  var raw = localStorage.getItem('cookie_consent');
                  var prefs = null;
                  if (raw === 'accepted') {
                    prefs = { analytics: true, ads: true };
                  } else if (raw && raw !== 'refused') {
                    var stored = JSON.parse(raw);
                    if (stored && stored.timestamp && Date.now() - stored.timestamp <= 13 * 30 * 24 * 60 * 60 * 1000) {
                      prefs = stored.value === 'accepted' ? { analytics: true, ads: true } : (stored.preferences || null);
                    }
                  }
                  if (prefs) {
                    var ads = prefs.ads ? 'granted' : 'denied';
                    gtag('consent', 'update', {
                      analytics_storage: prefs.analytics ? 'granted' : 'denied',
                      ad_storage: ads,
                      ad_user_data: ads,
                      ad_personalization: ads
                    });
                  }
                } catch (e) {}
              `}
            </Script>
            <GoogleAnalytics />
          </>
        )}
        <CookieBanner />
        <SpeedInsights />
      </body>
    </html>
  );
}
