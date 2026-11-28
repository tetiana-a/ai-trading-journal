/**
 * TK Pro Terminal — analysis.js
 * Pure analysis on bars: candlestick patterns, zigzag / pivots, auto chart
 * patterns, auto Fibonacci, volume profile, TPO (market profile), volume
 * footprint and the strategy backtester. No DOM, no network.
 * Heuristic detectors are labelled as such in the UI: they help spot
 * structures, they are not trading signals.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TKAnalysis = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- candlestick patterns ---------- */

  const CANDLE_NAMES = {
    D: 'Doji', H: 'Hammer', HM: 'Hanging Man', IH: 'Inverted Hammer', SS: 'Shooting Star',
    BE: 'Bullish Engulfing', SE: 'Bearish Engulfing', BH: 'Bullish Harami', SH: 'Bearish Harami',
    PL: 'Piercing Line', DC: 'Dark Cloud Cover', MS: 'Morning Star', ES: 'Evening Star',
    TWS: 'Three White Soldiers', TBC: 'Three Black Crows'
  };

  function candlePatterns(bars, opts) {
    opts = opts || {};
    const out = [];
    const body = b => Math.abs(b.close - b.open), range = b => b.high - b.low;
    const up = b => b.close > b.open, dn = b => b.close < b.open;
    const upper = b => b.high - Math.max(b.open, b.close), lower = b => Math.min(b.open, b.close) - b.low;
    let avgBody = 0;
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      avgBody = i === 0 ? body(b) : avgBody * 0.9 + body(b) * 0.1;
      if (i < 6) continue;
      const p = bars[i - 1], pp = bars[i - 2];
      const down = bars[i - 1].close < bars[i - 6].close, rise = bars[i - 1].close > bars[i - 6].close;
      const add = (code, dir) => out.push({ i, time: b.time, code, name: CANDLE_NAMES[code], dir });
      const r = range(b), bd = body(b);
      if (r <= 0) continue;
      if (bd <= 0.08 * r) { add('D', 'neutral'); continue; }
      if (lower(b) >= 2 * bd && upper(b) <= Math.max(bd * 0.5, r * 0.1)) { if (down) add('H', 'bull'); else if (rise) add('HM', 'bear'); }
      if (upper(b) >= 2 * bd && lower(b) <= Math.max(bd * 0.5, r * 0.1)) { if (down) add('IH', 'bull'); else if (rise) add('SS', 'bear'); }
      if (dn(p) && up(b) && b.open <= p.close && b.close >= p.open && bd > body(p)) add('BE', 'bull');
      if (up(p) && dn(b) && b.open >= p.close && b.close <= p.open && bd > body(p)) add('SE', 'bear');
      if (dn(p) && up(b) && body(p) > avgBody && b.open > p.close && b.close < p.open && bd < body(p) * 0.6) add('BH', 'bull');
      if (up(p) && dn(b) && body(p) > avgBody && b.open < p.close && b.close > p.open && bd < body(p) * 0.6) add('SH', 'bear');
      if (dn(p) && up(b) && b.open < p.close && b.close > (p.open + p.close) / 2 && b.close < p.open) add('PL', 'bull');
      if (up(p) && dn(b) && b.open > p.close && b.close < (p.open + p.close) / 2 && b.close > p.open) add('DC', 'bear');
      if (dn(pp) && body(pp) > avgBody && body(p) < body(pp) * 0.35 && up(b) && b.close > (pp.open + pp.close) / 2) add('MS', 'bull');
      if (up(pp) && body(pp) > avgBody && body(p) < body(pp) * 0.35 && dn(b) && b.close < (pp.open + pp.close) / 2) add('ES', 'bear');
      if ([pp, p, b].every(up) && p.close > pp.close && b.close > p.close && p.open > pp.open && b.open > p.open && [pp, p, b].every(x => upper(x) < body(x) * 0.4)) add('TWS', 'bull');
      if ([pp, p, b].every(dn) && p.close < pp.close && b.close < p.close && p.open < pp.open && b.open < p.open && [pp, p, b].every(x => lower(x) < body(x) * 0.4)) add('TBC', 'bear');
    }
    return opts.limit ? out.slice(-opts.limit) : out;
  }

  /* ---------- swings ---------- */

  /** Pivot highs / lows with `left` and `right` bars of confirmation. */
  function pivots(bars, left, right) {
    const highs = [], lows = [];
    for (let i = left; i < bars.length - right; i++) {
      let hi = true, lo = true;
      for (let k = i - left; k <= i + right; k++) {
        if (k === i) continue;
        if (bars[k].high > bars[i].high || (k > i && bars[k].high === bars[i].high)) hi = false;
        if (bars[k].low < bars[i].low || (k > i && bars[k].low === bars[i].low)) lo = false;
      }
      if (hi) highs.push({ i, price: bars[i].high, time: bars[i].time });
      if (lo) lows.push({ i, price: bars[i].low, time: bars[i].time });
    }
    return { highs, lows };
  }

  /**
   * ZigZag with a percentage deviation. Returns alternating points
   * {i, price, type:'H'|'L', confirmed}. The last point is the running extreme.
   */
  function zigzag(bars, devPct) {
    const pts = [];
    if (bars.length < 2) return pts;
    const dev = devPct / 100;
    let trend = 0, extI = 0, extP = bars[0].close;
    let hiI = 0, loI = 0;
    for (let i = 1; i < bars.length; i++) {
      const b = bars[i];
      if (trend === 0) {
        if (b.high > bars[hiI].high) hiI = i;
        if (b.low < bars[loI].low) loI = i;
        if (bars[hiI].high >= bars[loI].low * (1 + dev) && hiI > loI) { pts.push({ i: loI, price: bars[loI].low, type: 'L', time: bars[loI].time, confirmed: true }); trend = 1; extI = hiI; extP = bars[hiI].high; }
        else if (bars[loI].low <= bars[hiI].high * (1 - dev) && loI > hiI) { pts.push({ i: hiI, price: bars[hiI].high, type: 'H', time: bars[hiI].time, confirmed: true }); trend = -1; extI = loI; extP = bars[loI].low; }
        continue;
      }
      if (trend === 1) {
        if (b.high >= extP) { extP = b.high; extI = i; }
        else if (b.low <= extP * (1 - dev)) { pts.push({ i: extI, price: extP, type: 'H', time: bars[extI].time, confirmed: true }); trend = -1; extP = b.low; extI = i; }
      } else {
        if (b.low <= extP) { extP = b.low; extI = i; }
        else if (b.high >= extP * (1 + dev)) { pts.push({ i: extI, price: extP, type: 'L', time: bars[extI].time, confirmed: true }); trend = 1; extP = b.high; extI = i; }
      }
    }
    if (trend !== 0) pts.push({ i: extI, price: extP, type: trend === 1 ? 'H' : 'L', time: bars[extI].time, confirmed: false });
    return pts;
  }

  /* ---------- auto Fibonacci ---------- */

  const FIB_RATIOS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618];
  /** Retracement of the latest zigzag swing: 0 at the newest pivot, 1 at the swing start. */
  function autoFib(bars, devPct, ratios) {
    const z = zigzag(bars, devPct || 3);
    if (z.length < 2) return null;
    const a = z[z.length - 2], b = z[z.length - 1];
    return { from: a, to: b, levels: (ratios || FIB_RATIOS).map(r => ({ ratio: r, price: b.price + (a.price - b.price) * r })) };
  }

  /* ---------- auto chart patterns ---------- */

  function lineAt(p1, p2, i) { return p1.price + (p2.price - p1.price) * (i - p1.i) / ((p2.i - p1.i) || 1); }

  /**
   * Heuristic chart patterns on zigzag pivots: double top/bottom, head & shoulders
   * (and inverse), ascending / descending / symmetrical triangles, rising / falling wedges.
   */
  function chartPatterns(bars, opts) {
    opts = opts || {};
    const dev = opts.dev || 2.5, tol = (opts.tolPct || dev * 0.35) / 100;
    const z = zigzag(bars, dev);
    const found = [];
    const close = i => bars[Math.min(i, bars.length - 1)].close;
    const lastI = bars.length - 1;
    const broke = (fromI, level, below) => { for (let k = fromI + 1; k <= lastI; k++) if (below ? bars[k].close < level : bars[k].close > level) return k; return -1; };
    const near = (a, b) => Math.abs(a - b) / ((a + b) / 2) <= tol;
    for (let k = 2; k < z.length; k++) {
      const [p1, p2, p3] = [z[k - 2], z[k - 1], z[k]];
      if (p1.type === 'H' && p3.type === 'H' && near(p1.price, p3.price)) {
        const bk = broke(p3.i, p2.price, true);
        found.push({ name: 'Double Top', dir: 'bear', points: [p1, p2, p3], lines: [[p1, p2], [p2, p3], [{ i: p1.i, price: p2.price }, { i: Math.max(p3.i, bk > 0 ? bk : lastI), price: p2.price }]], status: bk > 0 ? 'confirmed' : 'forming', end: p3.i });
      }
      if (p1.type === 'L' && p3.type === 'L' && near(p1.price, p3.price)) {
        const bk = broke(p3.i, p2.price, false);
        found.push({ name: 'Double Bottom', dir: 'bull', points: [p1, p2, p3], lines: [[p1, p2], [p2, p3], [{ i: p1.i, price: p2.price }, { i: Math.max(p3.i, bk > 0 ? bk : lastI), price: p2.price }]], status: bk > 0 ? 'confirmed' : 'forming', end: p3.i });
      }
      if (k >= 4) {
        const [a, b, c, d, e] = z.slice(k - 4, k + 1);
        if (a.type === 'H' && c.price > a.price && c.price > e.price && near(a.price, e.price) && Math.abs(b.price - d.price) / c.price < dev / 100) {
          const neckEnd = { i: lastI, price: lineAt(b, d, lastI) };
          const bk = (() => { for (let q = e.i + 1; q <= lastI; q++) if (bars[q].close < lineAt(b, d, q)) return q; return -1; })();
          found.push({ name: 'Head & Shoulders', dir: 'bear', points: [a, b, c, d, e], lines: [[a, b], [b, c], [c, d], [d, e], [b, neckEnd]], status: bk > 0 ? 'confirmed' : 'forming', end: e.i });
        }
        if (a.type === 'L' && c.price < a.price && c.price < e.price && near(a.price, e.price) && Math.abs(b.price - d.price) / c.price < dev / 100) {
          const neckEnd = { i: lastI, price: lineAt(b, d, lastI) };
          const bk = (() => { for (let q = e.i + 1; q <= lastI; q++) if (bars[q].close > lineAt(b, d, q)) return q; return -1; })();
          found.push({ name: 'Inverse Head & Shoulders', dir: 'bull', points: [a, b, c, d, e], lines: [[a, b], [b, c], [c, d], [d, e], [b, neckEnd]], status: bk > 0 ? 'confirmed' : 'forming', end: e.i });
        }
      }
      if (k >= 3) {
        const four = z.slice(k - 3, k + 1);
        const hs = four.filter(p => p.type === 'H'), ls = four.filter(p => p.type === 'L');
        if (hs.length === 2 && ls.length === 2 && four.every(q => q.confirmed)) {
          const [h1, h2] = hs, [l1, l2] = ls;
          const hSlope = (h2.price - h1.price) / h1.price, lSlope = (l2.price - l1.price) / l1.price;
          const flat = s => Math.abs(s) <= tol, end = Math.min(lastI, Math.max(h2.i, l2.i) + Math.round((Math.max(h2.i, l2.i) - Math.min(h1.i, l1.i)) * 0.5));
          const conv = lineAt(h1, h2, end) - lineAt(l1, l2, end) < (h1.price - l1.price);
          let name = null, dir = 'neutral';
          if (flat(hSlope) && lSlope > tol) { name = 'Ascending Triangle'; dir = 'bull'; }
          else if (hSlope < -tol && flat(lSlope)) { name = 'Descending Triangle'; dir = 'bear'; }
          else if (hSlope < -tol && lSlope > tol) { name = 'Symmetrical Triangle'; }
          else if (hSlope > tol && lSlope > tol && conv && lSlope > hSlope) { name = 'Rising Wedge'; dir = 'bear'; }
          else if (hSlope < -tol && lSlope < -tol && conv && hSlope < lSlope) { name = 'Falling Wedge'; dir = 'bull'; }
          if (name) found.push({ name, dir, points: four, lines: [[h1, { i: end, price: lineAt(h1, h2, end) }], [l1, { i: end, price: lineAt(l1, l2, end) }]], status: 'forming', end: Math.max(h2.i, l2.i) });
        }
      }
    }
    // keep the newest non-overlapping patterns; reversal patterns win over triangles
    const rank = f => (/Head/.test(f.name) ? 3 : /Double/.test(f.name) ? 2 : 1);
    found.sort((a, b) => rank(b) - rank(a) || b.end - a.end);
    const keep = [];
    for (const f of found) {
      const start = f.points[0].i;
      if (keep.some(k => !(f.end < k.points[0].i || start > k.end))) continue;
      keep.push(f);
      if (keep.length >= (opts.max || 8)) break;
    }
    return keep.sort((a, b) => a.points[0].i - b.points[0].i);
  }

  /* ---------- volume profile ---------- */

  function valueArea(vols, poc, pct) {
    const total = vols.reduce((s, v) => s + v, 0);
    let lo = poc, hi = poc, acc = vols[poc] || 0;
    while (acc < total * pct && (lo > 0 || hi < vols.length - 1)) {
      const below = lo > 0 ? vols[lo - 1] : -1, above = hi < vols.length - 1 ? vols[hi + 1] : -1;
      if (above >= below) { hi++; acc += vols[hi]; } else { lo--; acc += vols[lo]; }
    }
    return { lo, hi };
  }

  /** Volume by price over bars[from..to]. Each bar's volume is spread across the rows it touched. */
  function volumeProfile(bars, from, to, rows, vaPct) {
    rows = rows || 24; vaPct = vaPct || 0.7;
    from = Math.max(0, from | 0); to = Math.min(bars.length - 1, to == null ? bars.length - 1 : to | 0);
    if (to < from) return null;
    let lo = Infinity, hi = -Infinity;
    for (let i = from; i <= to; i++) { lo = Math.min(lo, bars[i].low); hi = Math.max(hi, bars[i].high); }
    if (!(hi > lo)) return null;
    const h = (hi - lo) / rows;
    const out = Array.from({ length: rows }, (_, k) => ({ lo: lo + k * h, hi: lo + (k + 1) * h, vol: 0, up: 0, dn: 0 }));
    for (let i = from; i <= to; i++) {
      const b = bars[i], v = b.volume || 0;
      if (!v) continue;
      const span = Math.max(b.high - b.low, h * 1e-9);
      const r0 = Math.max(0, Math.min(rows - 1, Math.floor((b.low - lo) / h))), r1 = Math.max(0, Math.min(rows - 1, Math.floor((b.high - lo) / h)));
      for (let r = r0; r <= r1; r++) {
        const ov = b.high === b.low ? 1 : Math.max(0, Math.min(b.high, out[r].hi) - Math.max(b.low, out[r].lo)) / span;
        const part = r0 === r1 ? v : v * ov;
        out[r].vol += part;
        if (b.close >= b.open) out[r].up += part; else out[r].dn += part;
      }
    }
    let poc = 0;
    out.forEach((r, k) => { if (r.vol > out[poc].vol) poc = k; });
    const va = valueArea(out.map(r => r.vol), poc, vaPct);
    return { rows: out, poc, pocPrice: (out[poc].lo + out[poc].hi) / 2, vah: out[va.hi].hi, val: out[va.lo].lo, max: out[poc].vol, from, to };
  }

  /* ---------- TPO / market profile ---------- */

  const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXabcdefghijklmnopqrstuvwx';
  /** One profile per session (UTC day by default). bars should be ~30m bars. */
  function tpo(bars, opts) {
    opts = opts || {};
    const sessionSec = opts.sessionSec || 86400, vaPct = opts.vaPct || 0.7;
    const sessions = [];
    let cur = null;
    for (let i = 0; i < bars.length; i++) {
      const key = Math.floor(bars[i].time / sessionSec);
      if (!cur || cur.key !== key) { cur = { key, start: key * sessionSec, i0: i, i1: i, bars: [] }; sessions.push(cur); }
      cur.i1 = i; cur.bars.push(bars[i]);
    }
    let step = opts.step;
    if (!step) {
      const ranges = sessions.map(s => Math.max(...s.bars.map(b => b.high)) - Math.min(...s.bars.map(b => b.low))).filter(r => r > 0);
      const avg = ranges.reduce((a, b) => a + b, 0) / (ranges.length || 1) || 1;
      const raw = avg / (opts.rows || 30), p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
      step = (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
    }
    return sessions.map(s => {
      const rows = new Map();
      s.bars.forEach((b, k) => {
        const letter = LETTERS[k % LETTERS.length];
        for (let r = Math.floor(b.low / step); r <= Math.floor(b.high / step); r++) {
          const row = rows.get(r) || { count: 0, letters: '' };
          row.count++; row.letters += letter; rows.set(r, row);
        }
      });
      const keys = [...rows.keys()].sort((a, b) => a - b);
      const counts = keys.map(k => rows.get(k).count);
      let poc = 0, mid = (keys.length - 1) / 2;
      counts.forEach((c, k) => { if (c > counts[poc] || (c === counts[poc] && Math.abs(k - mid) < Math.abs(poc - mid))) poc = k; });
      const va = valueArea(counts, poc, vaPct);
      const ib = s.bars.slice(0, 2);
      return {
        start: s.start, i0: s.i0, i1: s.i1, step, rows: keys.map((k, j) => ({ price: k * step, count: counts[j], letters: rows.get(k).letters })),
        poc: keys[poc] * step, vah: keys[va.hi] * step + step, val: keys[va.lo] * step,
        ibHigh: Math.max(...ib.map(b => b.high)), ibLow: Math.min(...ib.map(b => b.low)), open: s.bars[0].open, close: s.bars[s.bars.length - 1].close
      };
    });
  }

  /* ---------- volume footprint ---------- */

  /** trades [{t ms, p, q, m}] → Map(barTime → {rows: Map(rowIdx→{buy, sell}), buy, sell, delta}). */
  function footprint(trades, barTimes, periodSec, rowSize) {
    const out = new Map();
    if (!barTimes.length || !(rowSize > 0)) return out;
    let j = 0;
    for (const tr of trades) {
      const ts = tr.t / 1000;
      while (j + 1 < barTimes.length && barTimes[j + 1] <= ts) j++;
      if (ts < barTimes[j] || ts >= barTimes[j] + periodSec) continue;
      const bt = barTimes[j];
      let fp = out.get(bt);
      if (!fp) { fp = { rows: new Map(), buy: 0, sell: 0, delta: 0 }; out.set(bt, fp); }
      const r = Math.floor(tr.p / rowSize);
      const row = fp.rows.get(r) || { buy: 0, sell: 0 };
      if (tr.m) { row.sell += tr.q; fp.sell += tr.q; } else { row.buy += tr.q; fp.buy += tr.q; }
      fp.rows.set(r, row);
      fp.delta = fp.buy - fp.sell;
    }
    return out;
  }

  /* ---------- backtester ---------- */

  const truthy = v => Number.isFinite(v) && v !== 0;

  /**
   * Bar-close signals, next-bar-open fills (no look-ahead). Optional stop-loss /
   * take-profit in % of entry, checked against each bar's high/low. When both
   * are touched inside one bar the order is unknown: `resolve[i]` ('sl'|'tp')
   * from lower-timeframe data decides, otherwise `intrabar` (pessimistic → stop first).
   */
  function backtest(bars, signals, opts) {
    const o = Object.assign({ capital: 10000, sizePct: 100, commission: 0.04, slippage: 0, sl: 0, tp: 0, direction: 'both', intrabar: 'pessimistic', resolve: {}, barsPerYear: 365 }, opts || {});
    const n = bars.length, trades = [], equity = [], ambiguous = [];
    const S = k => (signals[k] || []);
    let cash = o.capital, pos = null, peak = o.capital, maxDD = 0, maxDDPct = 0, fees = 0, inMarket = 0;
    const slip = (p, side, entering) => p * (1 + (o.slippage / 100) * ((side === 'long') === entering ? 1 : -1));
    const open = (side, i, price, reason) => {
      const fill = slip(price, side, true);
      const eq = cash;
      const notional = eq * o.sizePct / 100;
      if (!(notional > 0)) return;
      const qty = notional / fill, fee = notional * o.commission / 100;
      cash -= fee; fees += fee;
      pos = { side, qty, entry: fill, entryIdx: i, entryTime: bars[i].time, fee, reason };
      pos.sl = o.sl > 0 ? (side === 'long' ? fill * (1 - o.sl / 100) : fill * (1 + o.sl / 100)) : null;
      pos.tp = o.tp > 0 ? (side === 'long' ? fill * (1 + o.tp / 100) : fill * (1 - o.tp / 100)) : null;
    };
    const close = (i, price, reason) => {
      const fill = slip(price, pos.side, false);
      const fee = fill * pos.qty * o.commission / 100;
      const gross = pos.side === 'long' ? (fill - pos.entry) * pos.qty : (pos.entry - fill) * pos.qty;
      cash += gross - fee; fees += fee;
      const pnl = gross - fee - pos.fee;
      trades.push({ dir: pos.side, entryIdx: pos.entryIdx, entryTime: pos.entryTime, entryPrice: pos.entry, exitIdx: i, exitTime: bars[i].time, exitPrice: fill, qty: pos.qty, pnl, pnlPct: pnl / (pos.entry * pos.qty) * 100, fees: fee + pos.fee, reason, bars: i - pos.entryIdx + 1, cumPnl: cash - o.capital });
      pos = null;
    };
    const allowLong = o.direction !== 'short', allowShort = o.direction !== 'long';
    for (let i = 0; i < n; i++) {
      const b = bars[i];
      if (i > 0) {
        const k = i - 1;
        if (pos && pos.side === 'long' && (truthy(S('longExit')[k]) || (allowShort && truthy(S('shortEntry')[k])))) close(i, b.open, truthy(S('longExit')[k]) ? 'signal' : 'reverse');
        if (pos && pos.side === 'short' && (truthy(S('shortExit')[k]) || (allowLong && truthy(S('longEntry')[k])))) close(i, b.open, truthy(S('shortExit')[k]) ? 'signal' : 'reverse');
        if (!pos && allowLong && truthy(S('longEntry')[k])) open('long', i, b.open, 'signal');
        else if (!pos && allowShort && truthy(S('shortEntry')[k])) open('short', i, b.open, 'signal');
      }
      if (pos && (pos.sl != null || pos.tp != null)) {
        const L = pos.side === 'long';
        const gapSL = pos.sl != null && (L ? b.open <= pos.sl : b.open >= pos.sl) && i > pos.entryIdx;
        const gapTP = pos.tp != null && (L ? b.open >= pos.tp : b.open <= pos.tp) && i > pos.entryIdx;
        const hitSL = pos.sl != null && (L ? b.low <= pos.sl : b.high >= pos.sl);
        const hitTP = pos.tp != null && (L ? b.high >= pos.tp : b.low <= pos.tp);
        if (gapSL) close(i, b.open, 'sl');
        else if (gapTP) close(i, b.open, 'tp');
        else if (hitSL && hitTP) {
          let first = o.resolve[i];
          if (!first) { ambiguous.push({ i, time: b.time, side: pos.side, sl: pos.sl, tp: pos.tp }); first = o.intrabar === 'optimistic' ? 'tp' : 'sl'; }
          close(i, first === 'tp' ? pos.tp : pos.sl, first);
        } else if (hitSL) close(i, pos.sl, 'sl');
        else if (hitTP) close(i, pos.tp, 'tp');
      }
      if (pos) inMarket++;
      const mtm = pos ? (pos.side === 'long' ? (b.close - pos.entry) * pos.qty : (pos.entry - b.close) * pos.qty) : 0;
      const eq = cash + mtm;
      equity.push({ time: b.time, value: eq });
      peak = Math.max(peak, eq);
      if (peak - eq > maxDD) maxDD = peak - eq;
      if (peak > 0 && (peak - eq) / peak * 100 > maxDDPct) maxDDPct = (peak - eq) / peak * 100;
    }
    if (pos && n) close(n - 1, bars[n - 1].close, 'end');
    const finalEq = n ? cash : o.capital;
    const wins = trades.filter(t => t.pnl > 0), losses = trades.filter(t => t.pnl <= 0);
    const gp = wins.reduce((s, t) => s + t.pnl, 0), gl = -losses.reduce((s, t) => s + t.pnl, 0);
    const rets = equity.map((e, i) => (i ? e.value / equity[i - 1].value - 1 : 0)).slice(1);
    const mean = rets.reduce((s, r) => s + r, 0) / (rets.length || 1);
    const sd = Math.sqrt(rets.reduce((s, r) => s + (r - mean) * (r - mean), 0) / (rets.length || 1));
    const dsd = Math.sqrt(rets.reduce((s, r) => s + (r < 0 ? r * r : 0), 0) / (rets.length || 1));
    const stats = {
      netProfit: finalEq - o.capital, netPct: (finalEq / o.capital - 1) * 100, grossProfit: gp, grossLoss: gl,
      profitFactor: gl > 0 ? gp / gl : (gp > 0 ? Infinity : 0), trades: trades.length, wins: wins.length, losses: losses.length,
      winRate: trades.length ? wins.length / trades.length * 100 : 0, avgTrade: trades.length ? (finalEq - o.capital) / trades.length : 0,
      avgWin: wins.length ? gp / wins.length : 0, avgLoss: losses.length ? -gl / losses.length : 0,
      largestWin: wins.length ? Math.max(...wins.map(t => t.pnl)) : 0, largestLoss: losses.length ? Math.min(...losses.map(t => t.pnl)) : 0,
      maxDrawdown: maxDD, maxDrawdownPct: maxDDPct, sharpe: sd > 0 ? mean / sd * Math.sqrt(o.barsPerYear) : 0, sortino: dsd > 0 ? mean / dsd * Math.sqrt(o.barsPerYear) : 0,
      buyHoldPct: n ? (bars[n - 1].close / bars[0].open - 1) * 100 : 0, avgBars: trades.length ? trades.reduce((s, t) => s + t.bars, 0) / trades.length : 0,
      commission: fees, longs: trades.filter(t => t.dir === 'long').length, shorts: trades.filter(t => t.dir === 'short').length,
      exposurePct: n ? inMarket / n * 100 : 0, finalEquity: finalEq, ambiguousBars: ambiguous.length
    };
    return { trades, equity, stats, ambiguous };
  }

  /** Walk lower-timeframe bars to see whether stop or target was touched first. */
  function resolveIntrabar(ltfBars, side, sl, tp) {
    for (const b of ltfBars) {
      const hitSL = side === 'long' ? b.low <= sl : b.high >= sl;
      const hitTP = side === 'long' ? b.high >= tp : b.low <= tp;
      if (hitSL && hitTP) return b.close >= b.open === (side === 'long') ? 'sl' : 'tp';
      if (hitSL) return 'sl';
      if (hitTP) return 'tp';
    }
    return null;
  }

  /** Ready-made TKScript strategies for the strategy tester. */
  const STRATEGIES = {
    ma_cross: { name: 'EMA crossover 9/21', code: 'fast = ema(close, 9)\nslow = ema(close, 21)\nlong_entry = crossover(fast, slow)\nlong_exit = crossunder(fast, slow)\nshort_entry = crossunder(fast, slow)\nshort_exit = crossover(fast, slow)' },
    rsi_rev: { name: 'RSI mean reversion 30/70', code: 'r = rsi(close, 14)\nlong_entry = crossover(r, 30)\nlong_exit = crossover(r, 55)\nshort_entry = crossunder(r, 70)\nshort_exit = crossunder(r, 45)' },
    bb_break: { name: 'Bollinger breakout', code: 'up = bb_upper(close, 20, 2)\nlo = bb_lower(close, 20, 2)\nmid = sma(close, 20)\nlong_entry = crossover(close, up)\nlong_exit = crossunder(close, mid)\nshort_entry = crossunder(close, lo)\nshort_exit = crossover(close, mid)' },
    supertrend: { name: 'Supertrend 10/3', code: 'd = supertrend_dir(10, 3)\nlong_entry = d == 1 and d[1] == -1\nlong_exit = d == -1\nshort_entry = d == -1 and d[1] == 1\nshort_exit = d == 1' },
    macd: { name: 'MACD signal cross', code: 'm = macd(close, 12, 26)\ns = macd_signal(close, 12, 26, 9)\nlong_entry = crossover(m, s) and close > ema(close, 200)\nlong_exit = crossunder(m, s)\nshort_entry = crossunder(m, s) and close < ema(close, 200)\nshort_exit = crossover(m, s)' },
    donchian: { name: 'Donchian 20 breakout (turtle)', code: 'hh = highest(high, 20)[1]\nll = lowest(low, 20)[1]\nlong_entry = close > hh\nlong_exit = close < lowest(low, 10)[1]\nshort_entry = close < ll\nshort_exit = close > highest(high, 10)[1]' }
  };

  return { CANDLE_NAMES, candlePatterns, pivots, zigzag, FIB_RATIOS, autoFib, chartPatterns, volumeProfile, tpo, footprint, backtest, resolveIntrabar, STRATEGIES };
});
