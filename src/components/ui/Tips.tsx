'use client';

import { forwardRef, useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react';

// One tooltip for a whole page. Elements carry data-tip="line\nline"; the layer
// follows the pointer between them without re-rendering what is underneath.
//
//   const tips = useTips();
//   <div {...tips.handlers}> … <span data-tip="…" /> … {tips.layer}</div>

interface TipHandle { show: (text: string, rect: DOMRect) => void; hide: () => void }

const TipLayer = forwardRef<TipHandle>(function TipLayer(_, ref) {
  const [tip, setTip] = useState<{ lines: string[]; x: number; y: number; above: boolean } | null>(null);
  useImperativeHandle(ref, () => ({
    show: (text, rect) => {
      const above = rect.bottom + 90 > window.innerHeight;
      setTip({
        lines: text.split('\n'),
        x: Math.max(130, Math.min(window.innerWidth - 130, rect.left + rect.width / 2)),
        y: above ? rect.top - 6 : rect.bottom + 6,
        above,
      });
    },
    hide: () => setTip(null),
  }), []);
  if (!tip) return null;
  return (
    <div
      role="tooltip"
      className="pointer-events-none fixed z-[70] w-max max-w-[250px] rounded-[3px] border-x border-y border-[#2b3445] bg-[#0f1420] px-2.5 py-1.5 text-[11px] leading-[1.45] text-slate-300 shadow-xl shadow-black/40"
      style={{ left: tip.x, top: tip.y, transform: `translate(-50%, ${tip.above ? '-100%' : '0'})` }}
    >
      {tip.lines.map((l, i) => <div key={i} className={i === 0 ? 'text-slate-100' : ''}>{l}</div>)}
    </div>
  );
});

export function useTips() {
  const ref = useRef<TipHandle>(null);
  const current = useRef<Element | null>(null);

  const onMouseOver = useCallback((e: React.MouseEvent) => {
    const el = (e.target as Element).closest?.('[data-tip]') ?? null;
    if (el === current.current) return;
    current.current = el;
    const text = el?.getAttribute('data-tip');
    if (el && text) ref.current?.show(text, el.getBoundingClientRect());
    else ref.current?.hide();
  }, []);
  const hide = useCallback(() => { current.current = null; ref.current?.hide(); }, []);

  const handlers = useMemo(() => ({ onMouseOver, onMouseLeave: hide }), [onMouseOver, hide]);
  const layer = useMemo(() => <TipLayer ref={ref} />, []);
  return { handlers, hide, layer };
}
