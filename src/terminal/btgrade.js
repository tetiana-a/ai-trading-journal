/**
 * TKGrade — plain-language grading of a strategy-tester result.
 * Each number gets ✅ / ⚠️ / ❌ with the thresholds professionals use, the result gets a verdict,
 * the reasons it won or lost, what to try next, and a short "can I trust it" checklist.
 * Runs of the same rules on other symbols/timeframes are remembered, so the
 * "works on another asset or period" check can be ticked automatically.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TKGrade = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const lv = (ok, warn) => (ok ? 'good' : warn ? 'warn' : 'bad');

  /** Grade per stat key: 'good' | 'warn' | 'bad' | 'info'. */
  function grades(s, o) {
    o = o || {};
    const ratio = s.largestWin > 0 ? Math.abs(s.largestLoss) / s.largestWin : (s.largestLoss < 0 ? Infinity : 0);
    const feeShare = s.grossProfit > 0 ? s.commission / s.grossProfit : null;
    return {
      st_net: s.netProfit > 0 ? 'good' : 'bad',
      st_trades: lv(s.trades >= 100, s.trades >= 30),
      st_winrate: 'info',
      st_pf: lv(s.profitFactor >= 1.3, s.profitFactor >= 1),
      st_dd: lv(s.maxDrawdownPct <= 15, s.maxDrawdownPct <= 20),
      st_avg: s.avgTrade > 0 ? 'good' : 'bad',
      st_sharpe: lv(s.sharpe >= 1, s.sharpe >= 0),
      st_sortino: lv(s.sortino >= 1, s.sortino >= 0),
      st_bh: s.netPct > s.buyHoldPct ? 'good' : 'warn',
      st_exposure: 'info',
      st_fees: !(o.commission > 0) ? 'warn' : feeShare == null ? 'info' : lv(feeShare <= 0.3, feeShare <= 0.6),
      st_avgbars: 'info',
      st_largest_win: 'info',
      st_largest_loss: s.trades ? lv(ratio <= 2, ratio <= 3) : 'info',
      st_ambiguous: s.ambiguousBars === 0 ? 'good' : o.intrabar === 'optimistic' ? 'warn' : 'info'
    };
  }

  /** Why the result looks like this: [key, params]. */
  function reasons(s, o) {
    o = o || {};
    const out = [], payoff = s.avgLoss < 0 ? s.avgWin / -s.avgLoss : Infinity;
    if (!s.trades) return [['dg_none', {}]];
    if (s.winRate >= 45 && payoff < 0.7) out.push(['dg_payoff', { wr: s.winRate.toFixed(0), win: s.avgWin.toFixed(2), loss: Math.abs(s.avgLoss).toFixed(2) }]);
    if (!(o.sl > 0)) out.push(['dg_nostop', { worst: Math.abs(s.largestLoss).toFixed(2) }]);
    if (s.buyHoldPct <= -10 && s.longs > s.shorts && s.netProfit < 0) out.push(['dg_against_down', { bh: s.buyHoldPct.toFixed(1) }]);
    if (s.buyHoldPct >= 10 && s.shorts > s.longs && s.netProfit < 0) out.push(['dg_against_up', { bh: s.buyHoldPct.toFixed(1) }]);
    if (s.grossProfit > 0 && s.commission > 0.3 * s.grossProfit) out.push(['dg_fees', { fees: s.commission.toFixed(2), pct: (s.commission / s.grossProfit * 100).toFixed(0) }]);
    if (!(o.commission > 0)) out.push(['dg_nofee', {}]);
    if (s.trades < 100) out.push(['dg_few', { n: s.trades }]);
    if (s.maxDrawdownPct > 20) out.push(['dg_deep', { dd: s.maxDrawdownPct.toFixed(1) }]);
    if (s.netProfit < 0 && s.netPct > s.buyHoldPct) out.push(['dg_lesslose', { bh: s.buyHoldPct.toFixed(1) }]);
    if (s.profitFactor >= 1.3 && s.maxDrawdownPct <= 20 && s.trades >= 100) out.push(['dg_good', { pf: s.profitFactor.toFixed(2) }]);
    return out;
  }

  /** What to try next: [key, code?]. */
  function fixes(s, o, code) {
    o = o || {};
    const out = [], c = String(code || '');
    const hasTrend = /ema\(close,\s*200\)|sma\(close,\s*200\)|supertrend/.test(c);
    if (!hasTrend && (Math.abs(s.buyHoldPct) >= 10 || s.profitFactor < 1)) out.push(['fx_trend', 'up = close > ema(close, 200)\nlong_entry = ... and up\nshort_entry = ... and close < ema(close, 200)']);
    if (!(o.sl > 0) || !(o.tp > 0)) out.push(['fx_sltp', null]);
    if (s.grossProfit > 0 && s.commission > 0.3 * s.grossProfit) out.push(['fx_tf', null]);
    if (s.trades < 100) out.push(['fx_deep', null]);
    if (o.direction !== 'both' && Math.abs(s.buyHoldPct) >= 10) out.push(['fx_dir', null]);
    out.push(['fx_other', null]);
    return out;
  }

  const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };
  /** Remember the run; returns how many OTHER symbol/timeframe runs of the same rules passed. */
  function remember(store, code, where, s) {
    const k = hash(String(code || '').replace(/\s+/g, ' ').trim());
    const list = (store[k] || []).filter(x => x.where !== where);
    list.push({ where, pf: +(s.profitFactor === Infinity ? 99 : s.profitFactor).toFixed(2), dd: +s.maxDrawdownPct.toFixed(1), n: s.trades, at: Date.now() });
    store[k] = list.slice(-12);
    const keys = Object.keys(store);
    if (keys.length > 40) keys.sort((a, b) => Math.max(...store[a].map(x => x.at)) - Math.max(...store[b].map(x => x.at))).slice(0, keys.length - 40).forEach(x => delete store[x]);
    return { others: list.filter(x => x.where !== where && x.pf >= 1.3 && x.dd <= 20 && x.n >= 30).map(x => x.where), runs: list.length };
  }

  /** Short "can I trust it" checklist. */
  function checklist(s, o, others) {
    o = o || {};
    const ratio = s.largestWin > 0 ? Math.abs(s.largestLoss) / s.largestWin : Infinity;
    return [
      ['ck_trades', s.trades >= 100],
      ['ck_pf', s.profitFactor >= 1.3],
      ['ck_dd', s.maxDrawdownPct <= 20],
      ['ck_worst', s.trades > 0 && ratio <= 3],
      ['ck_fees', o.commission > 0],
      ['ck_other', (others || []).length > 0]
    ];
  }
  /** go = every check passed; tune = makes money with a bearable drawdown; no = loses money or the hole is too deep. */
  function verdict(list, s) {
    if (list.every(x => x[1])) return 'go';
    const earns = s ? s.profitFactor >= 1 && s.netProfit > 0 : list[1][1], bearable = s ? s.maxDrawdownPct <= 20 : list[2][1];
    return earns && bearable ? 'tune' : 'no';
  }

  return { grades, reasons, fixes, remember, checklist, verdict };
});
