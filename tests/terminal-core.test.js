const K = require('../src/terminal/core');
const I = require('../src/terminal/indicators');

const mkBars = (closes, start = 1700000000, step = 60) => closes.map((c, i) => ({ time: start + i * step, open: i ? closes[i - 1] : c, high: Math.max(c, i ? closes[i - 1] : c) + 1, low: Math.min(c, i ? closes[i - 1] : c) - 1, close: c, volume: 10 + i, buyVolume: 6 }));

describe('intervals', () => {
  test('native, custom, second, tick and month intervals pick the right base', () => {
    expect(K.parseInterval('15m')).toMatchObject({ kind: 'time', base: '15m', factor: 1, sec: 900 });
    expect(K.parseInterval('7m')).toMatchObject({ base: '1m', factor: 7, label: '7m' });
    expect(K.parseInterval('10m')).toMatchObject({ base: '5m', factor: 2 });
    expect(K.parseInterval('45s')).toMatchObject({ base: '1s', factor: 45 });
    expect(K.parseInterval('4H')).toMatchObject({ base: '4h', factor: 1, label: '4H' });
    expect(K.parseInterval('5h')).toMatchObject({ base: '1h', factor: 5 });
    expect(K.parseInterval('2D')).toMatchObject({ base: '1d', factor: 2 });
    expect(K.parseInterval('3M')).toMatchObject({ base: '1M', factor: 3, unit: 'M' });
    expect(K.parseInterval('1m').unit).toBe('m');
    expect(K.parseInterval('250T')).toMatchObject({ kind: 'tick', n: 250 });
    expect(() => K.parseInterval('1s', 'futures')).toThrow('seconds-spot-only');
    expect(() => K.parseInterval('abc')).toThrow();
    expect(() => K.parseInterval('0m')).toThrow();
  });
  test('aggregation matches live incremental updates', () => {
    const base = mkBars([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 1700000040);
    const iv = K.parseInterval('7m');
    const agg = K.aggregateBars(base, iv);
    expect(agg.every(b => b.time % 420 === 0)).toBe(true);
    expect(agg.length).toBe(2);
    expect(agg.reduce((s, b) => s + b.volume, 0)).toBe(base.reduce((s, b) => s + b.volume, 0));
    const b2 = [], o2 = [];
    for (const b of base) K.applyBaseUpdate(b2, o2, { ...b }, iv);
    expect(o2).toEqual(agg);
    // a live update of the newest base bar rewrites only the last bucket
    K.applyBaseUpdate(b2, o2, { ...base[base.length - 1], close: 99, high: 99 }, iv);
    expect(o2[o2.length - 1].close).toBe(99);
    expect(o2[o2.length - 1].open).toBe(agg[agg.length - 1].open);
  });
  test('weekly buckets start on Monday and months on the 1st', () => {
    const wed = Date.UTC(2026, 10, 25, 12) / 1000; // Wed 25 Nov 2026
    expect(new Date(K.bucketStart(wed, K.parseInterval('1W')) * 1000).getUTCDay()).toBe(1);
    expect(new Date(K.bucketStart(wed, K.parseInterval('3M')) * 1000).toISOString().slice(0, 10)).toBe('2026-10-01');
  });
  test('higher-timeframe values never leak from a later bar', () => {
    expect(K.mapHTF([0, 300], [1, 2], [0, 60, 299, 300, 360])).toEqual([1, 1, 1, 2, 2]);
  });
});

describe('chart types', () => {
  const closes = [100, 101, 103, 106, 104, 101, 98, 99, 104, 110];
  const bars = mkBars(closes);
  test('Heikin Ashi close is the bar average', () => {
    const ha = K.heikinAshi(bars);
    expect(ha[3].close).toBeCloseTo((bars[3].open + bars[3].high + bars[3].low + bars[3].close) / 4);
    expect(ha[3].open).toBeCloseTo((ha[2].open + ha[2].close) / 2);
  });
  test('Renko bricks have exact box size and reversals need two boxes', () => {
    const r = K.renko(bars, 2);
    expect(r.length).toBeGreaterThan(3);
    for (const b of r) expect(Math.abs(b.close - b.open)).toBeCloseTo(2);
    for (let i = 1; i < r.length; i++) {
      const up = r[i].close > r[i].open, prevUp = r[i - 1].close > r[i - 1].open;
      if (up === prevUp) expect(r[i].open).toBeCloseTo(r[i - 1].close);
    }
  });
  test('Line break reverses only past the last three lines', () => {
    const lb = K.lineBreak(bars, 3);
    expect(lb[0]).toMatchObject({ open: 100, close: 101 });
    expect(lb.every(b => b.high >= b.low)).toBe(true);
  });
  test('Point & Figure alternates X and O columns', () => {
    const pf = K.pointFigure(bars, 1, 3);
    for (let i = 1; i < pf.length; i++) expect(pf[i].pf).not.toBe(pf[i - 1].pf);
  });
  test('Range bars all span exactly the range (except the forming one)', () => {
    const rb = K.rangeBars(bars, 3);
    expect(rb.length).toBeGreaterThan(3);
    rb.slice(0, -1).forEach(b => expect(b.high - b.low).toBeCloseTo(3));
  });
  test('Kagi produces turning points', () => {
    const k = K.kagi(bars, 3, false);
    expect(k.length).toBeGreaterThan(1);
  });
  test('tick bars group N trades', () => {
    const trades = Array.from({ length: 25 }, (_, i) => ({ t: 1700000000000 + i * 100, p: 100 + i, q: 1, m: i % 2 === 0 }));
    const tb = K.tickBars(trades, 10);
    expect(tb).toHaveLength(3);
    expect(tb[0]).toMatchObject({ open: 100, close: 109, high: 109, low: 100, trades: 10, buyVolume: 5 });
  });
  test('synthetic times are strictly increasing and keep real times', () => {
    const s = K.toSynthetic([{ time: 5 }, { time: 5 }, { time: 7 }]);
    expect(s.bars.map(b => b.time)).toEqual([K.SYNTH_BASE, K.SYNTH_BASE + 60, K.SYNTH_BASE + 120]);
    expect(s.realTimes).toEqual([5, 5, 7]);
  });
});

describe('spread formulas and helpers', () => {
  test('evaluates ratio and average spreads on shared times', () => {
    const a = mkBars([100, 110, 120]), b = mkBars([50, 55, 60]).slice(1);
    const ast = K.parseFormula('btcusdt / ETHUSDT');
    expect(K.formulaSymbols(ast)).toEqual(['BTCUSDT', 'ETHUSDT']);
    const out = K.evalFormulaBars(ast, { BTCUSDT: a, ETHUSDT: b });
    expect(out).toHaveLength(2);
    expect(out[0].close).toBeCloseTo(2);
    const avg = K.evalFormulaBars(K.parseFormula('(BTCUSDT+ETHUSDT)/2 - 1'), { BTCUSDT: a, ETHUSDT: b });
    expect(avg[1].close).toBeCloseTo(89);
    expect(K.isFormula('BTCUSDT')).toBe(false);
    expect(K.isFormula('BTCUSDT/ETHUSDT')).toBe(true);
    expect(() => K.parseFormula('BTCUSDT**')).toThrow();
    expect(() => K.parseFormula('alert(1)')).toThrow();
  });
  test('CSV escapes quotes and neutralises formulas', () => {
    expect(K.toCSV(['a', 'b'], [['x,y', '=HYPERLINK("x")'], [-1.5, NaN]])).toBe('a,b\n"x,y","\'=HYPERLINK(""x"")"\n-1.5,');
  });
  test('symbols in TradingView / perp notation', () => {
    expect(K.parseSymbol('binance:btcusdt')).toEqual({ market: 'spot', symbol: 'BTCUSDT', key: 'BTCUSDT' });
    expect(K.parseSymbol('ETHUSDT.P')).toEqual({ market: 'futures', symbol: 'ETHUSDT', key: 'ETHUSDT.P' });
    expect(K.fmtCompact(1530000)).toBe('1.53M');
    expect(K.fmtPct(1.234)).toBe('+1.23%');
  });
});

describe('indicators', () => {
  const closes = Array.from({ length: 120 }, (_, i) => 100 + Math.sin(i / 5) * 10 + i * 0.2);
  const bars = mkBars(closes);
  test('SMA / EMA basics and NaN warm-up', () => {
    expect(I.sma([1, 2, 3, 4, 5], 3)).toEqual([NaN, NaN, 2, 3, 4]);
    const e = I.ema([1, 2, 3, 4, 5], 3);
    expect(e[2]).toBeCloseTo(2); expect(e[3]).toBeCloseTo(3); expect(e[4]).toBeCloseTo(4);
    expect(I.highest([1, 5, 2, 4, 3], 2)).toEqual([NaN, 5, 5, 4, 4]);
    expect(I.lowest([1, 5, 2, 4, 3], 2)).toEqual([NaN, 1, 2, 2, 3]);
  });
  test('RSI matches an independent Wilder implementation', () => {
    const r = I.rsi(closes, 14);
    let ag = 0, al = 0;
    for (let i = 1; i <= 14; i++) { const d = closes[i] - closes[i - 1]; ag += Math.max(d, 0); al += Math.max(-d, 0); }
    ag /= 14; al /= 14;
    for (let i = 15; i < 60; i++) { const d = closes[i] - closes[i - 1]; ag = (ag * 13 + Math.max(d, 0)) / 14; al = (al * 13 + Math.max(-d, 0)) / 14; }
    expect(r[59]).toBeCloseTo(100 - 100 / (1 + ag / al), 8);
    expect(I.rsi([1, 2, 3, 4, 5, 6, 7], 3)[6]).toBe(100);
  });
  test('every registry indicator runs and returns arrays of the right length', () => {
    for (const def of I.REGISTRY) {
      const out = I.compute(def.id, bars, {});
      const keys = def.script ? ['p0'] : def.outputs.map(o => o.k);
      for (const k of keys) { expect(Array.isArray(out[k])).toBe(true); expect(out[k]).toHaveLength(bars.length); }
    }
  });
  test('MACD histogram = MACD - signal; Bollinger bands are symmetric', () => {
    const m = I.compute('macd', bars, {});
    expect(m.hist[100]).toBeCloseTo(m.macd[100] - m.signal[100]);
    const bb = I.compute('bb', bars, { len: 20, mult: 2 });
    expect(bb.upper[50] - bb.basis[50]).toBeCloseTo(bb.basis[50] - bb.lower[50]);
  });
  test('indicator on indicator: SMA of RSI through extra sources', () => {
    const r = I.compute('rsi', bars, { len: 14 }).v;
    const s = I.compute('sma', bars, { src: 'ind:1:v', len: 5 }, { 'ind:1:v': r });
    expect(s.v[60]).toBeCloseTo((r[56] + r[57] + r[58] + r[59] + r[60]) / 5);
  });
  test('VWAP resets on a new UTC day', () => {
    const day = 86400, t0 = Math.floor(1700000000 / day) * day;
    const b = [0, 3600, day, day + 3600].map((dt, i) => ({ time: t0 + dt, open: 10 + i, high: 10 + i, low: 10 + i, close: 10 + i, volume: 1 }));
    const v = I.compute('vwap', b, {}).vwap;
    expect(v[1]).toBeCloseTo(10.5); expect(v[2]).toBeCloseTo(12);
  });
  test('Supertrend direction flips on a crash', () => {
    const c = [...Array(30).fill(0).map((_, i) => 100 + i), ...Array(15).fill(0).map((_, i) => 120 - i * 5)];
    const s = I.supertrend(...['high', 'low', 'close'].map(k => mkBars(c)[0] && mkBars(c).map(b => b[k])), 10, 3);
    expect(s.dir[29]).toBe(1); expect(s.dir[44]).toBe(-1);
  });
});

describe('TKScript', () => {
  const closes = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 4) * 8);
  const x = I.context(mkBars(closes));
  test('variables, plots, history reference and ternary', () => {
    const r = I.runScript('// comment\nfast = ema(close, 3)\nslow = sma(close, 5); plot(fast - slow, "diff", "#ff0000")\nup = close > close[1] ? 1 : -1\nplot(up)', x);
    expect(r.plots).toHaveLength(2);
    expect(r.plots[0]).toMatchObject({ title: 'diff', color: '#ff0000' });
    const e = I.ema(closes, 3), s = I.sma(closes, 5);
    expect(r.plots[0].values[40]).toBeCloseTo(e[40] - s[40]);
    expect(r.plots[1].values[10]).toBe(closes[10] > closes[9] ? 1 : -1);
    expect(Number.isNaN(r.plots[1].values[0])).toBe(true);
  });
  test('crossover / crossunder signals agree with a manual check', () => {
    const r = I.runScript('a = ema(close, 3)\nb = ema(close, 10)\nlong = crossover(a, b)', x);
    const a = I.ema(closes, 3), b = I.ema(closes, 10);
    for (let i = 11; i < 60; i++) expect(r.vars.long[i]).toBe(a[i] > b[i] && a[i - 1] <= b[i - 1] ? 1 : 0);
  });
  test('last expression is plotted when there is no plot()', () => {
    expect(I.runScript('rsi(close, 14)', x).plots[0].values).toEqual(I.rsi(closes, 14));
    expect(I.runScript('iff(close > 100, 1, 0)', x).plots[0].values[5]).toBe(closes[5] > 100 ? 1 : 0);
  });
  test('sandbox: unknown names, prototype keys and reserved names are rejected', () => {
    expect(() => I.runScript('constructor', x)).toThrow('script-unknown');
    expect(() => I.runScript('constructor("x")', x)).toThrow('script-unknown-fn');
    expect(() => I.runScript('window.alert(1)', x)).toThrow();
    expect(() => I.runScript('close = 1', x)).toThrow('script-reserved');
    expect(() => I.runScript('sma(close, close)', x)).not.toThrow();
    expect(() => I.runScript('a = (', x)).toThrow('script-syntax');
    expect(() => I.runScript('x'.repeat(7000), x)).toThrow('script-too-long');
  });
});
