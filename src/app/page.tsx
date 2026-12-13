export const dynamic = 'force-dynamic';

import { Suspense } from 'react';
import Image from 'next/image';
import { Newsreader, IBM_Plex_Sans, IBM_Plex_Mono } from 'next/font/google';
import Footer from '@/components/Footer';
import { NavigationLink } from '@/components/Navigation';
import MarketTape, { MarketTapeSkeleton } from '@/components/home/MarketTape';
import PricingLink from '@/components/home/PricingLink';

const display = Newsreader({ subsets: ['latin'], style: ['normal', 'italic'], axes: ['opsz'], variable: '--font-home-display', display: 'swap' });
const sans = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-home-sans', display: 'swap' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-home-mono', display: 'swap' });

const SECTIONS = [
  { href: '/dashboard', name: 'Dashboard', text: 'Watchlists across stocks, ETFs, currencies and crypto, with options positioning beside each price.' },
  { href: '/market-data', name: 'Charts', text: 'Candles with a full drawing toolkit, pre-market prices and macro series on the same pane.' },
  { href: '/ai-pulse', name: 'AI Pulse', text: 'The S&P 500 heat map, liquidity conditions, central bank rates, earnings and sector rotation.' },
  { href: '/economics', name: 'Economics', text: 'The release calendar, indicator charts and a country-by-country matrix of growth, inflation and jobs.' },
  { href: '/fundamentals', name: 'Fundamentals', text: 'Sixty-five indicators per company, built from SEC filings and comparable across tickers.' },
  { href: '/top-stocks', name: 'Top Stocks', text: 'A value and quality screen for holding periods measured in years.' },
  { href: '/ai-portfolio', name: 'AI Portfolio', text: 'Build an allocation from your goals, or study model portfolios by economic scenario.' },
  { href: '/top-analysts', name: 'Top Analysts', text: 'The newest price targets, who issued them, and how each firm’s ratings split.' },
];

const DAY = [
  { when: 'Before the open', text: 'Overnight moves across indices, currencies and futures, and the day’s releases with the forecast for each.' },
  { when: 'On the release', text: 'The figure beside its forecast and its previous reading, and the full history of the series behind it.' },
  { when: 'After the close', text: 'The heat map, market breadth, sector rotation, and who beat or missed on earnings.' },
  { when: 'On the weekend', text: 'Fundamentals from the filings, policy rates by country, and model portfolios for the scenario you expect.' },
];

const SOURCES = ['Federal Reserve', 'BLS', 'BEA', 'SEC EDGAR', 'BIS', 'ECB', 'World Bank', 'OCC'];

function Arrow({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true" className={className}>
      <path d="M2.5 8h10.5M9 3.5 13.5 8 9 12.5" strokeLinecap="square" />
    </svg>
  );
}

