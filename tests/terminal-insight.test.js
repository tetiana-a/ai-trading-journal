const D = require('../src/terminal/derivs');
const M = require('../src/terminal/macro');
const A = require('../src/terminal/accuracy');

describe('derivs', () => {
  test('labels', () => {
    expect(D.per8h(0.0001, 4)).toBeCloseTo(0.0002, 10);
    expect(D.fundingLabel(0.001)).toBe('extreme_long');
    expect(D.fundingLabel(0.0004)).toBe('hot_long');
    expect(D.fundingLabel(0.0001)).toBe('normal');
    expect(D.fundingLabel(-0.0001)).toBe('shorts_pay');
    expect(D.fundingLabel(-0.0005)).toBe('hot_short');
    expect(D.oiRegime(2, 5)).toBe('new_longs');
    expect(D.oiRegime(2, -5)).toBe('short_covering');
    expect(D.oiRegime(-2, 5)).toBe('new_shorts');
    expect(D.oiRegime(-2, -5)).toBe('long_liquidation');
    expect(D.oiRegime(-2, 0.3)).toBe('oi_flat');
    expect(D.crowdLabel(0.75)).toBe('crowded_long');
    expect(D.crowdLabel(0.3)).toBe('crowded_short');
    expect(D.takerLabel(1.2)).toBe('buyers');
    expect(D.percentile([1, 2, 3, 4], 3)).toBe(75);
  });
  test('analyze turns raw Binance series into numbers and flags', () => {
    const t0 = 1795800000000, hr = 3600e3;
    const oiHist = Array.from({ length: 49 }, (_, i) => ({ timestamp: t0 + i * hr, sumOpenInterest: 100 + i, sumOpenInterestValue: String(1e9 * (1 + i * 0.002)) }));
    const klines = Array.from({ length: 49 }, (_, i) => ({ time: (t0 + i * hr) / 1000, close: 100 + i * 0.1 }));
    const ls = Array.from({ length: 49 }, () => ({ longShortRatio: '2.6', longAccount: '0.722', shortAccount: '0.278' }));
    const taker = Array.from({ length: 24 }, () => ({ buyVol: '120', sellVol: '100' }));
    const a = D.analyze({ premium: { lastFundingRate: '0.0005', markPrice: '100.3', indexPrice: '100', nextFundingTime: '1795900000000' }, intervalH: 8,
      fundingHist: Array.from({ length: 30 }, () => ({ fundingRate: '0.0001' })), oiHist, ls, taker, klines });
    expect(a.funding.label).toBe('hot_long');
    expect(a.funding.annualPct).toBeCloseTo(0.0005 * 3 * 365 * 100, 6);
    expect(a.funding.pctile).toBe(100);
    expect(a.basisPct).toBeCloseTo(0.3, 6);
    expect(a.oi.chg24h).toBeCloseTo((1.096 / 1.048 - 1) * 100, 6);
    expect(a.regime24h).toBe('new_longs');
    expect(a.crowd.label).toBe('crowded_long');
    expect(a.taker.ratio4h).toBeCloseTo(1.2, 10);
    expect(a.flags.map(f => f.k)).toEqual(['flag_funding_long', 'flag_crowd_long', 'flag_new_longs', 'flag_taker_buyers', 'flag_basis_pos']);
    const ctx = D.aiContext(a);
    expect(ctx).toMatchObject({ fundingRate8hPct: 0.05, longAccountPct: 72.2, oiRegime24h: 'new_longs', takerBuySell4h: 1.2 });
    expect(ctx.topTraderLongPct).toBeUndefined();
  });
  test('missing data gives na without throwing', () => {
    const a = D.analyze({});
    expect(a.regime24h).toBe('na');
    expect(a.flags).toEqual([]);
    expect(D.aiContext(a)).toEqual({});
  });
});

describe('macro (Polymarket)', () => {
  const markets = [
    { topic: 'fed', event: 'Fed Decision in December?', question: 'Will the Fed increase by 25 bps?', group: '25 bps increase', yes: 0.945, volume: 1e7, endDate: '2026-12-09T00:00:00Z', url: 'u1' },
    { topic: 'fed', event: 'Fed Decision in December?', question: 'No change?', group: 'No change', yes: 0.038, volume: 2e7, endDate: '2026-12-09T00:00:00Z' },
    { topic: 'crypto', event: 'Bitcoin 2026', question: 'BTC dip to 55k?', yes: 0.565, volume: 9e6 },
    { topic: 'gold', event: 'Gold (GC) end of December', question: 'Gold dip to 3500?', yes: 0.595, volume: 1.5e5 }
  ];
  test('topics depend on the asset', () => {
    expect(M.topicsFor('XAUUSDT').slice(0, 2)).toEqual(['fed', 'gold']);
    expect(M.topicsFor('XAUUSDT')).not.toContain('crypto');
    expect(M.topicsFor('BTCUSDT')).toContain('crypto');
  });
  test('events are grouped with outcomes by probability; AI gets compact items', () => {
    const ev = M.groupEvents(markets, M.topicsFor('BTCUSDT'), 6, 4);
    expect(ev.map(e => e.title)).toEqual(['Fed Decision in December?', 'Bitcoin 2026']);
    expect(ev[0].items.map(i => i.label)).toEqual(['25 bps increase', 'No change']);
    expect(ev[0].volume).toBe(3e7);
    const ai = M.aiEvents(markets, 'XAUUSDT', 12);
    expect(ai[0]).toEqual({ q: 'Fed Decision in December? — 25 bps increase', p: 0.945, end: '2026-12-09' });
    expect(ai.some(x => /Gold/.test(x.q))).toBe(true);
    expect(ai.some(x => /BTC/.test(x.q))).toBe(false);
  });
  test('html escapes text', () => {
    const h = M.html({ markets: [{ topic: 'fed', event: '<b>x</b>', question: 'q', yes: 0.5, volume: 2000 }] }, 'BTCUSDT', k => k, s => String(s).replace(/</g, '&lt;'));
    expect(h).toContain('&lt;b>x');
    expect(h).not.toContain('<b>x</b>');
  });
});

