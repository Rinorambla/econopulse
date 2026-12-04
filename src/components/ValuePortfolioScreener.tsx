'use client';

// "Top Stocks": medium/long-term value & quality selection. Stocks that leave
// the selection are flagged so users can review them. How the selection is made
// stays on the server.
import React, { useEffect, useState } from 'react';

interface ScreenedStock {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  country: string;
  marketCap: string;
  price: number | null;
  trailingPE: number | null;
  forwardPE: number | null;
  dividendYieldPct: number | null;
  roePct: number | null;
  operatingMarginPct: number | null;
  netMarginPct: number | null;
  firstSeen: string;
}

interface DroppedStock {
  symbol: string;
  name: string;
  sector: string;
  droppedAt: string;
  firstSeen: string;
}

interface ApiResponse {
  ok: boolean;
  error?: string;
  current?: ScreenedStock[];
  dropped?: DroppedStock[];
  fetchedAt?: string;
  live?: boolean;
}

const fmt = (v: number | null, digits = 1, suffix = '') =>
  v == null || !Number.isFinite(v) ? '' : `${v.toFixed(digits)}${suffix}`;

export default function ValuePortfolioScreener() {
  const [data, setData] = useState<ApiResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch('/api/value-screener', { cache: 'no-store', signal: AbortSignal.timeout(55000) });
        const js: ApiResponse = await res.json();
        if (alive) setData(js);
      } catch {
        if (alive) setData({ ok: false, error: 'network' });
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const current = data?.current || [];
  const dropped = data?.dropped || [];

  return (
    <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] overflow-hidden">
      {/* Header */}
      <div className="p-4 border-b border-white/[0.06] bg-gradient-to-r from-emerald-500/10 to-transparent">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-base font-bold text-white">Top Stocks</h2>
          <span className="text-[11px] text-gray-400">Medium and long-term selection</span>
          {data?.ok && data.fetchedAt && (
            <span className="ml-auto text-[11px] text-gray-500">
              {current.length} stocks · updated {new Date(data.fetchedAt).toLocaleDateString()}
            </span>
          )}
        </div>
      </div>

      {/* Body */}
      {loading ? (
        <div className="flex items-center justify-center gap-2 p-8 text-sm text-gray-500">
          <div className="h-4 w-4 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" />
          Loading the selection…
        </div>
      ) : !data?.ok ? (
        <div className="p-8 text-center text-sm text-gray-500">
          The selection is temporarily unavailable. Please try again later.
        </div>
      ) : (
        <>
          {/* Review warnings: stocks that dropped out of the screen */}
          {dropped.length > 0 && (
            <div className="m-4 mb-0 rounded-xl border border-amber-500/30 bg-amber-500/[0.07] p-3">
              <div className="text-[12px] font-bold text-amber-300 mb-1.5">
                Review suggested: no longer in the selection
              </div>
              <div className="flex flex-wrap gap-1.5">
                {dropped.map((d) => (
                  <span
                    key={d.symbol}
                    className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px]"
                    title={`${d.name} — in the list since ${d.firstSeen}, dropped out on ${d.droppedAt}`}
                  >
                    <span className="font-bold text-amber-200">{d.symbol}</span>
                    <span className="text-amber-300/60">dropped {d.droppedAt}</span>
                  </span>
                ))}
              </div>
              <p className="mt-1.5 text-[10px] text-amber-300/60">
                These stocks were in the selection and left it at the latest refresh. Consider reviewing the
                position if you hold them.
              </p>
            </div>
          )}

          {/* Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-[12px] min-w-[820px]">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-wider text-gray-500 border-b border-white/[0.06] bg-white/[0.02]">
                  <th className="pl-4 pr-2 py-2.5 font-semibold">Company</th>
                  <th className="px-2 py-2.5 font-semibold">Sector</th>
                  <th className="px-2 py-2.5 text-right font-semibold">Mkt Cap</th>
                  <th className="px-2 py-2.5 text-right font-semibold">Price</th>
                  <th className="px-2 py-2.5 text-right font-semibold">P/E</th>
                  <th className="px-2 py-2.5 text-right font-semibold">Fwd P/E</th>
                  <th className="px-2 py-2.5 text-right font-semibold">Div Yield</th>
                  <th className="px-2 py-2.5 text-right font-semibold">ROE</th>
                  <th className="px-2 py-2.5 text-right font-semibold">Op Margin</th>
                  <th className="px-2 pr-4 py-2.5 text-right font-semibold">In list since</th>
                </tr>
              </thead>
              <tbody>
                {current.map((s) => (
                  <tr key={s.symbol} className="border-b border-white/[0.04] hover:bg-white/[0.03] transition-colors">
                    <td className="pl-4 pr-2 py-2.5 whitespace-nowrap">
                      <a href={`/fundamentals?symbol=${encodeURIComponent(s.symbol)}`} className="group">
                        <span className="font-bold text-blue-300 group-hover:text-blue-200">{s.symbol}</span>
                        <span className="ml-2 text-gray-400 group-hover:text-gray-300">{s.name}</span>
                      </a>
                      <div className="text-[10px] text-gray-600">{s.industry} · {s.country}</div>
                    </td>
                    <td className="px-2 py-2.5 text-gray-400 whitespace-nowrap">{s.sector}</td>
                    <td className="px-2 py-2.5 text-right text-gray-200 font-semibold whitespace-nowrap">${s.marketCap}</td>
                    <td className="px-2 py-2.5 text-right text-gray-300 whitespace-nowrap">{s.price != null ? `$${s.price.toFixed(2)}` : ''}</td>
                    <td className="px-2 py-2.5 text-right text-gray-200 whitespace-nowrap">{fmt(s.trailingPE)}</td>
                    <td className="px-2 py-2.5 text-right text-gray-300 whitespace-nowrap">{fmt(s.forwardPE)}</td>
                    <td className="px-2 py-2.5 text-right font-semibold text-emerald-400 whitespace-nowrap">{fmt(s.dividendYieldPct, 1, '%')}</td>
                    <td className="px-2 py-2.5 text-right text-gray-200 whitespace-nowrap">{fmt(s.roePct, 1, '%')}</td>
                    <td className="px-2 py-2.5 text-right text-gray-300 whitespace-nowrap">{fmt(s.operatingMarginPct, 1, '%')}</td>
                    <td className="px-2 pr-4 py-2.5 text-right text-gray-500 whitespace-nowrap">{s.firstSeen}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Footer */}
          <div className="px-4 py-2 flex flex-wrap justify-between gap-2 text-[10px] text-gray-600 bg-white/[0.02] border-t border-white/[0.06]">
            <span>
              Sorted by dividend yield · click a ticker for its fundamentals
              {data.live === false ? ' · showing the last saved selection' : ''}
            </span>
            <span>Not investment advice. Do your own research.</span>
          </div>
        </>
      )}
    </div>
  );
}
