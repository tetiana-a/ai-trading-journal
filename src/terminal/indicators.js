/**
 * TK Pro Terminal — indicators.js
 * Indicator math (arrays in, arrays out, NaN = no value), an indicator registry
 * the chart reads its menus from, and TKScript: a small, sandboxed formula
 * language for custom indicators and strategies (no eval, no access to the page).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TKInd = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ok = v => typeof v === 'number' && Number.isFinite(v);
  const fill = n => new Array(n).fill(NaN);

  /* ---------- primitives ---------- */

  function sma(src, len) {
    const n = src.length, out = fill(n);
    let sum = 0, cnt = 0;
    for (let i = 0; i < n; i++) {
      const v = src[i];
      if (ok(v)) { sum += v; cnt++; } else { sum = 0; cnt = 0; }
      if (cnt > len) { sum -= src[i - len]; cnt = len; }
      if (cnt === len) out[i] = sum / len;
    }
    return out;
  }
  function emaAlpha(src, len, alpha) {
    const n = src.length, out = fill(n);
    let prev = NaN, seed = 0, cnt = 0;
    for (let i = 0; i < n; i++) {
      const v = src[i];
      if (!ok(v)) { if (!ok(prev)) { seed = 0; cnt = 0; } continue; }
      if (!ok(prev)) {
        seed += v; cnt++;
        if (cnt === len) { prev = seed / len; out[i] = prev; }
        continue;
      }
      prev = alpha * v + (1 - alpha) * prev;
      out[i] = prev;
    }
    return out;
  }
  const ema = (src, len) => emaAlpha(src, len, 2 / (len + 1));
  const rma = (src, len) => emaAlpha(src, len, 1 / len);
  function wma(src, len) {
    const n = src.length, out = fill(n), den = len * (len + 1) / 2;
    for (let i = len - 1; i < n; i++) {
      let s = 0, good = true;
      for (let k = 0; k < len; k++) { const v = src[i - k]; if (!ok(v)) { good = false; break; } s += v * (len - k); }
      if (good) out[i] = s / den;
    }
    return out;
  }
  const zip = (a, b, f) => a.map((v, i) => (ok(v) && ok(b[i]) ? f(v, b[i]) : NaN));
  function hma(src, len) {
    const h = Math.max(1, Math.floor(len / 2)), s = Math.max(1, Math.round(Math.sqrt(len)));
    return wma(zip(wma(src, h), wma(src, len), (a, b) => 2 * a - b), s);
  }
  function vwma(src, vol, len) { return zip(sma(zip(src, vol, (a, b) => a * b), len), sma(vol, len), (a, b) => (b ? a / b : NaN)); }
  function dema(src, len) { const e1 = ema(src, len); return zip(e1, ema(e1, len), (a, b) => 2 * a - b); }
  function tema(src, len) { const e1 = ema(src, len), e2 = ema(e1, len), e3 = ema(e2, len); return e1.map((v, i) => (ok(v) && ok(e2[i]) && ok(e3[i]) ? 3 * v - 3 * e2[i] + e3[i] : NaN)); }
  function stdev(src, len) {
    const m = sma(src, len), m2 = sma(src.map(v => (ok(v) ? v * v : NaN)), len);
    return m.map((v, i) => (ok(v) && ok(m2[i]) ? Math.sqrt(Math.max(0, m2[i] - v * v)) : NaN));
  }
  function extreme(src, len, cmp) {
    const n = src.length, out = fill(n), dq = [];
    for (let i = 0; i < n; i++) {
      while (dq.length && dq[0] <= i - len) dq.shift();
      if (ok(src[i])) { while (dq.length && cmp(src[i], src[dq[dq.length - 1]])) dq.pop(); dq.push(i); }
      if (i >= len - 1 && dq.length) out[i] = src[dq[0]];
    }
    return out;
  }
  const highest = (src, len) => extreme(src, len, (a, b) => a >= b);
  const lowest = (src, len) => extreme(src, len, (a, b) => a <= b);
  const shift = (src, k) => src.map((_, i) => (i - k >= 0 && i - k < src.length ? src[i - k] : NaN));
  const change = (src, k) => zip(src, shift(src, k || 1), (a, b) => a - b);
  const roc = (src, k) => zip(src, shift(src, k), (a, b) => (b ? 100 * (a - b) / b : NaN));
  function rsi(src, len) {
    const ch = change(src, 1);
    const up = rma(ch.map(v => (ok(v) ? Math.max(v, 0) : NaN)), len);
    const dn = rma(ch.map(v => (ok(v) ? Math.max(-v, 0) : NaN)), len);
    return up.map((u, i) => { const d = dn[i]; if (!ok(u) || !ok(d)) return NaN; if (d === 0) return u === 0 ? 50 : 100; return 100 - 100 / (1 + u / d); });
  }
  function trueRange(h, l, c) { return h.map((v, i) => (i === 0 ? v - l[i] : Math.max(v - l[i], Math.abs(v - c[i - 1]), Math.abs(l[i] - c[i - 1])))); }
  const atr = (h, l, c, len) => rma(trueRange(h, l, c), len);
  function macd(src, f, s, sig) {
    const line = zip(ema(src, f), ema(src, s), (a, b) => a - b);
    const signal = ema(line, sig);
    return { macd: line, signal, hist: zip(line, signal, (a, b) => a - b) };
  }
  function stochRaw(src, h, l, len) {
    const hh = highest(h, len), ll = lowest(l, len);
    return src.map((v, i) => (ok(v) && ok(hh[i]) && ok(ll[i]) ? (hh[i] === ll[i] ? 50 : 100 * (v - ll[i]) / (hh[i] - ll[i])) : NaN));
  }
  function adx(h, l, c, len) {
    const n = h.length, pdm = fill(n), mdm = fill(n);
    for (let i = 1; i < n; i++) {
      const up = h[i] - h[i - 1], dn = l[i - 1] - l[i];
      pdm[i] = up > dn && up > 0 ? up : 0; mdm[i] = dn > up && dn > 0 ? dn : 0;
    }
    const tr = rma(trueRange(h, l, c).map((v, i) => (i === 0 ? NaN : v)), len);
    const plus = zip(rma(pdm, len), tr, (a, b) => (b ? 100 * a / b : NaN));
    const minus = zip(rma(mdm, len), tr, (a, b) => (b ? 100 * a / b : NaN));
    const dx = zip(plus, minus, (a, b) => (a + b ? 100 * Math.abs(a - b) / (a + b) : 0));
    return { adx: rma(dx, len), plus, minus };
  }
  function cci(src, len) {
    const m = sma(src, len), out = fill(src.length);
    for (let i = len - 1; i < src.length; i++) {
      if (!ok(m[i])) continue;
      let d = 0; for (let k = 0; k < len; k++) d += Math.abs(src[i - k] - m[i]);
      d /= len; out[i] = d ? (src[i] - m[i]) / (0.015 * d) : 0;
    }
    return out;
  }
  function mfi(h, l, c, v, len) {
    const tp = h.map((x, i) => (x + l[i] + c[i]) / 3), n = tp.length, out = fill(n);
    const pos = fill(n), neg = fill(n);
    for (let i = 1; i < n; i++) { const f = tp[i] * v[i]; pos[i] = tp[i] > tp[i - 1] ? f : 0; neg[i] = tp[i] < tp[i - 1] ? f : 0; }
    const ps = sma(pos, len), ns = sma(neg, len);
    for (let i = 0; i < n; i++) if (ok(ps[i]) && ok(ns[i])) out[i] = ns[i] === 0 ? 100 : 100 - 100 / (1 + ps[i] / ns[i]);
    return out;
  }
  function obv(c, v) { let s = 0; return c.map((x, i) => { if (i > 0) s += x > c[i - 1] ? v[i] : x < c[i - 1] ? -v[i] : 0; return s; }); }
  function cum(src) { let s = 0; return src.map(v => { if (ok(v)) s += v; return s; }); }
  /** VWAP anchored to UTC day / week / month, with ±k standard-deviation bands. */
  function vwap(time, h, l, c, v, anchor, k) {
    const n = c.length, out = fill(n), up = fill(n), dn = fill(n);
    let pv = 0, vv = 0, p2v = 0, key = null;
    for (let i = 0; i < n; i++) {
      const d = new Date(time[i] * 1000);
      const kk = anchor === 'M' ? d.getUTCFullYear() * 12 + d.getUTCMonth() : anchor === 'W' ? Math.floor((time[i] - 345600) / 604800) : Math.floor(time[i] / 86400);
      if (kk !== key) { key = kk; pv = 0; vv = 0; p2v = 0; }
      const tp = (h[i] + l[i] + c[i]) / 3, vol = v[i] || 0;
      pv += tp * vol; vv += vol; p2v += tp * tp * vol;
      if (vv > 0) { out[i] = pv / vv; const sd = Math.sqrt(Math.max(0, p2v / vv - out[i] * out[i])); up[i] = out[i] + k * sd; dn[i] = out[i] - k * sd; }
      else out[i] = tp;
    }
    return { vwap: out, upper: up, lower: dn };
  }
  function supertrend(h, l, c, len, mult) {
    const a = atr(h, l, c, len), n = c.length, up = fill(n), dn = fill(n), dir = fill(n);
    let fu = NaN, fl = NaN, d = 1;
    for (let i = 0; i < n; i++) {
      if (!ok(a[i])) continue;
      const mid = (h[i] + l[i]) / 2, bu = mid + mult * a[i], bl = mid - mult * a[i];
      const pc = c[i - 1];
      fu = ok(fu) && !(bu < fu || pc > fu) ? fu : bu;
      fl = ok(fl) && !(bl > fl || pc < fl) ? fl : bl;
      if (d === 1 && c[i] < fl) d = -1; else if (d === -1 && c[i] > fu) d = 1;
      dir[i] = d;
      if (d === 1) up[i] = fl; else dn[i] = fu;
    }
    return { up, down: dn, dir };
  }
  function psar(h, l, start, inc, max) {
    const n = h.length, out = fill(n);
    if (n < 2) return out;
    let up = h[1] >= h[0], sar = up ? l[0] : h[0], ep = up ? h[1] : l[1], af = start;
    for (let i = 1; i < n; i++) {
      sar = sar + af * (ep - sar);
      if (up) {
        sar = Math.min(sar, l[i - 1], i > 1 ? l[i - 2] : l[i - 1]);
        if (l[i] < sar) { up = false; sar = ep; ep = l[i]; af = start; }
        else if (h[i] > ep) { ep = h[i]; af = Math.min(max, af + inc); }
      } else {
        sar = Math.max(sar, h[i - 1], i > 1 ? h[i - 2] : h[i - 1]);
        if (h[i] > sar) { up = true; sar = ep; ep = h[i]; af = start; }
        else if (l[i] < ep) { ep = l[i]; af = Math.min(max, af + inc); }
      }
      out[i] = sar;
    }
    return out;
  }
  function donchian(h, l, len) { const u = highest(h, len), d = lowest(l, len); return { upper: u, lower: d, basis: zip(u, d, (a, b) => (a + b) / 2) }; }
  function aroon(h, l, len) {
    const n = h.length, up = fill(n), dn = fill(n);
    for (let i = len; i < n; i++) {
      let hi = i, lo = i;
      for (let k = i - len; k <= i; k++) { if (h[k] >= h[hi]) hi = k; if (l[k] <= l[lo]) lo = k; }
      up[i] = 100 * (len - (i - hi)) / len; dn[i] = 100 * (len - (i - lo)) / len;
    }
    return { up, down: dn };
  }
  function pivotsDaily(time, h, l, c) {
    const n = c.length, P = fill(n), R1 = fill(n), S1 = fill(n), R2 = fill(n), S2 = fill(n), R3 = fill(n), S3 = fill(n);
    let day = null, ph = NaN, pl = NaN, pc = NaN, ch = -Infinity, cl = Infinity, cc = NaN;
    for (let i = 0; i < n; i++) {
      const d = Math.floor(time[i] / 86400);
      if (d !== day) { if (day !== null) { ph = ch; pl = cl; pc = cc; } day = d; ch = -Infinity; cl = Infinity; }
      ch = Math.max(ch, h[i]); cl = Math.min(cl, l[i]); cc = c[i];
      if (ok(pc)) {
        const p = (ph + pl + pc) / 3; P[i] = p;
        R1[i] = 2 * p - pl; S1[i] = 2 * p - ph; R2[i] = p + (ph - pl); S2[i] = p - (ph - pl); R3[i] = ph + 2 * (p - pl); S3[i] = pl - 2 * (ph - p);
      }
    }
    return { P, R1, S1, R2, S2, R3, S3 };
  }
  function linreg(src, len) {
    const n = src.length, out = fill(n);
    for (let i = len - 1; i < n; i++) {
      let sx = 0, sy = 0, sxy = 0, sxx = 0, good = true;
      for (let k = 0; k < len; k++) { const y = src[i - len + 1 + k]; if (!ok(y)) { good = false; break; } sx += k; sy += y; sxy += k * y; sxx += k * k; }
      if (!good) continue;
      const slope = (len * sxy - sx * sy) / (len * sxx - sx * sx || 1), icp = (sy - slope * sx) / len;
      out[i] = icp + slope * (len - 1);
    }
    return out;
  }

  /* ---------- registry ---------- */

  const C = { blue: '#7fa7e8', orange: '#e8b06f', violet: '#b39ddb', teal: '#6fc7c0', pink: '#e89ab7', gold: '#d9c36f', grey: '#9a94a3', green: '#8cc49a', red: '#d98a8a' };
  const SRC = { k: 'src', t: 'source', d: 'close' };
  const LEN = d => ({ k: 'len', t: 'int', d, min: 1, max: 2000 });

  /**
   * Each indicator: inputs (shown in the settings dialog), outputs (one chart
   * series each) and calc(x, p) where x holds price arrays plus x.src(name).
   */
  const REGISTRY = [
    { id: 'sma', name: 'SMA', overlay: true, inputs: [SRC, LEN(20)], outputs: [{ k: 'v', c: C.orange }], calc: (x, p) => ({ v: sma(x.src(p.src), p.len) }) },
    { id: 'ema', name: 'EMA', overlay: true, inputs: [SRC, LEN(21)], outputs: [{ k: 'v', c: C.blue }], calc: (x, p) => ({ v: ema(x.src(p.src), p.len) }) },
    { id: 'wma', name: 'WMA', overlay: true, inputs: [SRC, LEN(20)], outputs: [{ k: 'v', c: C.teal }], calc: (x, p) => ({ v: wma(x.src(p.src), p.len) }) },
    { id: 'hma', name: 'Hull MA', overlay: true, inputs: [SRC, LEN(21)], outputs: [{ k: 'v', c: C.pink }], calc: (x, p) => ({ v: hma(x.src(p.src), p.len) }) },
    { id: 'vwma', name: 'VWMA', overlay: true, inputs: [SRC, LEN(20)], outputs: [{ k: 'v', c: C.gold }], calc: (x, p) => ({ v: vwma(x.src(p.src), x.volume, p.len) }) },
    { id: 'dema', name: 'DEMA', overlay: true, inputs: [SRC, LEN(21)], outputs: [{ k: 'v', c: C.violet }], calc: (x, p) => ({ v: dema(x.src(p.src), p.len) }) },
    { id: 'tema', name: 'TEMA', overlay: true, inputs: [SRC, LEN(21)], outputs: [{ k: 'v', c: C.teal }], calc: (x, p) => ({ v: tema(x.src(p.src), p.len) }) },
    { id: 'linreg', name: 'Linear Regression', overlay: true, inputs: [SRC, LEN(50)], outputs: [{ k: 'v', c: C.gold }], calc: (x, p) => ({ v: linreg(x.src(p.src), p.len) }) },
    { id: 'bb', name: 'Bollinger Bands', overlay: true, inputs: [SRC, LEN(20), { k: 'mult', t: 'float', d: 2 }], outputs: [{ k: 'upper', c: C.blue }, { k: 'basis', c: C.orange }, { k: 'lower', c: C.blue }], calc: (x, p) => { const s = x.src(p.src), b = sma(s, p.len), d = stdev(s, p.len); return { basis: b, upper: zip(b, d, (a, e) => a + p.mult * e), lower: zip(b, d, (a, e) => a - p.mult * e) }; } },
    { id: 'kc', name: 'Keltner Channels', overlay: true, inputs: [LEN(20), { k: 'mult', t: 'float', d: 2 }], outputs: [{ k: 'upper', c: C.teal }, { k: 'basis', c: C.grey }, { k: 'lower', c: C.teal }], calc: (x, p) => { const b = ema(x.close, p.len), a = atr(x.high, x.low, x.close, p.len); return { basis: b, upper: zip(b, a, (m, r) => m + p.mult * r), lower: zip(b, a, (m, r) => m - p.mult * r) }; } },
    { id: 'donchian', name: 'Donchian Channels', overlay: true, inputs: [LEN(20)], outputs: [{ k: 'upper', c: C.violet }, { k: 'basis', c: C.grey }, { k: 'lower', c: C.violet }], calc: (x, p) => donchian(x.high, x.low, p.len) },
    { id: 'env', name: 'Envelope', overlay: true, inputs: [SRC, LEN(20), { k: 'pct', t: 'float', d: 2.5 }], outputs: [{ k: 'upper', c: C.gold }, { k: 'basis', c: C.grey }, { k: 'lower', c: C.gold }], calc: (x, p) => { const b = sma(x.src(p.src), p.len); return { basis: b, upper: b.map(v => v * (1 + p.pct / 100)), lower: b.map(v => v * (1 - p.pct / 100)) }; } },
    { id: 'vwap', name: 'VWAP', overlay: true, inputs: [{ k: 'anchor', t: 'select', d: 'D', o: ['D', 'W', 'M'] }, { k: 'bands', t: 'float', d: 1 }], outputs: [{ k: 'vwap', c: C.pink, w: 2 }, { k: 'upper', c: C.grey }, { k: 'lower', c: C.grey }], calc: (x, p) => vwap(x.time, x.high, x.low, x.close, x.volume, p.anchor, p.bands) },
    { id: 'supertrend', name: 'Supertrend', overlay: true, inputs: [LEN(10), { k: 'mult', t: 'float', d: 3 }], outputs: [{ k: 'up', c: C.green, w: 2 }, { k: 'down', c: C.red, w: 2 }], calc: (x, p) => supertrend(x.high, x.low, x.close, p.len, p.mult) },
    { id: 'psar', name: 'Parabolic SAR', overlay: true, inputs: [{ k: 'start', t: 'float', d: 0.02 }, { k: 'inc', t: 'float', d: 0.02 }, { k: 'max', t: 'float', d: 0.2 }], outputs: [{ k: 'v', c: C.gold, style: 'dots' }], calc: (x, p) => ({ v: psar(x.high, x.low, p.start, p.inc, p.max) }) },
    { id: 'ichimoku', name: 'Ichimoku Cloud', overlay: true, inputs: [{ k: 'conv', t: 'int', d: 9 }, { k: 'base', t: 'int', d: 26 }, { k: 'spanB', t: 'int', d: 52 }, { k: 'disp', t: 'int', d: 26 }], outputs: [{ k: 'conversion', c: C.blue }, { k: 'baseLine', c: C.red }, { k: 'spanA', c: C.green }, { k: 'spanB', c: C.red }, { k: 'lagging', c: C.grey }], calc: (x, p) => { const mid = len => zip(highest(x.high, len), lowest(x.low, len), (a, b) => (a + b) / 2); const conv = mid(p.conv), base = mid(p.base); return { conversion: conv, baseLine: base, spanA: shift(zip(conv, base, (a, b) => (a + b) / 2), p.disp - 1), spanB: shift(mid(p.spanB), p.disp - 1), lagging: shift(x.close, -(p.disp - 1)) }; } },
    { id: 'pivots', name: 'Pivot Points (Daily)', overlay: true, inputs: [], outputs: [{ k: 'P', c: C.gold }, { k: 'R1', c: C.red }, { k: 'S1', c: C.green }, { k: 'R2', c: C.red }, { k: 'S2', c: C.green }, { k: 'R3', c: C.red }, { k: 'S3', c: C.green }], calc: x => pivotsDaily(x.time, x.high, x.low, x.close) },
    { id: 'rsi', name: 'RSI', inputs: [SRC, LEN(14)], outputs: [{ k: 'v', c: C.violet }], levels: [30, 50, 70], calc: (x, p) => ({ v: rsi(x.src(p.src), p.len) }) },
    { id: 'macd', name: 'MACD', inputs: [SRC, { k: 'fast', t: 'int', d: 12 }, { k: 'slow', t: 'int', d: 26 }, { k: 'signal', t: 'int', d: 9 }], outputs: [{ k: 'hist', c: C.grey, style: 'hist' }, { k: 'macd', c: C.blue }, { k: 'signal', c: C.orange }], levels: [0], calc: (x, p) => macd(x.src(p.src), p.fast, p.slow, p.signal) },
    { id: 'stoch', name: 'Stochastic', inputs: [{ k: 'k', t: 'int', d: 14 }, { k: 'smooth', t: 'int', d: 3 }, { k: 'd', t: 'int', d: 3 }], outputs: [{ k: 'k', c: C.blue }, { k: 'd', c: C.orange }], levels: [20, 80], calc: (x, p) => { const k = sma(stochRaw(x.close, x.high, x.low, p.k), p.smooth); return { k, d: sma(k, p.d) }; } },
    { id: 'stochrsi', name: 'Stochastic RSI', inputs: [SRC, { k: 'rsiLen', t: 'int', d: 14 }, { k: 'stochLen', t: 'int', d: 14 }, { k: 'k', t: 'int', d: 3 }, { k: 'd', t: 'int', d: 3 }], outputs: [{ k: 'k', c: C.blue }, { k: 'd', c: C.orange }], levels: [20, 80], calc: (x, p) => { const r = rsi(x.src(p.src), p.rsiLen); const k = sma(stochRaw(r, r, r, p.stochLen), p.k); return { k, d: sma(k, p.d) }; } },
    { id: 'atr', name: 'ATR', inputs: [LEN(14)], outputs: [{ k: 'v', c: C.red }], calc: (x, p) => ({ v: atr(x.high, x.low, x.close, p.len) }) },
    { id: 'adx', name: 'ADX / DMI', inputs: [LEN(14)], outputs: [{ k: 'adx', c: C.gold, w: 2 }, { k: 'plus', c: C.green }, { k: 'minus', c: C.red }], levels: [20, 25], calc: (x, p) => adx(x.high, x.low, x.close, p.len) },
    { id: 'cci', name: 'CCI', inputs: [{ k: 'src', t: 'source', d: 'hlc3' }, LEN(20)], outputs: [{ k: 'v', c: C.teal }], levels: [-100, 0, 100], calc: (x, p) => ({ v: cci(x.src(p.src), p.len) }) },
    { id: 'mfi', name: 'Money Flow Index', inputs: [LEN(14)], outputs: [{ k: 'v', c: C.pink }], levels: [20, 80], calc: (x, p) => ({ v: mfi(x.high, x.low, x.close, x.volume, p.len) }) },
    { id: 'willr', name: 'Williams %R', inputs: [LEN(14)], outputs: [{ k: 'v', c: C.violet }], levels: [-80, -20], calc: (x, p) => ({ v: stochRaw(x.close, x.high, x.low, p.len).map(v => v - 100) }) },
    { id: 'roc', name: 'Rate of Change', inputs: [SRC, LEN(9)], outputs: [{ k: 'v', c: C.blue }], levels: [0], calc: (x, p) => ({ v: roc(x.src(p.src), p.len) }) },
    { id: 'mom', name: 'Momentum', inputs: [SRC, LEN(10)], outputs: [{ k: 'v', c: C.teal }], levels: [0], calc: (x, p) => ({ v: change(x.src(p.src), p.len) }) },
    { id: 'ao', name: 'Awesome Oscillator', inputs: [], outputs: [{ k: 'v', c: C.grey, style: 'hist' }], levels: [0], calc: x => ({ v: zip(sma(x.hl2, 5), sma(x.hl2, 34), (a, b) => a - b) }) },
    { id: 'aroon', name: 'Aroon', inputs: [LEN(14)], outputs: [{ k: 'up', c: C.green }, { k: 'down', c: C.red }], calc: (x, p) => aroon(x.high, x.low, p.len) },
    { id: 'trix', name: 'TRIX', inputs: [SRC, LEN(18)], outputs: [{ k: 'v', c: C.red }], levels: [0], calc: (x, p) => { const e = ema(ema(ema(x.src(p.src).map(v => (v > 0 ? Math.log(v) : NaN)), p.len), p.len), p.len); return { v: change(e, 1).map(v => v * 10000) }; } },
    { id: 'obv', name: 'On Balance Volume', inputs: [], outputs: [{ k: 'v', c: C.blue }], calc: x => ({ v: obv(x.close, x.volume) }) },
    { id: 'cmf', name: 'Chaikin Money Flow', inputs: [LEN(20)], outputs: [{ k: 'v', c: C.green }], levels: [0], calc: (x, p) => { const mfv = x.close.map((c, i) => { const r = x.high[i] - x.low[i]; return r ? ((c - x.low[i]) - (x.high[i] - c)) / r * x.volume[i] : 0; }); return { v: zip(sma(mfv, p.len), sma(x.volume, p.len), (a, b) => (b ? a / b : NaN)) }; } },
    { id: 'vol', name: 'Volume + MA', inputs: [LEN(20)], outputs: [{ k: 'volume', c: C.grey, style: 'hist' }, { k: 'ma', c: C.orange }], calc: (x, p) => ({ volume: x.volume.slice(), ma: sma(x.volume, p.len) }) },
    { id: 'delta', name: 'Volume Delta (taker)', inputs: [], outputs: [{ k: 'v', c: C.grey, style: 'hist' }], levels: [0], calc: x => ({ v: x.volume.map((v, i) => 2 * (x.buyVolume[i] || 0) - v) }) },
    { id: 'cvd', name: 'Cumulative Volume Delta', inputs: [], outputs: [{ k: 'v', c: C.teal }], calc: x => ({ v: cum(x.volume.map((v, i) => 2 * (x.buyVolume[i] || 0) - v)) }) },
    { id: 'hv', name: 'Historical Volatility', inputs: [LEN(20), { k: 'annual', t: 'int', d: 365 }], outputs: [{ k: 'v', c: C.orange }], calc: (x, p) => { const r = x.close.map((c, i) => (i ? Math.log(c / x.close[i - 1]) : NaN)); return { v: stdev(r, p.len).map(v => v * Math.sqrt(p.annual) * 100) }; } },
    { id: 'stdev', name: 'Standard Deviation', inputs: [SRC, LEN(20)], outputs: [{ k: 'v', c: C.blue }], calc: (x, p) => ({ v: stdev(x.src(p.src), p.len) }) },
    { id: 'script', name: 'TKScript (своя формула)', script: true, inputs: [{ k: 'code', t: 'code', d: '// Пример: разница EMA\nfast = ema(close, 9)\nslow = ema(close, 21)\nplot(fast - slow, "EMA diff")' }, { k: 'overlay', t: 'select', d: 'pane', o: ['pane', 'price'] }], outputs: [], calc: (x, p) => runScriptPlots(p.code, x) }
  ];
  const byId = Object.fromEntries(REGISTRY.map(d => [d.id, d]));

  function defaults(def) { const p = {}; for (const i of def.inputs) p[i.k] = i.d; return p; }

  /** Build the price context every indicator receives. */
  function context(bars, extraSources) {
    const time = bars.map(b => b.time), open = bars.map(b => b.open), high = bars.map(b => b.high), low = bars.map(b => b.low), close = bars.map(b => b.close);
    const volume = bars.map(b => b.volume || 0), buyVolume = bars.map(b => b.buyVolume || 0);
    const hl2 = high.map((h, i) => (h + low[i]) / 2), hlc3 = high.map((h, i) => (h + low[i] + close[i]) / 3), ohlc4 = high.map((h, i) => (open[i] + h + low[i] + close[i]) / 4);
    const x = { time, open, high, low, close, volume, buyVolume, hl2, hlc3, ohlc4, length: bars.length };
    x.src = name => {
      if (x[name] && Array.isArray(x[name])) return x[name];
      if (extraSources && extraSources[name]) return extraSources[name];
      throw new Error('unknown-source:' + name);
    };
    return x;
  }

  /** Run one indicator; returns { outputKey: values[] }. */
  function compute(id, bars, params, extraSources) {
    const def = byId[id];
    if (!def) throw new Error('unknown-indicator:' + id);
    const p = Object.assign(defaults(def), params || {});
    for (const i of def.inputs) if ((i.t === 'int' || i.t === 'float') && !(Number(p[i.k]) > 0 || (i.t === 'float' && Number(p[i.k]) === 0))) p[i.k] = i.d;
    for (const i of def.inputs) if (i.t === 'int') p[i.k] = Math.max(i.min || 1, Math.min(i.max || 5000, Math.round(+p[i.k])));
    for (const i of def.inputs) if (i.t === 'float') p[i.k] = +p[i.k];
    return def.calc(context(bars, extraSources), p);
  }

  /* ---------- TKScript ---------- */

  const KEYWORDS = new Set(['and', 'or', 'not', 'true', 'false', 'na']);
  function lex(src) {
    if (String(src).length > 6000) throw new Error('script-too-long');
    const toks = [];
    let i = 0, line = 1;
    const s = String(src);
    while (i < s.length) {
      const ch = s[i];
      if (ch === '\n') { toks.push({ t: 'nl', line }); line++; i++; continue; }
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === '/' && s[i + 1] === '/') { while (i < s.length && s[i] !== '\n') i++; continue; }
      if (ch === '"' || ch === "'") {
        let j = i + 1; while (j < s.length && s[j] !== ch && s[j] !== '\n') j++;
        toks.push({ t: 'str', v: s.slice(i + 1, j), line }); i = j + 1; continue;
      }
      const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(i));
      if (num) { toks.push({ t: 'num', v: +num[0], line }); i += num[0].length; continue; }
      const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
      if (id) { toks.push({ t: KEYWORDS.has(id[0]) ? 'kw' : 'id', v: id[0], line }); i += id[0].length; continue; }
      const op = /^(>=|<=|==|!=|&&|\|\||[-+*/%^<>!?:()[\],;=])/.exec(s.slice(i));
      if (op) { toks.push({ t: 'op', v: op[0], line }); i += op[0].length; continue; }
      throw new Error('script-char:' + ch + '@' + line);
    }
    return toks;
  }

  function parseScript(src) {
    const tk = lex(src);
    let p = 0, depth = 0;
    const peek = () => tk[p];
    const isOp = v => peek() && (peek().t === 'op' || peek().t === 'kw') && peek().v === v;
    const fail = () => { const t = peek(); throw new Error('script-syntax@' + (t ? t.line : 'end')); };
    const eat = v => { if (!isOp(v)) fail(); p++; };
    const stmts = [];
    const skipSep = () => { while (peek() && (peek().t === 'nl' || (peek().t === 'op' && peek().v === ';'))) p++; };
    function expr() { if (++depth > 60) throw new Error('script-depth'); const e = ternary(); depth--; return e; }
    function ternary() {
      const c = or();
      if (isOp('?')) { p++; const a = expr(); eat(':'); const b = expr(); return { k: 'tern', c, a, b }; }
      return c;
    }
    function or() { let a = and(); while (isOp('or') || isOp('||')) { p++; a = { k: 'bin', op: 'or', a, b: and() }; } return a; }
    function and() { let a = not(); while (isOp('and') || isOp('&&')) { p++; a = { k: 'bin', op: 'and', a, b: not() }; } return a; }
    function not() { if (isOp('not') || isOp('!')) { p++; return { k: 'un', op: 'not', a: not() }; } return cmp(); }
    function cmp() { let a = add(); while (peek() && peek().t === 'op' && ['>', '<', '>=', '<=', '==', '!='].includes(peek().v)) { const op = peek().v; p++; a = { k: 'bin', op, a, b: add() }; } return a; }
    function add() { let a = mul(); while (isOp('+') || isOp('-')) { const op = peek().v; p++; a = { k: 'bin', op, a, b: mul() }; } return a; }
    function mul() { let a = pow(); while (isOp('*') || isOp('/') || isOp('%')) { const op = peek().v; p++; a = { k: 'bin', op, a, b: pow() }; } return a; }
    function pow() { const a = unary(); if (isOp('^')) { p++; return { k: 'bin', op: '^', a, b: pow() }; } return a; }
    function unary() { if (isOp('-')) { p++; return { k: 'un', op: 'neg', a: unary() }; } if (isOp('+')) { p++; return unary(); } return postfix(); }
    function postfix() {
      let a = primary();
      while (isOp('[')) { p++; const b = expr(); eat(']'); a = { k: 'idx', a, b }; }
      return a;
    }
    function primary() {
      const t = peek();
      if (!t) fail();
      if (t.t === 'num') { p++; return { k: 'num', v: t.v }; }
      if (t.t === 'str') { p++; return { k: 'str', v: t.v }; }
      if (t.t === 'kw' && (t.v === 'true' || t.v === 'false')) { p++; return { k: 'num', v: t.v === 'true' ? 1 : 0 }; }
      if (t.t === 'kw' && t.v === 'na') { p++; return { k: 'num', v: NaN }; }
      if (t.t === 'id') {
        p++;
        if (isOp('(')) {
          p++; const args = [];
          if (!isOp(')')) { args.push(expr()); while (isOp(',')) { p++; args.push(expr()); } }
          eat(')');
          return { k: 'call', name: t.v, args };
        }
        return { k: 'var', name: t.v };
      }
      if (isOp('(')) { p++; const e = expr(); eat(')'); return e; }
      fail();
    }
    skipSep();
    while (p < tk.length) {
      if (stmts.length >= 200) throw new Error('script-too-many-statements');
      const t = peek();
      if (t.t === 'id' && tk[p + 1] && tk[p + 1].t === 'op' && tk[p + 1].v === '=') {
        p += 2; stmts.push({ k: 'let', name: t.v, e: expr() });
      } else stmts.push({ k: 'expr', e: expr() });
      if (p < tk.length && !(peek().t === 'nl' || (peek().t === 'op' && peek().v === ';'))) fail();
      skipSep();
    }
    return stmts;
  }

  /* vector helpers for the interpreter: values are numbers or arrays of length n */
  const isArr = Array.isArray;
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  function vmap2(a, b, n, f) {
    if (!isArr(a) && !isArr(b)) return f(a, b);
    const out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = f(isArr(a) ? a[i] : a, isArr(b) ? b[i] : b);
    return out;
  }
  const vmap1 = (a, n, f) => (isArr(a) ? a.map(f) : f(a));
  const toArr = (a, n) => (isArr(a) ? a : new Array(n).fill(a));
  const num = (a, name) => {
    const v = isArr(a) ? a[a.length - 1] : a;
    if (!Number.isFinite(v)) throw new Error('script-arg:' + name);
    return v;
  };
  const truthy = v => Number.isFinite(v) && v !== 0;
  const BOOL = v => (Number.isNaN(v) ? NaN : v ? 1 : 0);

  function makeFunctions(x) {
    const n = x.length;
    const L = (a, name) => Math.max(1, Math.min(5000, Math.round(num(a, name))));
    const crossover = (a, b) => { const A = toArr(a, n), B = toArr(b, n); return A.map((v, i) => (i && ok(v) && ok(B[i]) && ok(A[i - 1]) && ok(B[i - 1]) ? BOOL(v > B[i] && A[i - 1] <= B[i - 1]) : NaN)); };
    const crossunder = (a, b) => { const A = toArr(a, n), B = toArr(b, n); return A.map((v, i) => (i && ok(v) && ok(B[i]) && ok(A[i - 1]) && ok(B[i - 1]) ? BOOL(v < B[i] && A[i - 1] >= B[i - 1]) : NaN)); };
    return {
      sma: (s, l) => sma(toArr(s, n), L(l, 'len')), ema: (s, l) => ema(toArr(s, n), L(l, 'len')), wma: (s, l) => wma(toArr(s, n), L(l, 'len')),
      rma: (s, l) => rma(toArr(s, n), L(l, 'len')), hma: (s, l) => hma(toArr(s, n), L(l, 'len')), vwma: (s, l) => vwma(toArr(s, n), x.volume, L(l, 'len')),
      dema: (s, l) => dema(toArr(s, n), L(l, 'len')), tema: (s, l) => tema(toArr(s, n), L(l, 'len')), linreg: (s, l) => linreg(toArr(s, n), L(l, 'len')),
      stdev: (s, l) => stdev(toArr(s, n), L(l, 'len')), highest: (s, l) => highest(toArr(s, n), L(l, 'len')), lowest: (s, l) => lowest(toArr(s, n), L(l, 'len')),
      change: (s, l) => change(toArr(s, n), l == null ? 1 : L(l, 'len')), roc: (s, l) => roc(toArr(s, n), L(l, 'len')), mom: (s, l) => change(toArr(s, n), L(l, 'len')),
      rsi: (s, l) => rsi(toArr(s, n), L(l, 'len')), atr: l => atr(x.high, x.low, x.close, L(l, 'len')), tr: () => trueRange(x.high, x.low, x.close),
      cci: (s, l) => cci(toArr(s, n), L(l, 'len')), mfi: l => mfi(x.high, x.low, x.close, x.volume, L(l, 'len')), obv: () => obv(x.close, x.volume),
      willr: l => stochRaw(x.close, x.high, x.low, L(l, 'len')).map(v => v - 100), stoch: (l, s) => sma(stochRaw(x.close, x.high, x.low, L(l, 'len')), s == null ? 1 : L(s, 'smooth')),
      vwap: () => vwap(x.time, x.high, x.low, x.close, x.volume, 'D', 1).vwap,
      macd: (s, f, sl) => macd(toArr(s, n), L(f, 'fast'), L(sl, 'slow'), 9).macd,
      macd_signal: (s, f, sl, g) => macd(toArr(s, n), L(f, 'fast'), L(sl, 'slow'), L(g, 'signal')).signal,
      macd_hist: (s, f, sl, g) => macd(toArr(s, n), L(f, 'fast'), L(sl, 'slow'), L(g, 'signal')).hist,
      bb_upper: (s, l, m) => zip(sma(toArr(s, n), L(l, 'len')), stdev(toArr(s, n), L(l, 'len')), (a, b) => a + num(m == null ? 2 : m, 'mult') * b),
      bb_lower: (s, l, m) => zip(sma(toArr(s, n), L(l, 'len')), stdev(toArr(s, n), L(l, 'len')), (a, b) => a - num(m == null ? 2 : m, 'mult') * b),
      adx: l => adx(x.high, x.low, x.close, L(l, 'len')).adx, di_plus: l => adx(x.high, x.low, x.close, L(l, 'len')).plus, di_minus: l => adx(x.high, x.low, x.close, L(l, 'len')).minus,
      supertrend: (l, m) => { const s = supertrend(x.high, x.low, x.close, L(l, 'len'), num(m, 'mult')); return s.up.map((v, i) => (ok(v) ? v : s.down[i])); },
      supertrend_dir: (l, m) => supertrend(x.high, x.low, x.close, L(l, 'len'), num(m, 'mult')).dir,
      psar: (a, b, c) => psar(x.high, x.low, a == null ? 0.02 : num(a, 'start'), b == null ? 0.02 : num(b, 'inc'), c == null ? 0.2 : num(c, 'max')),
      crossover, crossunder, cross: (a, b) => vmap2(crossover(a, b), crossunder(a, b), n, (p, q) => (Number.isNaN(p) ? NaN : BOOL(p || q))),
      rising: (s, l) => { const k = L(l, 'len'), A = toArr(s, n); return A.map((v, i) => { if (i < k) return NaN; for (let j = 0; j < k; j++) if (!(A[i - j] > A[i - j - 1])) return 0; return 1; }); },
      falling: (s, l) => { const k = L(l, 'len'), A = toArr(s, n); return A.map((v, i) => { if (i < k) return NaN; for (let j = 0; j < k; j++) if (!(A[i - j] < A[i - j - 1])) return 0; return 1; }); },
      barssince: c => { const A = toArr(c, n); let last = -1; return A.map((v, i) => { if (truthy(v)) last = i; return last < 0 ? NaN : i - last; }); },
      valuewhen: (c, s) => { const A = toArr(c, n), S = toArr(s, n); let val = NaN; return A.map((v, i) => { if (truthy(v)) val = S[i]; return val; }); },
      cum: s => cum(toArr(s, n)), nz: (a, b) => vmap2(a, b == null ? 0 : b, n, (p, q) => (Number.isFinite(p) ? p : q)), na: a => vmap1(a, n, v => BOOL(!Number.isFinite(v))),
      abs: a => vmap1(a, n, Math.abs), sqrt: a => vmap1(a, n, Math.sqrt), log: a => vmap1(a, n, Math.log), exp: a => vmap1(a, n, Math.exp),
      round: (a, d) => { const k = Math.pow(10, d == null ? 0 : num(d, 'digits')); return vmap1(a, n, v => Math.round(v * k) / k); },
      floor: a => vmap1(a, n, Math.floor), ceil: a => vmap1(a, n, Math.ceil), sign: a => vmap1(a, n, Math.sign), pow: (a, b) => vmap2(a, b, n, Math.pow),
      min: (...a) => a.reduce((p, q) => vmap2(p, q, n, Math.min)), max: (...a) => a.reduce((p, q) => vmap2(p, q, n, Math.max)),
      avg: (...a) => vmap1(a.reduce((p, q) => vmap2(p, q, n, (u, v) => u + v)), n, v => v / a.length),
      iff: (c, a, b) => {
        if (!isArr(c) && !isArr(a) && !isArr(b)) return Number.isNaN(c) ? NaN : truthy(c) ? a : b;
        const C2 = toArr(c, n), A = toArr(a, n), B = toArr(b, n);
        return C2.map((v, i) => (Number.isNaN(v) ? NaN : truthy(v) ? A[i] : B[i]));
      }
    };
  }

  /**
   * Execute TKScript on a price context. Returns { plots:[{title, values}], vars }.
   * plot(expr, "title") records outputs; without plot() the last expression is plotted.
   */
  function runScript(code, x, compiled) {
    const stmts = compiled || parseScript(code);
    const n = x.length;
    const vars = Object.create(null);
    const base = { open: x.open, high: x.high, low: x.low, close: x.close, volume: x.volume, hl2: x.hl2, hlc3: x.hlc3, ohlc4: x.ohlc4, time: x.time, buy_volume: x.buyVolume, bar_index: x.close.map((_, i) => i) };
    const fns = makeFunctions(x);
    const plots = [];
    let steps = 0;
    function ev(node) {
      if (++steps > 200000) throw new Error('script-too-complex');
      switch (node.k) {
        case 'num': return node.v;
        case 'str': return node.v;
        case 'var': {
          if (node.name in vars) return vars[node.name];
          if (own(base, node.name)) return base[node.name];
          throw new Error('script-unknown:' + node.name);
        }
        case 'un': {
          const a = ev(node.a);
          return node.op === 'neg' ? vmap1(a, n, v => -v) : vmap1(a, n, v => (Number.isNaN(v) ? NaN : BOOL(!truthy(v))));
        }
        case 'idx': {
          const a = ev(node.a), k = Math.round(num(ev(node.b), 'index'));
          if (k < 0 || k > 5000) throw new Error('script-index');
          return isArr(a) ? shift(a, k) : a;
        }
        case 'tern': {
          const c = ev(node.c), a = ev(node.a), b = ev(node.b);
          if (!isArr(c)) return Number.isNaN(c) ? NaN : truthy(c) ? a : b;
          return c.map((v, i) => (Number.isNaN(v) ? NaN : truthy(v) ? (isArr(a) ? a[i] : a) : (isArr(b) ? b[i] : b)));
        }
        case 'bin': {
          const a = ev(node.a), b = ev(node.b);
          switch (node.op) {
            case '+': return vmap2(a, b, n, (p, q) => p + q);
            case '-': return vmap2(a, b, n, (p, q) => p - q);
            case '*': return vmap2(a, b, n, (p, q) => p * q);
            case '/': return vmap2(a, b, n, (p, q) => (q === 0 ? NaN : p / q));
            case '%': return vmap2(a, b, n, (p, q) => (q === 0 ? NaN : p % q));
            case '^': return vmap2(a, b, n, Math.pow);
            case '>': return vmap2(a, b, n, (p, q) => (Number.isNaN(p) || Number.isNaN(q) ? NaN : BOOL(p > q)));
            case '<': return vmap2(a, b, n, (p, q) => (Number.isNaN(p) || Number.isNaN(q) ? NaN : BOOL(p < q)));
            case '>=': return vmap2(a, b, n, (p, q) => (Number.isNaN(p) || Number.isNaN(q) ? NaN : BOOL(p >= q)));
            case '<=': return vmap2(a, b, n, (p, q) => (Number.isNaN(p) || Number.isNaN(q) ? NaN : BOOL(p <= q)));
            case '==': return vmap2(a, b, n, (p, q) => BOOL(p === q));
            case '!=': return vmap2(a, b, n, (p, q) => BOOL(p !== q));
            case 'and': return vmap2(a, b, n, (p, q) => (Number.isNaN(p) || Number.isNaN(q) ? NaN : BOOL(truthy(p) && truthy(q))));
            case 'or': return vmap2(a, b, n, (p, q) => (Number.isNaN(p) && Number.isNaN(q) ? NaN : BOOL(truthy(p) || truthy(q))));
          }
          throw new Error('script-op');
        }
        case 'call': {
          if (node.name === 'plot') {
            if (!node.args.length) throw new Error('script-arg:plot');
            const v = ev(node.args[0]);
            const title = node.args[1] && node.args[1].k === 'str' ? node.args[1].v : 'plot' + (plots.length + 1);
            const color = node.args[2] && node.args[2].k === 'str' && /^#[0-9a-f]{3,8}$/i.test(node.args[2].v) ? node.args[2].v : null;
            if (plots.length >= 12) throw new Error('script-too-many-plots');
            plots.push({ title, values: toArr(v, n).map(q => (Number.isFinite(q) ? q : NaN)), color });
            return v;
          }
          const f = own(fns, node.name) ? fns[node.name] : null;
          if (!f) throw new Error('script-unknown-fn:' + node.name);
          return f(...node.args.map(ev));
        }
      }
      throw new Error('script-node');
    }
    let last;
    for (const s of stmts) {
      if (s.k === 'let') {
        if (own(base, s.name) || own(fns, s.name) || s.name === 'plot') throw new Error('script-reserved:' + s.name);
        vars[s.name] = last = ev(s.e);
      } else last = ev(s.e);
    }
    if (!plots.length && last !== undefined && typeof last !== 'string') plots.push({ title: 'value', values: toArr(last, n), color: null });
    return { plots, vars, n };
  }
  function runScriptPlots(code, x) {
    const r = runScript(code, x);
    const out = {};
    r.plots.forEach((p, i) => { out['p' + i] = p.values; });
    out.__titles = r.plots.map(p => p.title);
    out.__colors = r.plots.map(p => p.color);
    return out;
  }

  /** Names a user can call inside TKScript — shown in the editor help. */
  const SCRIPT_HELP = 'open high low close volume hl2 hlc3 ohlc4 buy_volume bar_index · sma ema wma rma hma vwma dema tema linreg stdev highest lowest change roc mom rsi atr tr cci mfi obv willr stoch vwap macd macd_signal macd_hist bb_upper bb_lower adx di_plus di_minus supertrend supertrend_dir psar crossover crossunder cross rising falling barssince valuewhen cum nz na abs sqrt log exp round floor ceil sign pow min max avg iff · x[1] = предыдущий бар · and or not ?: · plot(expr, "имя", "#hex")';

  return {
    sma, ema, rma, wma, hma, vwma, dema, tema, stdev, highest, lowest, shift, change, roc, rsi, trueRange, atr, macd, adx, cci, mfi, obv, vwap,
    supertrend, psar, donchian, aroon, pivotsDaily, linreg, cum, REGISTRY, byId, defaults, context, compute, lex, parseScript, runScript,
    runScriptPlots, SCRIPT_HELP, COLORS: C
  };
});
