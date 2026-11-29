const G = require('../src/terminal/btgrade.js');
// the result from the screenshot: RSI mean reversion, long only, no stop, falling market
const lost = { netProfit: -1882.48, netPct: -18.82, trades: 37, longs: 37, shorts: 0, winRate: 51.4, profitFactor: 0.29, grossProfit: 770, grossLoss: 2652, avgWin: 40.5, avgLoss: -147.3,
  maxDrawdown: 2440.6, maxDrawdownPct: 24.32, avgTrade: -50.88, sharpe: -3.87, sortino: -5, buyHoldPct: -32.53, exposurePct: 27.6, commission: 259.2, avgBars: 38.4, largestWin: 93.14, largestLoss: -440.85, ambiguousBars: 0 };
const opts = { commission: 0.04, sl: 0, tp: 0, direction: 'long', intrabar: 'pessimistic' };

test('grades follow professional thresholds', () => {
  const g = G.grades(lost, opts);
  expect([g.st_net, g.st_pf, g.st_dd, g.st_trades, g.st_largest_loss, g.st_fees, g.st_ambiguous, g.st_bh, g.st_winrate]).toEqual(['bad', 'bad', 'bad', 'warn', 'bad', 'warn', 'good', 'good', 'info']);
  expect(G.grades(lost, Object.assign({}, opts, { commission: 0 })).st_fees).toBe('warn');
});

test('reasons explain the loss and fixes suggest a trend filter, stops and more history', () => {
  const r = G.reasons(lost, opts).map(x => x[0]);
  expect(r).toEqual(expect.arrayContaining(['dg_payoff', 'dg_nostop', 'dg_against_down', 'dg_fees', 'dg_few', 'dg_deep', 'dg_lesslose']));
  expect(r).not.toContain('dg_good');
  const f = G.fixes(lost, opts, 'r = rsi(close, 14)\nlong_entry = crossover(r, 30)').map(x => x[0]);
  expect(f).toEqual(expect.arrayContaining(['fx_trend', 'fx_sltp', 'fx_tf', 'fx_deep', 'fx_dir', 'fx_other']));
  expect(G.fixes(lost, opts, 'long_entry = x and close > ema(close, 200)').map(x => x[0])).not.toContain('fx_trend');
  expect(G.reasons(Object.assign({}, lost, { trades: 0 }), opts)[0][0]).toBe('dg_none');
});

test('checklist, verdict and cross-asset memory', () => {
  expect(G.verdict(G.checklist(lost, opts, []), lost)).toBe('no');
  const thin = Object.assign({}, lost, { netProfit: 175, netPct: 1.76, trades: 190, profitFactor: 1.05, maxDrawdownPct: 12.7, largestWin: 300, largestLoss: -89 });
  expect(G.verdict(G.checklist(thin, opts, []), thin)).toBe('tune');
  const good = Object.assign({}, lost, { netProfit: 2500, netPct: 25, trades: 180, profitFactor: 1.6, maxDrawdownPct: 12, largestWin: 300, largestLoss: -250 });
  const store = {};
  let m = G.remember(store, 'code A', 'BTCUSDT 1h', good);
  expect(m.others).toEqual([]);
  expect(G.verdict(G.checklist(good, opts, m.others), good)).toBe('tune');
  m = G.remember(store, 'code   A', 'XAUUSDT.P 1h', good); // whitespace does not change the rules
  expect(m.others).toEqual(['BTCUSDT 1h']);
  expect(G.verdict(G.checklist(good, opts, m.others), good)).toBe('go');
  expect(G.remember(store, 'code B', 'BTCUSDT 1h', good).others).toEqual([]);
});