describe('accuracy', () => {
  const t0 = Date.UTC(2026, 10, 20, 12) ;
  const bars = (closes, highs, lows, stepMs = 15 * 60e3) => closes.map((c, i) => ({ time: (t0 + i * stepMs) / 1000, open: c, close: c, high: highs ? highs[i] : c, low: lows ? lows[i] : c }));
  const fcData = { '1h': { summary: 'strong_buy', price: 100 }, '1D': { summary: 'sell', price: 100, oscillators: [0, 0, 0, 0, 0, 0, 0, { value: 4 }] } };
  test('records from the technical summary and Claude', () => {
    const tech = A.fromTech(fcData, 'BTCUSDT', 'intraday', t0);
    expect(tech).toMatchObject({ source: 'tech', bias: 'bullish', price: 100, band: 2, due: t0 + 24 * 3600e3 });
    expect(A.fromTech(fcData, 'BTCUSDT', 'swing', t0)).toMatchObject({ bias: 'bearish', band: 4, tf: '1D' });
    const ai = A.fromAi({ price: 100, model: 'm', analysis: { bias: 'bullish', confidence: 70, scenarios: [{ probability: 60, target: 104, invalidation: 98 }, { probability: 40, target: 90, invalidation: 101 }] } }, 'BTCUSDT', 'intraday', 2, t0);
    expect(ai).toMatchObject({ source: 'ai', bias: 'bullish', confidence: 70, target: 104, invalidation: 98 });
    const bad = A.fromAi({ price: 100, analysis: { bias: 'bullish', confidence: 70, scenarios: [{ probability: 60, target: 90, invalidation: 98 }] } }, 'BTCUSDT', 'intraday', 2, t0);
    expect(bad.target).toBeUndefined();
  });
  test('evaluate: direction, first touch, MFE/MAE, Brier', () => {
    const rec = { bias: 'bullish', confidence: 70, price: 100, band: 2, target: 104, invalidation: 98, createdAt: t0, due: t0 + 4 * 15 * 60e3 };
    const r = A.evaluate(rec, bars([100, 101, 103, 102, 90], [100, 102, 104.5, 103, 91], [99.5, 100, 102, 101, 89]));
    expect(r.end).toBe(102);
    expect(r.movePct).toBeCloseTo(2, 10);
    expect(r.correct).toBe(true);
    expect(r.first).toBe('target');
    expect(r.mfePct).toBeCloseTo(4.5, 10);
    expect(r.maePct).toBeCloseTo(-0.5, 10);
    expect(r.brier).toBeCloseTo(0.09, 10);
    const both = A.evaluate(rec, bars([100, 100], [105, 100], [97, 100]));
    expect(both.first).toBe('both');
    const neutral = A.evaluate({ bias: 'neutral', price: 100, band: 2, createdAt: t0, due: t0 + 3600e3 }, bars([100, 101.5]));
    expect(neutral.correct).toBe(true);
    expect(neutral.brier).toBeUndefined();
    expect(A.evaluate(rec, [])).toBeNull();
  });
  test('stats compare the hit rate with a naive baseline', () => {
    const mk = (source, bias, move, correct, brier) => ({ source, horizon: 'intraday', status: 'done', result: { correct, movePct: move, edgePct: bias === 'bullish' ? move : -move, first: 'none', brier } });
    const s = A.stats([mk('ai', 'bullish', 1, true, 0.09), mk('ai', 'bullish', -1, false, 0.49), mk('ai', 'bearish', -2, true, 0.04), mk('ai', 'bullish', 2, true, 0.09), { source: 'ai', horizon: 'intraday', status: 'pending' }]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ source: 'ai', n: 4, hitRate: 75, baseline: 50, levelsN: 0 });
    expect(s[0].avgEdge).toBeCloseTo((1 - 1 + 2 + 2) / 4, 10);
    expect(s[0].brier).toBeCloseTo((0.09 + 0.49 + 0.04 + 0.09) / 4, 10);
  });
});
test('macro: at most two events per topic so every topic gets a slot', () => {
  const ms = ['A', 'B', 'C'].map((e, i) => ({ topic: 'inflation', event: e, question: e, yes: 0.5, volume: 1e6 - i })).concat([{ topic: 'gold', event: 'G', question: 'G', yes: 0.5, volume: 10 }]);
  expect(M.groupEvents(ms, M.topicsFor('XAUUSDT'), 6, 4).map(e => e.title)).toEqual(['G', 'A', 'B']);
});
