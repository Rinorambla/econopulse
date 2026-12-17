'use client';

import { memo, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { trafficTone, type Metric, type Tab, type WorldPayload } from './types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Plot = dynamic(() => import('react-plotly.js'), { ssr: false, loading: () => <div className="h-full w-full" /> }) as any;

// The map behind the four views. Points (conflicts, flashpoints, passages) and
// country layers are drawn from the same payload as the panel beside it, and a
// click on either side selects the same item.

const PAGE_BG = '#0b0e14';
const LEVEL_SIZE = { high: 17, medium: 12, low: 9 } as const;

export interface CountryLayer {
  metric: Metric;
  rows: Array<{ iso3: string; name: string; value: number | null }>;
}

interface Props {
  tab: Tab;
  data: WorldPayload;
  layer: CountryLayer | null;
  selected: string | null;
  onSelect: (id: string) => void;
}


function WorldMap({ tab, data, layer, selected, onSelect }: Props) {
  const traces = useMemo(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const out: any[] = [];
    const ring = (lat: number, lon: number, size: number) => out.push({
      type: 'scattergeo', mode: 'markers', lat: [lat], lon: [lon], hoverinfo: 'skip',
      marker: { size: size + 12, symbol: 'circle-open', color: '#f1f5f9', line: { width: 1.5 } },
    });

    if (tab === 'geopolitics') {
      const { conflicts, flashpoints } = data.geopolitics;
      out.push({
        type: 'scattergeo', mode: 'markers',
        lat: conflicts.map((c) => c.lat), lon: conflicts.map((c) => c.lon), customdata: conflicts.map((c) => c.id),
        marker: {
          size: conflicts.map((c) => LEVEL_SIZE[c.level]),
          color: conflicts.map((c) => (c.status === 'Fragile ceasefire' ? '#fbbf24' : '#ef4444')),
          opacity: 0.85, line: { color: PAGE_BG, width: 1 },
        },
        text: conflicts.map((c) => `<b>${c.name}</b><br>${c.type} · since ${c.since}<br>${c.status}`),
        hovertemplate: '%{text}<extra></extra>',
      });
      out.push({
        type: 'scattergeo', mode: 'markers',
        lat: flashpoints.map((f) => f.lat), lon: flashpoints.map((f) => f.lon), customdata: flashpoints.map((f) => f.id),
        marker: { size: 11, symbol: 'triangle-up', color: '#38bdf8', opacity: 0.95, line: { color: PAGE_BG, width: 1 } },
        text: flashpoints.map((f) => `<b>${f.name}</b><br>Flashpoint`),
        hovertemplate: '%{text}<extra></extra>',
      });
      const c = conflicts.find((x) => x.id === selected);
      const f = flashpoints.find((x) => x.id === selected);
      if (c) ring(c.lat, c.lon, LEVEL_SIZE[c.level]);
      if (f) ring(f.lat, f.lon, 11);
    }

    if (tab === 'shipping' && data.shipping) {
      const cps = data.shipping.chokepoints;
      out.push({
        type: 'scattergeo', mode: 'markers',
        lat: cps.map((c) => c.lat), lon: cps.map((c) => c.lon), customdata: cps.map((c) => c.id),
        marker: { size: 13, symbol: 'diamond', color: cps.map((c) => trafficTone(c.vsNorm).color), opacity: 0.95, line: { color: PAGE_BG, width: 1 } },
        text: cps.map((c) => `<b>${c.name}</b><br>${c.ships.toFixed(1)} ships a day${c.vsNorm != null ? `<br>${c.vsNorm > 0 ? '+' : ''}${c.vsNorm.toFixed(0)}% vs ${data.shipping!.normPeriod}` : ''}`),
        hovertemplate: '%{text}<extra></extra>',
      });
      const s = cps.find((x) => x.id === selected);
      if (s) ring(s.lat, s.lon, 13);
    }

    if ((tab === 'debt' || tab === 'population') && layer) {
      const m = layer.metric;
      const rows = layer.rows.filter((r): r is { iso3: string; name: string; value: number } => r.value != null && (!m.log || r.value > 0));
      const z = (v: number) => (m.log ? Math.log10(v) : v);
      out.push({
        type: 'choropleth', locationmode: 'ISO-3',
        locations: rows.map((r) => r.iso3),
        z: rows.map((r) => z(r.value)),
        zmin: z(m.zmin), zmax: z(m.zmax),
        colorscale: m.scale,
        // The scale is drawn beside the map (ScaleLegend), not on it.
        showscale: false,
        marker: { line: { color: PAGE_BG, width: 0.4 } },
        text: rows.map((r) => `<b>${r.name}</b><br>${m.fmt(r.value)}`),
        hovertemplate: '%{text}<extra></extra>',
      });
      const sel = rows.find((r) => r.iso3 === selected);
      if (sel) out.push({
        type: 'choropleth', locationmode: 'ISO-3', locations: [sel.iso3], z: [1], showscale: false, hoverinfo: 'skip',
        colorscale: [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0)']],
        marker: { line: { color: '#f8fafc', width: 1.6 } },
      });
    }
    return out;
  }, [tab, data, layer, selected]);

  const layout = useMemo(() => ({
    autosize: true,
    margin: { l: 0, r: 0, t: 0, b: 0 },
    paper_bgcolor: PAGE_BG,
    plot_bgcolor: PAGE_BG,
    showlegend: false,
    dragmode: 'pan',
    // Zoom and pan survive a change of selection or metric, and reset with the view.
    uirevision: tab,
    geo: {
      projection: { type: 'natural earth' },
      bgcolor: PAGE_BG,
      showframe: false,
      showland: true, landcolor: '#171c26',
      showocean: true, oceancolor: PAGE_BG,
      showlakes: false,
      showcountries: true, countrycolor: 'rgba(148,163,184,0.22)', countrywidth: 0.4,
      showcoastlines: true, coastlinecolor: 'rgba(148,163,184,0.32)', coastlinewidth: 0.5,
      lataxis: { range: [-58, 84] },
    },
    hoverlabel: { bgcolor: '#0f1420', bordercolor: '#2b3445', font: { color: '#e2e8f0', size: 12, family: 'Arial, Helvetica, sans-serif' }, align: 'left' },
  }), [tab]);

  return (
    <Plot
      data={traces}
      layout={layout}
      config={{ displayModeBar: false, responsive: true, scrollZoom: true, doubleClick: 'reset' }}
      useResizeHandler
      style={{ width: '100%', height: '100%' }}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      onClick={(e: any) => {
        const p = e?.points?.[0];
        const id = p?.customdata ?? p?.location;
        if (id) onSelect(String(id));
      }}
    />
  );
}

export default memo(WorldMap);
