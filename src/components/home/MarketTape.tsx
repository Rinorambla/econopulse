import { getHomeTape } from '@/lib/home-tape';

// The band of live benchmarks under the hero. Rendered on the server, so the
// numbers arrive with the page; if the quotes are unavailable nothing is shown.

const fmtPrice = (v: number, decimals: number) =>
  v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

function fmtChange(change: number, unit: 'pct' | 'bp') {
  const sign = change > 0 ? '+' : change < 0 ? '−' : '';
  const abs = Math.abs(change);
  return unit === 'bp' ? `${sign}${abs.toFixed(1)} bp` : `${sign}${abs.toFixed(2)}%`;
}

export function MarketTapeSkeleton() {
  return (
    <div aria-hidden="true" className="border-y border-white/10 bg-[#06080c]">
      <div className="h-[349px] sm:h-[185px] xl:h-[107px]" />
    </div>
  );
}

export default async function MarketTape() {
  const quotes = await getHomeTape();
  if (!quotes) return null;
  const last = Math.max(...quotes.map((q) => q.time));
  const stamp = last
    ? new Date(last * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
    : null;

  return (
    <section aria-label="Market snapshot" className="border-y border-white/10 bg-[#06080c]">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Hairlines between cells; the outer ones are clipped so only inner rules show */}
        <div className="-mx-4 overflow-hidden">
          <ul className="-mb-px -mr-px grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8">
            {quotes.map((q) => (
              <li key={q.symbol} className="border-b border-r border-white/10 px-4 py-4">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="home-mono truncate text-[10.5px] uppercase tracking-[0.1em] text-[#8b8f98]">{q.label}</span>
                  <span className={`home-mono shrink-0 text-[11px] tabular-nums ${q.change > 0 ? 'text-[#5fbf8f]' : q.change < 0 ? 'text-[#e2726a]' : 'text-[#8b8f98]'}`}>
                    {fmtChange(q.change, q.unit)}
                  </span>
                </div>
                <div className="home-mono mt-2 text-[18px] leading-none tabular-nums text-[#eceae4]">
                  {fmtPrice(q.price, q.decimals)}{q.suffix}
                </div>
              </li>
            ))}
          </ul>
        </div>
        {stamp && (
          <p className="home-mono border-t border-white/10 py-2 text-[10px] tracking-[0.06em] text-[#6f737c]">
            Last trade {stamp} UTC · change on the previous close · quotes may be delayed
          </p>
        )}
      </div>
    </section>
  );
}
