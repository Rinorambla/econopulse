'use client';

import { useEffect, useMemo, useState } from 'react';
import MarketHeatmap, { horizonsToPerf, usePerfMatrix, type HeatGroup } from '@/components/MarketHeatmap';

interface Asset {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePercent: number; // 1D
}

// `scale` = colour range relative to equities: currencies move a fraction of an
// index's daily range, crypto several times more.
const CATEGORIES: Array<{ key: string; label: string; icon: string; scale: number }> = [
  { key: 'commodities', label: 'Commodities', icon: '🛢️', scale: 1.25 },
  { key: 'bonds', label: 'Bonds', icon: '📜', scale: 0.5 },
  { key: 'crypto', label: 'Crypto', icon: '₿', scale: 2.5 },
  { key: 'forex', label: 'Forex', icon: '💱', scale: 0.3 },
];

function fmtPrice(p: number, category: string) {
  if (!isFinite(p)) return '—';
  if (category === 'forex') return p.toFixed(4);
  if (category === 'crypto' && p < 10) return p.toFixed(4);
  if (p >= 1000) return p.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return p.toFixed(2);
}

const shortSymbol = (s: string) => s.replace('=X', '').replace('=F', '').replace('-USD', '');

export default function CrossAssetTiles() {
  const [assets, setAssets] = useState<Record<string, Asset[]>>({});
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    const load = async () => {
      setLoading(true);
      const results = await Promise.all(CATEGORIES.map(async (c) => {
        try {
          const res = await fetch(`/api/yahoo-unified?category=${c.key}&limit=8`, { cache: 'no-store', signal: ctrl.signal });
          if (!res.ok) return null;
          const json = await res.json();
          return json.ok && Array.isArray(json.data) ? [c.key, json.data.slice(0, 8) as Asset[]] as const : null;
        } catch { return null; }
      }));
      if (ctrl.signal.aborted) return;
      const ok = results.filter((r): r is readonly [string, Asset[]] => !!r && r[1].length > 0);
      // Categories that failed this round keep their previous tiles.
      if (ok.length) setAssets(prev => ({ ...prev, ...Object.fromEntries(ok) }));
      setErr(ok.length ? null : 'unavailable');
      setLoading(false);
    };
    load();
    const id = setInterval(load, 60_000);
    return () => { ctrl.abort(); clearInterval(id); };
  }, []);

  const symbols = useMemo(
    () => Array.from(new Set(Object.values(assets).flat().map(a => a.symbol.toUpperCase()))),
    [assets],
  );
  const { matrix, settled } = usePerfMatrix(symbols);

  const groups = useMemo<HeatGroup[]>(() => CATEGORIES.map(c => ({
    key: c.key,
    label: c.label,
    icon: c.icon,
    scale: c.scale,
    rows: (assets[c.key] || []).map(a => ({
      id: a.symbol,
      short: shortSymbol(a.symbol),
      name: a.name || a.symbol,
      priceText: fmtPrice(Number(a.price), c.key),
      perf: horizonsToPerf(matrix[a.symbol.toUpperCase()], Number(a.changePercent)),
    })),
  })), [assets, matrix]);

  // Tiles wait for both feeds (quotes and history) so none appears half-filled.
  const pending = (loading && !symbols.length) || (symbols.length > 0 && !settled);
  return <MarketHeatmap groups={groups} loading={pending} error={err} columnsClass="columns-1 md:columns-2 xl:columns-4" />;
}
