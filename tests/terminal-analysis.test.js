const A = require('../src/terminal/analysis');
const I = require('../src/terminal/indicators');

const bar = (i, o, h, l, c, v = 100) => ({ time: 1700000000 + i * 3600, open: o, high: h, low: l, close: c, volume: v });
/** price path → bars with small wicks */
const path = prices => prices.map((c, i) => { const o = i ? prices[i - 1] : c; return bar(i, o, Math.max(o, c) + 0.2, Math.min(o, c) - 0.2, c); });

describe('candlestick patterns', () => {
  const downtrend = [110, 108, 106, 104, 102, 100].map((c, i) => bar(i, c + 2, c + 2.2, c - 0.2, c));
  test('bullish engulfing after a decline', () => {
    const bars = [...downtrend, bar(6, 100, 100.2, 97.8, 98), bar(7, 97.5, 101.5, 97.4, 101.2)];
    const p = A.candlePatterns(bars);
    expect(p.some(x => x.code === 'BE' && x.i === 7 && x.dir === 'bull')).toBe(true);
  });
  test('hammer after a decline, doji anywhere', () => {
    const bars = [...downtrend, bar(6, 98.5, 99.3, 95, 99.2), bar(7, 99, 100, 98, 99.02)];
    const p = A.candlePatterns(bars);
    expect(p.some(x => x.code === 'H' && x.i === 6)).toBe(true);
    expect(p.some(x => x.code === 'D' && x.i === 7)).toBe(true);
  });
});

describe('swings, fib and chart patterns', () => {
  test('zigzag alternates highs and lows', () => {
    const z = A.zigzag(path([100, 105, 110, 104, 99, 106, 113, 107, 101]), 3);
    expect(z.map(p => p.type).join('')).toMatch(/^(LH)+L?$|^(HL)+H?$/);
    expect(z.slice(0, 3).map(p => p.price)).toEqual([99.8, 110.2, 98.8]);
  });
  test('auto fib anchors 0 at the newest swing and 1 at its start', () => {
    const f = A.autoFib(path([100, 110, 120, 112, 104, 115, 130]), 3);
    expect(f.levels.find(l => l.ratio === 0).price).toBeCloseTo(f.to.price);
    expect(f.levels.find(l => l.ratio === 1).price).toBeCloseTo(f.from.price);
    expect(f.levels.find(l => l.ratio === 0.5).price).toBeCloseTo((f.from.price + f.to.price) / 2);
  });
  test('detects a confirmed double top and a head & shoulders', () => {
    const dt = A.chartPatterns(path([100, 104, 108, 112, 116, 120, 115, 110, 105, 110, 115, 120.2, 115, 110, 104, 100]), { dev: 3 });
    expect(dt.some(p => p.name === 'Double Top' && p.status === 'confirmed')).toBe(true);
    const hs = A.chartPatterns(path([100, 105, 110, 115, 110, 105, 112, 120, 128, 120, 112, 106, 110, 115.3, 110, 104, 99]), { dev: 3 });
    expect(hs.some(p => p.name === 'Head & Shoulders')).toBe(true);
  });
});

describe('profiles', () => {
  test('volume profile conserves volume and puts POC at the busiest price', () => {
    const bars = [bar(0, 100, 101, 99, 100, 10), bar(1, 100, 101, 99, 100, 10), bar(2, 105, 110, 104, 109, 5)];
    const vp = A.volumeProfile(bars, 0, 2, 11);
    expect(vp.rows.reduce((s, r) => s + r.vol, 0)).toBeCloseTo(25);
    expect(vp.pocPrice).toBeGreaterThanOrEqual(99); expect(vp.pocPrice).toBeLessThanOrEqual(101.5);
    expect(vp.val).toBeLessThanOrEqual(vp.pocPrice); expect(vp.vah).toBeGreaterThanOrEqual(vp.pocPrice);
  });
  test('TPO letters one per period per session', () => {
    const day = 86400, t0 = Math.floor(1700000000 / day) * day;
    const bars = [0, 1, 2].map(k => ({ time: t0 + k * 1800, open: 100, high: 102 + k, low: 99, close: 101, volume: 1 }))
      .concat([{ time: t0 + day, open: 103, high: 104, low: 102, close: 103, volume: 1 }]);
    const s = A.tpo(bars, { step: 1 });
    expect(s).toHaveLength(2);
    expect(s[0].rows.find(r => r.price === 100).letters).toBe('ABC');
    expect(s[0].ibHigh).toBe(103);
  });
  test('footprint splits taker buys and sells per bar and price row', () => {
    const t = 1700000000;
    const fp = A.footprint([{ t: t * 1000, p: 100.4, q: 2, m: false }, { t: t * 1000 + 500, p: 100.6, q: 1, m: true }, { t: (t + 60) * 1000, p: 101, q: 3, m: false }], [t, t + 60], 60, 1);
    expect(fp.get(t)).toMatchObject({ buy: 2, sell: 1, delta: 1 });
    expect(fp.get(t).rows.get(100)).toEqual({ buy: 2, sell: 1 });
    expect(fp.get(t + 60).buy).toBe(3);
  });
});

