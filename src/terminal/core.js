/**
 * TK Pro Terminal — core.js
 * Pure helpers shared by the terminal (no DOM, no network): interval parsing,
 * bar aggregation (custom / second intervals), tick bars, alternative chart
 * types (Heikin Ashi, Renko, Line Break, Kagi, Point & Figure, Range bars),
 * spread formulas (BTCUSDT/ETHUSDT), CSV export and number formatting.
 * Works in the browser (window.TKCore) and in Node/Jest (require).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TKCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400, WEEK = 604800;
  const UNIT_SEC = { s: 1, m: 60, h: 3600, d: DAY, w: WEEK, M: 30 * DAY };
  const NATIVE = {
    spot: ['1s', '1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1d', '3d', '1w', '1M'],
    futures: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1d', '3d', '1w', '1M']
  };
  const BASE_STEPS = { s: [1], m: [30, 15, 5, 3, 1], h: [12, 8, 6, 4, 2, 1], d: [3, 1], w: [1], M: [1] };
  /** Monday 1970-01-05 00:00 UTC — weekly buckets start on Monday like Binance. */
  const WEEK_ALIGN = 4 * DAY;

  /**
   * Parse "15s", "7m", "4H", "1D", "2W", "1M", "100T" into a description.
   * Case matters only for m (minute) vs M (month).
   * @returns {{kind:'time',n:number,unit:string,sec:number,code:string,label:string,base:string,factor:number}|{kind:'tick',n:number,label:string,code:string}}
   */
  function parseInterval(input, market) {
    const raw = String(input || '').trim();
    const tick = /^(\d+)\s*(t|T|tick|ticks)$/.exec(raw);
    if (tick) {
      const n = +tick[1];
      if (n < 1 || n > 100000) throw new Error('interval-range');
      return { kind: 'tick', n, code: n + 'T', label: n + 'T' };
    }
    const m = /^(\d+)\s*([smhdwSHDWM])$/.exec(raw);
    if (!m) throw new Error('interval-format');
    const n = +m[1];
    let unit = m[2];
    if (unit !== 'M') unit = unit.toLowerCase();
    if (n < 1 || n > (unit === 's' ? 3600 : 1000)) throw new Error('interval-range');
    const mk = market === 'futures' ? 'futures' : 'spot';
    if (unit === 's' && mk === 'futures') throw new Error('seconds-spot-only');
    const code = n + unit;
    let base = null, factor = 1;
    if (NATIVE[mk].includes(code)) base = code;
    else {
      for (const step of BASE_STEPS[unit]) {
        if (n % step === 0 && NATIVE[mk].includes(step + unit)) { base = step + unit; factor = n / step; break; }
      }
    }
    if (!base) throw new Error('interval-format');
    const label = unit === 'm' || unit === 's' ? code : n + unit.toUpperCase();
    return { kind: 'time', n, unit, sec: n * UNIT_SEC[unit], code, label, base, factor };
  }

  /** Start (unix seconds, UTC) of the bucket that contains time t for an interval. */
  function bucketStart(t, iv) {
    if (iv.unit === 'M') {
      const d = new Date(t * 1000);
      const idx = d.getUTCFullYear() * 12 + d.getUTCMonth();
      const b = Math.floor(idx / iv.n) * iv.n;
      return Date.UTC(Math.floor(b / 12), b % 12, 1) / 1000;
    }
    if (iv.unit === 'w') {
      const p = iv.n * WEEK;
      return Math.floor((t - WEEK_ALIGN) / p) * p + WEEK_ALIGN;
    }
    const p = iv.sec;
    return Math.floor(t / p) * p;
  }

  function mergeInto(acc, b) {
    acc.high = Math.max(acc.high, b.high);
    acc.low = Math.min(acc.low, b.low);
    acc.close = b.close;
    acc.volume = (acc.volume || 0) + (b.volume || 0);
    acc.buyVolume = (acc.buyVolume || 0) + (b.buyVolume || 0);
    acc.trades = (acc.trades || 0) + (b.trades || 0);
    return acc;
  }
  function cloneBar(b, time) {
    return { time: time == null ? b.time : time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume || 0, buyVolume: b.buyVolume || 0, trades: b.trades || 0 };
  }

  /** Aggregate base bars (sorted by time) into the interval's buckets. */
  function aggregateBars(bars, iv) {
    if (!iv || iv.kind !== 'time' || iv.factor === 1) return bars.map(b => cloneBar(b));
    const out = [];
    let cur = null;
    for (const b of bars) {
      const s = bucketStart(b.time, iv);
      if (cur && cur.time === s) mergeInto(cur, b);
      else { cur = cloneBar(b, s); out.push(cur); }
    }
    return out;
  }

  /** Insert or replace a bar in a time-sorted array. Returns 'update' | 'append' | 'insert'. */
  function upsertBar(bars, bar) {
    const last = bars[bars.length - 1];
    if (!last || bar.time > last.time) { bars.push(bar); return 'append'; }
    if (bar.time === last.time) { bars[bars.length - 1] = bar; return 'update'; }
    const i = indexAtOrBefore(bars, bar.time);
    if (i >= 0 && bars[i].time === bar.time) { bars[i] = bar; return 'update'; }
    bars.splice(i + 1, 0, bar);
    return 'insert';
  }

  /**
   * Apply a live base-interval bar to both the base array and the aggregated array.
   * Returns the aggregated bar that changed.
   */
  function applyBaseUpdate(baseBars, outBars, bar, iv) {
    upsertBar(baseBars, bar);
    if (!iv || iv.kind !== 'time' || iv.factor === 1) { const c = cloneBar(bar); upsertBar(outBars, c); return c; }
    const s = bucketStart(bar.time, iv);
    let agg = null;
    for (let i = baseBars.length - 1; i >= 0; i--) {
      const b = baseBars[i];
      if (bucketStart(b.time, iv) !== s) { if (b.time < s) break; continue; }
      if (!agg) agg = cloneBar(b, s);
      else {
        // walking backwards: b is older, so its open wins and close stays
        agg.open = b.open;
        agg.high = Math.max(agg.high, b.high);
        agg.low = Math.min(agg.low, b.low);
        agg.volume += b.volume || 0;
        agg.buyVolume += b.buyVolume || 0;
        agg.trades += b.trades || 0;
      }
    }
    upsertBar(outBars, agg);
    return agg;
  }

  /** Index of the last element whose .time (or value) <= t, -1 if none. */
  function indexAtOrBefore(arr, t, key) {
    let lo = 0, hi = arr.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const v = key === false ? arr[mid] : arr[mid].time;
      if (v <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  /** Map higher-timeframe values onto lower-timeframe times (step function, no look-ahead past the HTF bar). */
  function mapHTF(htfTimes, values, ltfTimes) {
    const out = new Array(ltfTimes.length).fill(NaN);
    let j = 0;
    for (let i = 0; i < ltfTimes.length; i++) {
      while (j + 1 < htfTimes.length && htfTimes[j + 1] <= ltfTimes[i]) j++;
      if (htfTimes.length && htfTimes[j] <= ltfTimes[i]) out[i] = values[j];
    }
    return out;
  }

  /* ---------- tick bars ---------- */

  /** Build bars of n trades each. trades: [{t (ms), p, q, m (buyer is maker)}] sorted by time. */
  class TickBarBuilder {
    constructor(n) { this.n = n; this.bars = []; this.count = 0; }
    push(tr) {
      const last = this.bars[this.bars.length - 1];
      const buy = tr.m ? 0 : tr.q;
      if (!last || this.count >= this.n) {
        const bar = { time: Math.floor(tr.t / 1000), open: tr.p, high: tr.p, low: tr.p, close: tr.p, volume: tr.q, buyVolume: buy, trades: 1 };
        this.bars.push(bar); this.count = 1;
        return { bar, isNew: true };
      }
      last.high = Math.max(last.high, tr.p); last.low = Math.min(last.low, tr.p); last.close = tr.p;
      last.volume += tr.q; last.buyVolume += buy; last.trades += 1; this.count += 1;
      return { bar: last, isNew: false };
    }
  }
  function tickBars(trades, n) {
    const b = new TickBarBuilder(n);
    for (const t of trades) b.push(t);
    return b.bars;
  }

  /* ---------- alternative chart types ---------- */

  function heikinAshi(bars) {
    const out = [];
    let po = NaN, pc = NaN;
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const close = (b.open + b.high + b.low + b.close) / 4;
      const open = i === 0 ? (b.open + b.close) / 2 : (po + pc) / 2;
      out.push({ time: b.time, open, high: Math.max(b.high, open, close), low: Math.min(b.low, open, close), close, volume: b.volume, buyVolume: b.buyVolume });
      po = open; pc = close;
    }
    return out;
  }

  /** A "nice" box size near 1/2 ATR(14) of the bars, for Renko / P&F / Range defaults. */
  function autoBox(bars) {
    if (!bars.length) return 1;
    const n = Math.min(bars.length, 200);
    let s = 0;
    for (let i = bars.length - n; i < bars.length; i++) s += bars[i].high - bars[i].low;
    const target = (s / n) * 0.5 || bars[bars.length - 1].close * 0.002 || 1;
    const p = Math.pow(10, Math.floor(Math.log10(target)));
    const f = target / p;
    const nice = f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10;
    return nice * p;
  }

  /** Classic Renko from closes. A reversal needs two boxes. */
  function renko(bars, box) {
    const out = [];
    if (!bars.length || !(box > 0)) return out;
    let base = Math.round(bars[0].close / box) * box;
    let dir = 0;
    let vol = 0;
    for (const b of bars) {
      vol += b.volume || 0;
      const c = b.close;
      for (let guard = 0; guard < 10000; guard++) {
        if (dir >= 0 && c >= base + box) {
          out.push({ time: b.time, open: base, high: base + box, low: base, close: base + box, volume: vol }); base += box; dir = 1; vol = 0;
        } else if (dir <= 0 && c <= base - box) {
          out.push({ time: b.time, open: base, high: base, low: base - box, close: base - box, volume: vol }); base -= box; dir = -1; vol = 0;
        } else if (dir === 1 && c <= base - 2 * box) {
          const top = base - box;
          out.push({ time: b.time, open: top, high: top, low: top - box, close: top - box, volume: vol }); base = top - box; dir = -1; vol = 0;
        } else if (dir === -1 && c >= base + 2 * box) {
          const bot = base + box;
          out.push({ time: b.time, open: bot, high: bot + box, low: bot, close: bot + box, volume: vol }); base = bot + box; dir = 1; vol = 0;
        } else break;
      }
    }
    return out;
  }

  /** Three-line break (n configurable). */
  function lineBreak(bars, n) {
    n = n || 3;
    const out = [];
    if (!bars.length) return out;
    let vol = 0;
    let lastClose = bars[0].close;
    for (let i = 1; i < bars.length; i++) {
      const b = bars[i], c = b.close;
      vol += b.volume || 0;
      if (!out.length) {
        if (c !== lastClose) { out.push(mk(lastClose, c, b.time)); }
        continue;
      }
      const last = out[out.length - 1];
      const up = last.close > last.open;
      const recent = out.slice(-n);
      const hi = Math.max(...recent.map(x => x.high)), lo = Math.min(...recent.map(x => x.low));
      if (up) {
        if (c > last.close) out.push(mk(last.close, c, b.time));
        else if (c < lo) out.push(mk(last.open, c, b.time));
      } else {
        if (c < last.close) out.push(mk(last.close, c, b.time));
        else if (c > hi) out.push(mk(last.open, c, b.time));
      }
    }
    function mk(o, c, t) { const r = { time: t, open: o, close: c, high: Math.max(o, c), low: Math.min(o, c), volume: vol }; vol = 0; return r; }
    return out;
  }

  /**
   * Kagi lines. reversal: absolute price amount, or percent when pct=true.
   * Returns line points {time, value, color} where colour flips yang/yin
   * when a shoulder / waist is broken.
   */
  function kagi(bars, reversal, pct, colors) {
    colors = colors || { yang: '#8cc49a', yin: '#d98a8a' };
    const pts = [];
    if (!bars.length) return pts;
    let dir = 0, extreme = bars[0].close, thick = true;
    let lastShoulder = Infinity, lastWaist = -Infinity;
    pts.push({ time: bars[0].time, value: extreme, color: colors.yang });
    for (let i = 1; i < bars.length; i++) {
      const b = bars[i], c = b.close;
      const rev = pct ? extreme * reversal / 100 : reversal;
      if (dir >= 0 && c > extreme) { extreme = c; dir = 1; if (c > lastShoulder) thick = true; pts[pts.length - 1] = { time: pts[pts.length - 1].time, value: extreme, color: thick ? colors.yang : colors.yin }; continue; }
      if (dir <= 0 && c < extreme) { extreme = c; dir = -1; if (c < lastWaist) thick = false; pts[pts.length - 1] = { time: pts[pts.length - 1].time, value: extreme, color: thick ? colors.yang : colors.yin }; continue; }
      if (dir >= 0 && c <= extreme - rev) { lastShoulder = extreme; dir = -1; extreme = c; if (c < lastWaist) thick = false; pts.push({ time: b.time, value: c, color: thick ? colors.yang : colors.yin }); continue; }
      if (dir <= 0 && c >= extreme + rev) { lastWaist = extreme; dir = 1; extreme = c; if (c > lastShoulder) thick = true; pts.push({ time: b.time, value: c, color: thick ? colors.yang : colors.yin }); continue; }
    }
    return pts;
  }

  /**
   * Point & Figure columns from high/low. Each column becomes a bar:
   * X column: open=low, close=high; O column: open=high, close=low.
   */
  function pointFigure(bars, box, reversal) {
    reversal = reversal || 3;
    const cols = [];
    if (!bars.length || !(box > 0)) return cols;
    const fl = v => Math.floor(v / box) * box, ce = v => Math.ceil(v / box) * box;
    let col = null;
    for (const b of bars) {
      if (!col) { col = { x: b.close >= b.open, top: ce(b.high), bot: fl(b.low), time: b.time, volume: 0 }; cols.push(col); }
      col.volume += b.volume || 0;
      if (col.x) {
        if (ce(b.high) > col.top) col.top = ce(b.high);
        else if (fl(b.low) <= col.top - (reversal + 0) * box) { col = { x: false, top: col.top - box, bot: fl(b.low), time: b.time, volume: 0 }; cols.push(col); }
      } else {
        if (fl(b.low) < col.bot) col.bot = fl(b.low);
        else if (ce(b.high) >= col.bot + reversal * box) { col = { x: true, top: ce(b.high), bot: col.bot + box, time: b.time, volume: 0 }; cols.push(col); }
      }
    }
    return cols.map(c => ({ time: c.time, open: c.x ? c.bot : c.top, close: c.x ? c.top : c.bot, high: c.top, low: c.bot, volume: c.volume, pf: c.x ? 'X' : 'O', boxes: Math.round((c.top - c.bot) / box) + 1 }));
  }

  /**
   * Range bars built from an approximated price path inside each source bar
   * (bullish bar: O→L→H→C, bearish: O→H→L→C). Every bar spans exactly `range`.
   */
  function rangeBars(bars, range) {
    const out = [];
    if (!bars.length || !(range > 0)) return out;
    let cur = null;
    const touch = (p, t, v) => {
      if (!cur) { cur = { time: t, open: p, high: p, low: p, close: p, volume: 0 }; out.push(cur); }
      // walk in steps no larger than the remaining room, closing bars at their boundary
      for (let guard = 0; guard < 100000; guard++) {
        if (p > cur.high) {
          if (p - cur.low >= range) {
            const lim = cur.low + range; cur.high = lim; cur.close = lim;
            cur = { time: t, open: lim, high: lim, low: lim, close: lim, volume: 0 }; out.push(cur); continue;
          }
          cur.high = p;
        } else if (p < cur.low) {
          if (cur.high - p >= range) {
            const lim = cur.high - range; cur.low = lim; cur.close = lim;
            cur = { time: t, open: lim, high: lim, low: lim, close: lim, volume: 0 }; out.push(cur); continue;
          }
          cur.low = p;
        }
        break;
      }
      cur.close = p; cur.volume += v;
    };
    for (const b of bars) {
      const path = b.close >= b.open ? [b.open, b.low, b.high, b.close] : [b.open, b.high, b.low, b.close];
      const v = (b.volume || 0) / 4;
      for (const p of path) touch(p, b.time, v);
    }
    return out;
  }

  /** Give synthetic, strictly increasing times to non-time-based bars; keeps real times aside for labels. */
  const SYNTH_BASE = 946684800; // 2000-01-01, only used internally
  function toSynthetic(items, step) {
    step = step || 60;
    const realTimes = [];
    const out = items.map((b, i) => { realTimes.push(b.time); return Object.assign({}, b, { time: SYNTH_BASE + i * step }); });
    return { bars: out, realTimes, step };
  }

  /* ---------- spread formulas: BTCUSDT/ETHUSDT, (SOLUSDT+AVAXUSDT)/2 ---------- */

  function isFormula(s) { return /[+\-*/^()]/.test(String(s || '')); }

  function tokenizeFormula(s) {
    const out = [];
    let i = 0;
    s = String(s);
    while (i < s.length) {
      const ch = s[i];
      if (/\s/.test(ch)) { i++; continue; }
      if ('+-*/^()'.includes(ch)) { out.push({ t: 'op', v: ch }); i++; continue; }
      const m = /^[A-Za-z0-9_.:]+/.exec(s.slice(i));
      if (!m) throw new Error('formula-char:' + ch);
      const w = m[0];
      if (/^\d+(\.\d+)?$/.test(w)) out.push({ t: 'num', v: +w });
      else out.push({ t: 'sym', v: w.toUpperCase() });
      i += w.length;
    }
    return out;
  }

  function parseFormula(s) {
    if (String(s).length > 300) throw new Error('formula-length');
    const tk = tokenizeFormula(s);
    let p = 0;
    const peek = () => tk[p];
    const eat = v => { const t = tk[p]; if (!t || (v && t.v !== v)) throw new Error('formula-syntax'); p++; return t; };
    function expr() { let a = term(); while (peek() && (peek().v === '+' || peek().v === '-')) { const op = eat().v; a = { type: 'bin', op, a, b: term() }; } return a; }
    function term() { let a = power(); while (peek() && (peek().v === '*' || peek().v === '/')) { const op = eat().v; a = { type: 'bin', op, a, b: power() }; } return a; }
    function power() { const a = unary(); if (peek() && peek().v === '^') { eat('^'); return { type: 'bin', op: '^', a, b: power() }; } return a; }
    function unary() { if (peek() && peek().v === '-') { eat('-'); return { type: 'neg', a: unary() }; } return primary(); }
    function primary() {
      const t = peek();
      if (!t) throw new Error('formula-syntax');
      if (t.t === 'num') { p++; return { type: 'num', v: t.v }; }
      if (t.t === 'sym') { p++; return { type: 'sym', name: t.v }; }
      if (t.v === '(') { eat('('); const e = expr(); eat(')'); return e; }
      throw new Error('formula-syntax');
    }
    const ast = expr();
    if (p !== tk.length) throw new Error('formula-syntax');
    return ast;
  }

  function formulaSymbols(ast, set) {
    set = set || new Set();
    if (ast.type === 'sym') set.add(ast.name);
    if (ast.a) formulaSymbols(ast.a, set);
    if (ast.b) formulaSymbols(ast.b, set);
    return [...set];
  }

  /** Evaluate a formula over bars of several symbols, on the times all symbols share. */
  function evalFormulaBars(ast, barsBySymbol) {
    const syms = formulaSymbols(ast);
    if (!syms.length) throw new Error('formula-no-symbol');
    const maps = {};
    for (const s of syms) {
      const arr = barsBySymbol[s] || [];
      const m = new Map();
      for (const b of arr) m.set(b.time, b);
      maps[s] = m;
    }
    const times = (barsBySymbol[syms[0]] || []).map(b => b.time).filter(t => syms.every(s => maps[s].has(t)));
    const ev = (n, field, t) => {
      switch (n.type) {
        case 'num': return n.v;
        case 'sym': return maps[n.name].get(t)[field];
        case 'neg': return -ev(n.a, field, t);
        default: {
          const a = ev(n.a, field, t), b = ev(n.b, field, t);
          switch (n.op) { case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': return b === 0 ? NaN : a / b; default: return Math.pow(a, b); }
        }
      }
    };
    const out = [];
    for (const t of times) {
      const o = ev(ast, 'open', t), h = ev(ast, 'high', t), l = ev(ast, 'low', t), c = ev(ast, 'close', t);
      if (![o, h, l, c].every(Number.isFinite)) continue;
      out.push({ time: t, open: o, high: Math.max(o, h, l, c), low: Math.min(o, h, l, c), close: c, volume: 0 });
    }
    return out;
  }

  /* ---------- CSV & formatting ---------- */

  function csvCell(v) {
    if (v == null || (typeof v === 'number' && !Number.isFinite(v))) return '';
    let s = String(v);
    // neutralise spreadsheet formula injection from symbol names / notes
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = "'" + s;
    return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCSV(header, rows) {
    return [header.map(csvCell).join(','), ...rows.map(r => r.map(csvCell).join(','))].join('\n');
  }

  function decimalsFor(v) {
    const a = Math.abs(v);
    if (!Number.isFinite(a) || a === 0) return 2;
    if (a >= 1000) return 2;
    if (a >= 10) return 3;
    if (a >= 1) return 4;
    if (a >= 0.01) return 6;
    return Math.min(10, Math.max(8, -Math.floor(Math.log10(a)) + 4));
  }
  function fmtPrice(v, d) {
    if (v == null || !Number.isFinite(+v)) return '—';
    d = d == null ? decimalsFor(v) : d;
    return (+v).toLocaleString('en-US', { minimumFractionDigits: Math.min(2, d), maximumFractionDigits: d });
  }
  function fmtCompact(v) {
    if (v == null || !Number.isFinite(+v)) return '—';
    const a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return (v / 1e3).toFixed(1) + 'K';
    return (+v).toFixed(a >= 10 ? 0 : 2);
  }
  function fmtPct(v, d) {
    if (v == null || !Number.isFinite(+v)) return '—';
    return (v > 0 ? '+' : '') + (+v).toFixed(d == null ? 2 : d) + '%';
  }
  function priceFormatFor(v) {
    const d = decimalsFor(v);
    return { type: 'price', precision: d, minMove: Math.pow(10, -d) };
  }

  /** "btcusdt", "BINANCE:BTCUSDT", "BTCUSDT.P" → {market, symbol, key}. */
  function parseSymbol(input) {
    let s = String(input || '').trim().toUpperCase().replace(/^BINANCE:/, '').replace(/\s+/g, '');
    let market = 'spot';
    if (/\.P$/.test(s)) { market = 'futures'; s = s.slice(0, -2); }
    else if (/PERP$/.test(s)) { market = 'futures'; s = s.replace(/PERP$/, ''); }
    s = s.replace(/[^A-Z0-9]/g, '');
    return { market, symbol: s, key: market === 'futures' ? s + '.P' : s };
  }

  return {
    UNIT_SEC, NATIVE, parseInterval, bucketStart, aggregateBars, upsertBar, applyBaseUpdate,
    indexAtOrBefore, mapHTF, TickBarBuilder, tickBars, heikinAshi, autoBox, renko, lineBreak, kagi,
    pointFigure, rangeBars, toSynthetic, SYNTH_BASE, isFormula, parseFormula, formulaSymbols,
    evalFormulaBars, toCSV, decimalsFor, fmtPrice, fmtCompact, fmtPct, priceFormatFor, parseSymbol
  };
});
