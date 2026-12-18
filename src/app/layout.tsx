import './globals.css';
import React from 'react';
import type { Metadata } from 'next';
import { Navigation } from '@/components/Navigation';
import { AuthProvider } from '@/hooks/useAuth';
import CookieConsent from '@/components/CookieConsent';
import CheckoutSuccessHandler from '@/components/CheckoutSuccessHandler';
import AuthHashHandler from '@/components/AuthHashHandler';
import SafeBoundary from '@/components/SafeBoundary';
import ChunkErrorRecovery from '@/components/ChunkErrorRecovery';
import NativeFeaturesInit from '@/components/NativeFeaturesInit';
import PWAUpdateAndInstall from '@/components/PWAUpdateAndInstall';
import BrandWatermark from '@/components/BrandWatermark';

export const metadata: Metadata = {
  metadataBase: new URL('https://econopulse.ai'),
  title: 'EconoPulse - Advanced Financial Analysis Platform',
  description:
    'Discover the power of AI-driven financial insights with real-time market analysis, dynamic portfolio generation, and comprehensive economic intelligence.',
  manifest: '/manifest.json',
  alternates: {
    canonical: 'https://econopulse.ai/',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'EconoPulse',
  },
  formatDetection: {
    telephone: false,
  },
  // Google Search Console ownership proof: removing it un-verifies the property.
  verification: {
    google: 'YLuUUVj4uS5a0pmEi5Bm0TVe8DmssMh_65EIeFyMANg',
  },
  openGraph: {
    type: 'website',
    siteName: 'EconoPulse',
    title: 'EconoPulse - AI Economic Analysis',
    description: 'Professional AI-powered economic analysis and market insights platform',
    url: 'https://econopulse.ai',
    images: [
      { url: 'https://econopulse.ai/icons/icon-512x512.png', width: 512, height: 512, alt: 'EconoPulse Logo' },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'EconoPulse - AI Economic Analysis',
    description: 'Professional AI-powered economic analysis and market insights platform',
    images: ['https://econopulse.ai/icons/icon-512x512.png'],
  },
  icons: {
    // Explicit favicons for search-engine (Google SERP) discovery. Google
    // prefers a square icon that is a multiple of 48px, so we expose 48x48
    // alongside the classic .ico and an SVG for crisp rendering everywhere.
    icon: [
      { url: '/favicon.ico', rel: 'icon', sizes: '32x32' },
      { url: '/icons/icon-48x48.png', type: 'image/png', sizes: '48x48' },
      { url: '/icons/icon-96x96.png', type: 'image/png', sizes: '96x96' },
      { url: '/icons/icon-192x192.png', type: 'image/png', sizes: '192x192' },
      { url: '/icons/icon-512x512.png', type: 'image/png', sizes: '512x512' },
      { url: '/icon.svg', type: 'image/svg+xml' },
    ],
    shortcut: '/favicon.ico',
    // Apple touch icons (used by iOS/iPadOS and macOS desktop installs).
    apple: [
      { url: '/icons/icon-152x152.png', sizes: '152x152', type: 'image/png' },
      { url: '/icons/icon-180x180.png', sizes: '180x180', type: 'image/png' },
      { url: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png' },
    ],
  },
};

export const viewport = {
  themeColor: '#0f172a',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="antialiased font-sans min-h-screen bg-[var(--background)] text-[var(--foreground)]">
        {/* Organization JSON-LD to help Google associate the correct logo */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'Organization',
              name: 'EconoPulse',
              alternateName: 'Econopulse.ai',
              url: 'https://econopulse.ai',
              logo: [
                {
                  '@type': 'ImageObject',
                  url: 'https://econopulse.ai/icons/icon-512x512.png',
                  width: 512,
                  height: 512,
                },
                {
                  '@type': 'ImageObject',
                  url: 'https://econopulse.ai/icon.svg',
                  contentUrl: 'https://econopulse.ai/icon.svg',
                }
              ],
              description: 'Professional AI-powered economic analysis and market insights platform',
              sameAs: [],
            }),
          }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'WebSite',
              name: 'EconoPulse',
              url: 'https://econopulse.ai',
              potentialAction: {
                '@type': 'SearchAction',
                target: 'https://econopulse.ai/search?q={search_term_string}',
                'query-input': 'required name=search_term_string',
              },
            }),
          }}
        />
        <AuthProvider>
          {/* Bootstraps native iOS/Android features (haptics, in-app browser,
              push notifications, share sheet, native storage) when the app is
              running inside the Capacitor shell. No-op on the web. */}
          <NativeFeaturesInit />
          {/* Auto-recover when an old cached HTML references chunks no longer on CDN */}
          <ChunkErrorRecovery />
          <header data-site-header className="sticky top-0 z-40 bg-[#06080c]/80 backdrop-blur-md border-b border-white/10">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center">
              <SafeBoundary fallback={<div className="text-white/60 text-sm">EconoPulse</div>}>
                <Navigation />
              </SafeBoundary>
            </div>
          </header>
          <main>{children}</main>
          {/* Catches Supabase email-confirmation / OAuth callbacks that land anywhere */}
          <AuthHashHandler />
          {/* Auto-sync subscription after Stripe Checkout redirect */}
          <CheckoutSuccessHandler />
          {/* Site-wide cookie consent banner */}
          <SafeBoundary>
            <CookieConsent />
          </SafeBoundary>
          {/* Install-to-device (PWA) + update prompt: lets users save the app
              on phones, tablets and desktops, and works offline for cached parts. */}
          <SafeBoundary>
            <PWAUpdateAndInstall />
          </SafeBoundary>
          {/* Brand watermark: logo always in frame, on every page and screenshot */}
          <BrandWatermark />
        </AuthProvider>
      </body>
    </html>
  );
}