describe('backtester', () => {
  const prices = [100, 100, 102, 104, 106, 108, 107, 105, 103, 101, 99, 100, 102, 104];
  const bars = prices.map((c, i) => bar(i, i ? prices[i - 1] : c, Math.max(c, i ? prices[i - 1] : c) + 0.5, Math.min(c, i ? prices[i - 1] : c) - 0.5, c));
  const sig = (idx, n = bars.length) => Array.from({ length: n }, (_, i) => (idx.includes(i) ? 1 : 0));
  test('fills at next bar open, no look-ahead, and closes at the end', () => {
    const r = A.backtest(bars, { longEntry: sig([1]), longExit: sig([5]) }, { commission: 0, capital: 1000 });
    expect(r.trades).toHaveLength(1);
    const t = r.trades[0];
    expect(t.entryPrice).toBe(bars[2].open); expect(t.exitPrice).toBe(bars[6].open);
    expect(t.pnl).toBeCloseTo((bars[6].open - bars[2].open) * 1000 / bars[2].open);
    expect(r.stats.netProfit).toBeCloseTo(t.pnl);
    expect(r.equity).toHaveLength(bars.length);
  });
  test('commission is charged on both sides and shorts profit from falls', () => {
    const r = A.backtest(bars, { shortEntry: sig([5]), shortExit: sig([10]) }, { commission: 0.1, capital: 1000, direction: 'short' });
    const t = r.trades[0];
    const qty = 1000 / bars[6].open;
    expect(t.pnl).toBeCloseTo((bars[6].open - bars[11].open) * qty - 1000 * 0.001 - bars[11].open * qty * 0.001);
    expect(t.pnl).toBeGreaterThan(0);
  });
  test('stop-loss / take-profit and the ambiguous-bar rule', () => {
    const wide = [bar(0, 100, 100, 100, 100), bar(1, 100, 100, 100, 100), bar(2, 100, 106, 94, 100), bar(3, 100, 100, 100, 100)];
    const s = { longEntry: [0, 1, 0, 0] };
    const pess = A.backtest(wide, s, { sl: 5, tp: 5, commission: 0 });
    expect(pess.trades[0].reason).toBe('sl'); expect(pess.ambiguous).toHaveLength(1);
    const opt = A.backtest(wide, s, { sl: 5, tp: 5, commission: 0, intrabar: 'optimistic' });
    expect(opt.trades[0].reason).toBe('tp');
    const res = A.backtest(wide, s, { sl: 5, tp: 5, commission: 0, resolve: { 2: 'tp' } });
    expect(res.trades[0].reason).toBe('tp'); expect(res.ambiguous).toHaveLength(0);
    expect(A.resolveIntrabar([bar(0, 100, 106, 99, 105), bar(1, 105, 105, 90, 91)], 'long', 95, 105)).toBe('tp');
  });
  test('preset strategies compile and produce stats on real-looking data', () => {
    const many = Array.from({ length: 400 }, (_, i) => 100 + Math.sin(i / 9) * 12 + Math.sin(i / 31) * 20);
    const bars2 = path(many);
    const x = I.context(bars2);
    for (const key of Object.keys(A.STRATEGIES)) {
      const v = I.runScript(A.STRATEGIES[key].code, x).vars;
      const r = A.backtest(bars2, { longEntry: v.long_entry, longExit: v.long_exit, shortEntry: v.short_entry, shortExit: v.short_exit }, {});
      expect(Number.isFinite(r.stats.netProfit)).toBe(true);
      expect(r.stats.maxDrawdownPct).toBeGreaterThanOrEqual(0);
    }
    const mv = I.runScript(A.STRATEGIES.ma_cross.code, x).vars;
    expect(A.backtest(bars2, { longEntry: mv.long_entry, longExit: mv.long_exit }, { direction: 'long' }).stats.trades).toBeGreaterThan(3);
  });
});
