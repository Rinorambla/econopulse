'use client';

import { usePathname } from 'next/navigation';
import Logo from '@/components/Logo';

// Site-wide brand watermark: a small, dimmed mark pinned to the viewport corner
// so the EconoPulse logo lands in any screenshot or crop. Click-through, so it
// never blocks the UI. The chart page is left out: the chart draws its own
// watermark inside the plot, and a second logo in the same corner got in the way.
export default function BrandWatermark() {
  const pathname = usePathname() || '/';
  if (/^\/(?:[a-z]{2}\/)?market-data(?:\/|$)/.test(pathname)) return null;

  return (
    <div
      aria-hidden
      className="pointer-events-none fixed bottom-1.5 right-1.5 z-[90] select-none opacity-50 print:hidden"
    >
      <div className="flex items-center rounded-md bg-slate-950/50 px-1.5 py-0.5">
        <Logo size={11} textVariant="domain" className="!gap-1 [&_span]:!text-[8px] [&_span]:!mr-0 [&_span]:!top-0 [&_span]:tracking-wider" />
      </div>
    </div>
  );
}