export default function HomePage() {
  return (
    <div className={`home ${display.variable} ${sans.variable} ${mono.variable} relative min-h-screen bg-[#06080c] text-[#eceae4]`}>
      {/* Backdrop: the photograph stays in place while the page scrolls over it */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div className="absolute inset-y-0 right-0 w-full lg:w-[54vw]">
          <Image
            src="/hero-bg.jpg"
            alt=""
            fill
            priority
            sizes="(min-width: 1024px) 54vw, 100vw"
            className="object-cover object-[62%_36%] opacity-50 lg:opacity-100"
          />
          {/* Desktop: the left edge dissolves into the page */}
          <div className="absolute inset-0 hidden lg:block bg-[linear-gradient(to_right,#06080c_0%,rgba(6,8,12,0.9)_13%,rgba(6,8,12,0.52)_30%,rgba(6,8,12,0.16)_55%,rgba(6,8,12,0.04)_100%)]" />
          {/* Phones and tablets: the photo sits behind the text */}
          <div className="absolute inset-0 lg:hidden bg-[linear-gradient(to_bottom,rgba(6,8,12,0.45)_0%,rgba(6,8,12,0.78)_55%,rgba(6,8,12,0.92)_100%)]" />
          <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgba(6,8,12,0.6)_0%,rgba(6,8,12,0)_24%,rgba(6,8,12,0)_68%,rgba(6,8,12,0.7)_100%)]" />
        </div>
      </div>

      {/* Hero */}
      <section className="relative z-10">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex min-h-[64svh] flex-col justify-center py-16 lg:min-h-[calc(100svh-11rem)] lg:max-w-[58%] lg:py-20">
            <p className="home-mono ai-fade-up flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] uppercase tracking-[0.18em] text-[#8b8f98]">
              <span className="inline-block h-[7px] w-[7px] bg-[#6cb4e4]" />
              <span>Market terminal</span>
              <span className="hidden text-[#4b4f58] sm:inline">/</span>
              <span>Macro · Equities · Rates · Options</span>
            </p>
            <h1 className="home-display ai-fade-up ai-delay-100 mt-7 text-[clamp(2.85rem,5.9vw,5.5rem)] leading-[0.98] tracking-[-0.022em] text-[#f4f2ec]">
              The whole market,<br className="hidden sm:block" /> on <em>one</em> screen.
            </h1>
            <p className="ai-fade-up ai-delay-200 mt-7 max-w-[35rem] text-[17px] leading-[1.62] text-[#b6b8be]">
              Macro releases, sector rotation, options positioning and company fundamentals, read side by side.
              EconoPulse puts them in one terminal so the time goes into the decision, not into finding the numbers.
            </p>
            <div className="ai-fade-up ai-delay-300 mt-10 flex flex-wrap items-center gap-x-8 gap-y-4">
              <NavigationLink
                href="/dashboard"
                className="group inline-flex h-12 items-center gap-3 rounded-[3px] bg-[#f4f2ec] pl-6 pr-5 transition-colors duration-150 hover:bg-white"
              >
                <span className="text-[15px] font-medium text-[#0a0c10]">Open the dashboard</span>
                <Arrow className="text-[#0a0c10] transition-transform duration-200 group-hover:translate-x-1" />
              </NavigationLink>
              <PricingLink>See the plans</PricingLink>
            </div>
          </div>
        </div>
        <Suspense fallback={<MarketTapeSkeleton />}>
          <MarketTape />
        </Suspense>
      </section>

      {/* What's inside */}
      <section className="relative z-10 pt-24 lg:pt-36">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="lg:max-w-[55%]">
            <div className="flex items-end justify-between gap-6 border-b border-white/20 pb-6">
              <h2 className="home-display text-[clamp(2.1rem,3.7vw,3.25rem)] leading-[1.02] tracking-[-0.018em] text-[#f4f2ec]">What’s inside</h2>
              <span className="home-mono pb-1.5 text-[11px] uppercase tracking-[0.18em] text-[#8b8f98]">
                {String(SECTIONS.length).padStart(2, '0')} sections
              </span>
            </div>
            <ol>
              {SECTIONS.map((s, i) => (
                <li key={s.href} className="border-b border-white/10">
                  <NavigationLink
                    href={s.href}
                    className="group grid grid-cols-[2.25rem_1fr_auto] items-baseline gap-x-4 gap-y-1.5 py-5 sm:grid-cols-[2.75rem_11.5rem_1fr_auto] sm:gap-x-5 sm:py-6 lg:grid-cols-[2.25rem_1fr_auto] xl:grid-cols-[2.75rem_11.5rem_1fr_auto]"
                  >
                    <span className="home-mono text-[11px] tabular-nums text-[#6f737c]">{String(i + 1).padStart(2, '0')}</span>
                    <span className="home-display text-[1.6rem] leading-none tracking-[-0.01em] text-[#eceae4] transition-colors duration-150 group-hover:text-white">
                      {s.name}
                    </span>
                    <span className="col-start-2 row-start-2 text-[14.5px] leading-[1.55] text-[#9a9da4] transition-colors duration-150 group-hover:text-[#d0d2d6] sm:col-start-3 sm:row-start-1 lg:col-start-2 lg:row-start-2 xl:col-start-3 xl:row-start-1">
                      {s.text}
                    </span>
                    <Arrow className="col-start-3 row-start-1 translate-y-[1px] text-[#6f737c] transition-all duration-200 group-hover:translate-x-1 group-hover:text-[#6cb4e4] sm:col-start-4 lg:col-start-3 xl:col-start-4" />
                  </NavigationLink>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      {/* Through the day */}
      <section className="relative z-10 pt-24 lg:pt-36">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="lg:max-w-[55%]">
            <h2 className="home-display text-[clamp(2.1rem,3.7vw,3.25rem)] leading-[1.02] tracking-[-0.018em] text-[#f4f2ec]">Through the day</h2>
            <p className="mt-5 max-w-[34rem] text-[16px] leading-[1.62] text-[#b6b8be]">
              The questions change with the clock. The terminal is laid out to answer each of them where you would look for it.
            </p>
            <dl className="mt-10 border-t border-white/20">
              {DAY.map((d) => (
                <div key={d.when} className="grid grid-cols-1 gap-x-8 gap-y-2 border-b border-white/10 py-6 sm:grid-cols-[11.5rem_1fr]">
                  <dt className="home-mono pt-[3px] text-[11px] uppercase tracking-[0.18em] text-[#6cb4e4]">{d.when}</dt>
                  <dd className="text-[16px] leading-[1.6] text-[#d0d2d6]">{d.text}</dd>
                </div>
              ))}
            </dl>
            <p className="home-mono mt-8 text-[11px] leading-[2] tracking-[0.06em] text-[#6f737c]">
              <span className="uppercase tracking-[0.18em] text-[#8b8f98]">Sources</span>
              {SOURCES.map((s) => (
                <span key={s}><span className="mx-2.5 text-[#3b3f47]">/</span>{s}</span>
              ))}
            </p>
          </div>
        </div>
      </section>

      {/* Closing */}
      <section className="relative z-10 pt-28 pb-28 lg:pt-40 lg:pb-40">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="lg:max-w-[55%]">
            <h2 className="home-display text-[clamp(2.5rem,4.7vw,4.25rem)] leading-[1] tracking-[-0.022em] text-[#f4f2ec]">
              Start with the <em className="whitespace-nowrap">heat map</em>.
            </h2>
            <p className="mt-6 max-w-[33rem] text-[17px] leading-[1.62] text-[#b6b8be]">
              AI Pulse is free with an account: the S&amp;P 500 heat map, liquidity conditions and central bank rates by country.
            </p>
            <div className="mt-10 flex flex-wrap items-center gap-x-8 gap-y-4">
              <NavigationLink
                href="/ai-pulse"
                className="group inline-flex h-12 items-center gap-3 rounded-[3px] bg-[#f4f2ec] pl-6 pr-5 transition-colors duration-150 hover:bg-white"
              >
                <span className="text-[15px] font-medium text-[#0a0c10]">Open AI Pulse</span>
                <Arrow className="text-[#0a0c10] transition-transform duration-200 group-hover:translate-x-1" />
              </NavigationLink>
              <NavigationLink href="/signup" className="home-textlink group inline-flex items-center py-2">
                <span className="text-[15px] text-[#c9cbd0] transition-colors group-hover:text-white">Create an account</span>
              </NavigationLink>
            </div>
          </div>
        </div>
      </section>

      <div className="relative z-10 bg-[#06080c]">
        <Footer />
      </div>
    </div>
  );
}
