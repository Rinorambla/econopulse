// Server-only: the S&P 500's constituents, sectors and share counts, read from
// the daily holdings files State Street publishes for SPY (the whole index) and
// the eleven Select Sector SPDR funds (which split the same 500 companies by
// sector). They are the data behind State Street's own Sector Tracker.
//
// The files are small spreadsheets; the reader below opens them without a
// spreadsheet library. A copy bundled with the site (src/data/sp500-constituents-seed.json)
// is used whenever the download fails, so the heat map never depends on it.
// To refresh that copy, take the JSON this module caches (see CACHE_FILE).

import fs from 'fs';
import os from 'os';
import path from 'path';
import { inflateRawSync } from 'zlib';
import { unstable_cache } from 'next/cache';
import seed from '@/data/sp500-constituents-seed.json';
import { SP500_SECTOR_FUNDS } from '@/lib/sp500-shared';

export interface Constituent {
  symbol: string;
  name: string;
  sector: string;
  /** Shares held by SPY: proportional to the company's weight in the index. */
  shares: number;
  /** Shares held by the sector's fund: proportional to its weight in that fund. */
  sectorShares: number;
}

export interface Constituents {
  /** Date of the holdings (YYYY-MM-DD). */
  asOf: string;
  source: 'live' | 'saved';
  list: Constituent[];
}

const FILE_URL = (fund: string) =>
  `https://www.ssga.com/us/en/intermediary/library-content/products/fund-data/etfs/us/holdings-daily-us-en-${fund.toLowerCase()}.xlsx`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const CACHE_FILE = path.join(os.tmpdir(), 'econopulse', 'sp500-constituents.json');
const TICKER = /^[A-Z]{1,5}(\.[A-Z])?$/;
const MONTHS: Record<string, string> = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };

// ── Spreadsheet reader ───────────────────────────────────────────────────────

/** Extract the named entries of a zip archive (an .xlsx file is one). */
function unzip(buf: Buffer, wanted: string[]): Record<string, string> {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('not a spreadsheet');
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const out: Record<string, string> = {};
  for (let n = 0; n < count && buf.readUInt32LE(p) === 0x02014b50; n++) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    if (wanted.includes(name)) {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      out[name] = (method === 0 ? data : inflateRawSync(data)).toString('utf8');
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const decode = (s: string): string =>
  s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");

/** Rows of the first sheet as { column letter → text }. */
function readSheet(file: Buffer): Array<Record<string, string>> {
  const parts = unzip(file, ['xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml']);
  const sheet = parts['xl/worksheets/sheet1.xml'];
  if (!sheet) throw new Error('sheet not found');
  const strings = Array.from((parts['xl/sharedStrings.xml'] || '').matchAll(/<si>([\s\S]*?)<\/si>/g), (m) => decode(m[1]));
  const rows: Array<Record<string, string>> = [];
  for (const row of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: Record<string, string> = {};
    for (const c of row[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const body = c[3] || '';
      const v = /<v>([\s\S]*?)<\/v>/.exec(body);
      const inline = /<t[^>]*>([\s\S]*?)<\/t>/.exec(body);
      cells[c[1]] = v ? (/t="s"/.test(c[2]) ? strings[Number(v[1])] ?? '' : decode(v[1])) : inline ? decode(inline[1]) : '';
    }
    rows.push(cells);
  }
  return rows;
}

interface Holding { symbol: string; name: string; shares: number }

/** Stock holdings of one fund file (cash, futures and unlisted leftovers are skipped). */
function parseHoldings(file: Buffer): { asOf: string; holdings: Holding[] } {
  const rows = readSheet(file);
  let asOf = '';
  let cols: { name: string; ticker: string; shares: string } | null = null;
  const holdings: Holding[] = [];
  for (const r of rows) {
    if (!cols) {
      if (r.A === 'Holdings:') {
        const m = /(\d{2})-([A-Za-z]{3})-(\d{4})/.exec(r.B || '');
        if (m && MONTHS[m[2]]) asOf = `${m[3]}-${MONTHS[m[2]]}-${m[1]}`;
      }
      const find = (label: string) => Object.keys(r).find((k) => r[k].trim().toLowerCase() === label);
      const name = find('name'), ticker = find('ticker'), shares = find('shares held');
      if (name && ticker && shares) cols = { name, ticker, shares };
      continue;
    }
    const ticker = (r[cols.ticker] || '').trim().toUpperCase();
    const shares = Number(r[cols.shares]);
    if (!TICKER.test(ticker) || !Number.isFinite(shares) || shares <= 0) continue;
    // Share classes are written with a dash everywhere else on the site (BRK-B).
    holdings.push({ symbol: ticker.replace('.', '-'), name: (r[cols.name] || '').replace(/\s+/g, ' ').trim(), shares });
  }
  if (!asOf || !holdings.length) throw new Error('unexpected holdings file');
  return { asOf, holdings };
}

async function download(fund: string): Promise<Buffer> {
  const res = await fetch(FILE_URL(fund), { headers: { 'User-Agent': UA, Accept: '*/*' }, cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`holdings ${fund}: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// ── Loading ──────────────────────────────────────────────────────────────────

async function loadLive(): Promise<{ asOf: string; list: Constituent[] }> {
  const [index, ...funds] = await Promise.all([download('spy'), ...SP500_SECTOR_FUNDS.map((f) => download(f.etf))]);
  const spy = parseHoldings(index);
  const sectorOf = new Map<string, { sector: string; shares: number }>();
  funds.forEach((file, i) => {
    for (const h of parseHoldings(file).holdings) sectorOf.set(h.symbol, { sector: SP500_SECTOR_FUNDS[i].sector, shares: h.shares });
  });
  const list: Constituent[] = [];
  for (const h of spy.holdings) {
    const s = sectorOf.get(h.symbol);
    if (s) list.push({ symbol: h.symbol, name: h.name, sector: s.sector, shares: h.shares, sectorShares: s.shares });
  }
  // A short list means a file changed shape: better the saved copy than a map with holes.
  if (list.length < 480) throw new Error(`only ${list.length} constituents matched`);
  return { asOf: spy.asOf, list };
}

// Shared by all server instances for six hours. A failed download is cached as
// null for the same time, so an unreachable source is not retried on every request.
const cachedLive = unstable_cache(
  async (): Promise<{ asOf: string; list: Constituent[] } | null> => {
    try {
      const live = await loadLive();
      try {
        fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
        fs.writeFileSync(CACHE_FILE, JSON.stringify(live));
      } catch { /* read-only file system */ }
      return live;
    } catch (e) {
      console.warn('[sp500-constituents] download failed, using the saved copy:', (e as Error)?.message);
      return null;
    }
  },
  ['sp500-constituents-v1'],
  { revalidate: 6 * 3600 },
);

export async function getSp500Constituents(): Promise<Constituents> {
  const saved = seed as { asOf: string; list: Constituent[] };
  let live: { asOf: string; list: Constituent[] } | null = null;
  try { live = await cachedLive(); } catch { live = null; }
  // The newer of the two wins: a stale cache entry never overrides a fresher bundled copy.
  if (live && live.asOf >= saved.asOf) return { asOf: live.asOf, source: 'live', list: live.list };
  return { asOf: saved.asOf, source: 'saved', list: saved.list };
}
