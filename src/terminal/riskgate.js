/**
 * TKRisk — the three trader-skill ideas, rebuilt for crypto and metals in Pro Terminal:
 *  size()       — position size from the money you agree to lose (like trader-budget);
 *  check()      — PASS / BLOCK before every paper order (like trader-risk);
 *  montecarlo() — 10,000 histories drawn at random from the tester's trades (like trader-timemachine).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TKRisk = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const LIMITS = { riskPct: 1, dayLossPct: 3, maxPositions: 3, minRR: 1.5 };

  /** Size so that hitting the stop loses `riskPct` % of equity. margin = what the order form calls "Amount, USDT". */
  function size(o) {
    const dist = Math.abs(o.entry - o.sl);
    if (!(o.entry > 0) || !(o.sl > 0) || !(dist > 0) || !(o.equity > 0)) return null;
    const riskUsd = o.equity * o.riskPct / 100, qty = riskUsd / dist, notional = qty * o.entry, lev = Math.max(1, o.lev || 1);
    return { qty, notional, margin: notional / lev, riskUsd, stopPct: dist / o.entry * 100 };
  }

  /**
   * o: { side 'buy'|'sell', entry, sl, tp, usdt, lev, equity, dayPnl, openCount, sameKeyOpen, news 'green'|'yellow'|'red', limits }
   * Returns { pass, items: [{ level 'ok'|'warn'|'block', code, p }] } — any 'block' means the order is not sent.
   */
  function check(o) {
    const L = Object.assign({}, LIMITS, o.limits || {}), items = [];
    const add = (level, code, p) => items.push({ level, code, p: p || {} });
    const long = o.side === 'buy', lev = Math.max(1, o.lev || 1), qty = o.entry > 0 ? o.usdt * lev / o.entry : 0;
    const hasSl = o.sl > 0, slOk = hasSl && (long ? o.sl < o.entry : o.sl > o.entry);
    if (!hasSl) add('block', 'rg_no_sl');
    else if (!slOk) add('block', 'rg_sl_side');
    if (slOk && o.equity > 0) {
      // 2% slack: price ticks and fees move a "size by risk" order a hair above the limit
      const risk = Math.abs(o.entry - o.sl) * qty, pct = risk / o.equity * 100, big = pct > L.riskPct * 1.02;
      add(big ? 'block' : 'ok', big ? 'rg_risk_big' : 'rg_risk_ok', { risk: risk.toFixed(2), pct: pct.toFixed(2), max: L.riskPct });
    }
    const tpOk = o.tp > 0 && (long ? o.tp > o.entry : o.tp < o.entry);
    if (o.tp > 0 && !tpOk) add('block', 'rg_tp_side');
    else if (!(o.tp > 0)) add('warn', 'rg_no_tp');
    else if (slOk) {
      const rr = Math.abs(o.tp - o.entry) / Math.abs(o.entry - o.sl);
      add(rr + 1e-9 < L.minRR ? 'warn' : 'ok', rr + 1e-9 < L.minRR ? 'rg_rr_low' : 'rg_rr_ok', { rr: rr.toFixed(2), min: L.minRR });
    }
    const lostToday = Math.max(0, -(o.dayPnl || 0)), dayMax = o.equity * L.dayLossPct / 100;
    if (o.equity > 0 && lostToday >= dayMax - 1e-9 && lostToday > 0) add('block', 'rg_day_stop', { lost: lostToday.toFixed(2), max: L.dayLossPct });
    if (!o.sameKeyOpen && o.openCount >= L.maxPositions) add('block', 'rg_max_pos', { n: o.openCount, max: L.maxPositions });
    if (o.news === 'red') add('block', 'rg_news_red');
    else if (o.news === 'yellow') add('warn', 'rg_news_yellow');
    if (lev > 10) add('warn', 'rg_lev_high', { lev });
    if (o.usClosed) add('warn', 'rg_us_closed');
    return { pass: !items.some(x => x.level === 'block'), items };
  }

  /** Seeded random numbers so the same trades always give the same replay. */
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const pick = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))];

  /**
   * Draw the same number of trades at random from the tester's results, `runs` times.
   * pnls: money per trade; capital: start balance. Shows the spread of outcomes, not one lucky line.
   */
  function montecarlo(pnls, capital, opts) {
    opts = opts || {};
    const runs = opts.runs || 10000, n = pnls.length, ddLimit = opts.ddLimit || 20;
    if (n < 2 || !(capital > 0)) return null;
    const r = rng(opts.seed || 1), finals = new Float64Array(runs), dds = new Float64Array(runs);
    let loss = 0, deep = 0;
    for (let k = 0; k < runs; k++) {
      let eq = capital, peak = capital, dd = 0;
      for (let i = 0; i < n; i++) {
        eq += pnls[(r() * n) | 0];
        if (eq > peak) peak = eq;
        const d = peak > 0 ? (peak - eq) / peak * 100 : 100;
        if (d > dd) dd = d;
      }
      finals[k] = (eq - capital) / capital * 100; dds[k] = dd;
      if (eq < capital) loss++;
      if (dd >= ddLimit) deep++;
    }
    finals.sort(); dds.sort();
    return {
      runs, trades: n, ddLimit,
      ret: { p5: pick(finals, 0.05), p50: pick(finals, 0.5), p95: pick(finals, 0.95) },
      dd: { p50: pick(dds, 0.5), p95: pick(dds, 0.95) },
      probLoss: loss / runs * 100, probDeepDD: deep / runs * 100
    };
  }

  /** Plain verdict for the replay. */
  function mcVerdict(m) {
    if (!m) return 'few';
    if (m.trades < 30) return 'few';
    if (m.ret.p5 > 0 && m.dd.p95 < m.ddLimit) return 'go';
    if (m.ret.p50 > 0 && m.probLoss < 35) return 'tune';
    return 'no';
  }

  return { LIMITS, size, check, montecarlo, mcVerdict };
});
