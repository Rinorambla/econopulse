'use client';

// Fundamentals page: fundamental charts with 65 indicators, saved charts and
// multi-ticker comparison (up to 3 symbols).
// Deep-linkable: /fundamentals?symbol=NVDA or /fundamentals?symbol=NVDA,AAPL
import React, { Suspense, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams, useRouter } from 'next/navigation';
import TerminalShell from '@/components/TerminalShell';
import RequirePlan from '@/components/RequirePlan';
import StockSearch, { sanitizeSymbols } from '@/components/StockSearch';

const FundamentalChart = dynamic(() => import('@/components/charts/FundamentalChart'), { ssr: false });

const POPULAR = ['NVDA', 'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'META', 'TSLA', 'AVGO', 'AMD', 'NFLX'];
const MAX_SYMBOLS = 3;
// Same order as the chart's series colours.
const SERIES_COLORS = ['#3b82f6', '#f59e0b', '#10b981'];

function FundamentalsInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const initial = sanitizeSymbols(searchParams?.get('symbol') || 'NVDA', MAX_SYMBOLS);
  const [symbols, setSymbols] = useState<string[]>(initial.length ? initial : ['NVDA']);

  const sync = (next: string[]) => {
    if (!next.length) return;
    setSymbols(next.slice(0, MAX_SYMBOLS));
    router.replace(`/fundamentals?symbol=${encodeURIComponent(next.slice(0, MAX_SYMBOLS).join(','))}`, { scroll: false });
  };

  // Picking a ticker opens it; with Compare on it is added next to the others.
  const [compare, setCompare] = useState(initial.length > 1);
  const pickSymbol = (raw: string) => {
    const parsed = sanitizeSymbols(raw, MAX_SYMBOLS);
    if (!parsed.length) return;
    if (compare) sync(Array.from(new Set([...symbols, ...parsed])).slice(0, MAX_SYMBOLS));
    else sync(parsed.slice(0, 1));
  };

  const removeSymbol = (sym: string) => {
    const next = symbols.filter((s) => s !== sym);
    if (next.length) sync(next);
  };

  const toggleCompare = () => {
    if (compare && symbols.length > 1) sync(symbols.slice(0, 1));
    setCompare(!compare);
  };
  const full = compare && symbols.length >= MAX_SYMBOLS;

  // Let the terminal topbar search open symbols on this page instead of navigating away.
  useEffect(() => {
    const onOpenQuote = (ev: Event) => {
      const detail = (ev as CustomEvent<{ symbol?: string }>).detail;
      if (!detail?.symbol) return;
      ev.preventDefault();
      pickSymbol(detail.symbol);
    };
    window.addEventListener('terminal:openQuote', onOpenQuote);
    return () => window.removeEventListener('terminal:openQuote', onOpenQuote);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbols, compare]);

  return (
    <div className="p-3 sm:p-4 space-y-3">
      {/* Header + stock search */}
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-bold text-white">Fundamentals</h1>
          <p className="text-xs text-white/45">
            Income statement, cash flow, balance sheet, margins and valuation over time.
          </p>
        </div>
        <div className="ml-auto">
          <StockSearch
            onPick={pickSymbol}
            disabled={full}
            disabledPlaceholder={`Max ${MAX_SYMBOLS} tickers`}
          />
        </div>
      </div>

      {/* Active symbols, compare switch, shortcuts */}
      <div className="flex flex-wrap items-center gap-1.5">
        {symbols.map((s, i) => (
          <span
            key={s}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[12px] font-bold text-white"
          >
            {symbols.length > 1 && (
              <span className="h-2 w-2 rounded-full" style={{ background: SERIES_COLORS[i % SERIES_COLORS.length] }} />
            )}
            {s}
            {symbols.length > 1 && (
              <button
                type="button"
                onClick={() => removeSymbol(s)}
                className="text-white/45 hover:text-white"
                aria-label={`Remove ${s}`}
              >
                ×
              </button>
            )}
          </span>
        ))}
        <button
          type="button"
          onClick={toggleCompare}
          aria-pressed={compare}
          title={compare ? 'Back to one company' : `Add companies side by side (up to ${MAX_SYMBOLS})`}
          className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
            compare ? 'border-blue-500/60 bg-blue-600/25 text-blue-100' : 'border-white/10 text-white/60 hover:bg-white/10 hover:text-white'
          }`}
        >
          Compare
        </button>
        {!full && (
          <>
            <span className="mx-1 h-4 w-px bg-white/10" />
            {POPULAR.filter((s) => !symbols.includes(s)).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => pickSymbol(s)}
                className="rounded-md bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-white/60 transition-colors hover:bg-white/10 hover:text-white"
              >
                {s}
              </button>
            ))}
          </>
        )}
      </div>

      <FundamentalChart symbols={symbols} onSymbolsChange={(next) => { if (next.length > 1) setCompare(true); sync(next); }} />
    </div>
  );
}

export default function FundamentalsPage() {
  return (
    <RequirePlan min="free">
      <TerminalShell title="Fundamentals">
        <Suspense fallback={<div className="p-6 text-sm text-white/50">Loading…</div>}>
          <FundamentalsInner />
        </Suspense>
      </TerminalShell>
    </RequirePlan>
  );
}
