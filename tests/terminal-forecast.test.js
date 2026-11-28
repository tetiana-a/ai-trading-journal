const Fc = require('../src/terminal/forecast');
const mk = closes => closes.map((c, i) => ({ time: 1700000000 + i * 3600, open: i ? closes[i - 1] : c, high: Math.max(c, i ? closes[i - 1] : c) + 0.3, low: Math.min(c, i ? closes[i - 1] : c) - 0.3, close: c, volume: 10 }));

test('a steady uptrend reads as buy on moving averages, a downtrend as sell', () => {
  const up = Fc.technicalSummary(mk(Array.from({ length: 260 }, (_, i) => 100 + i * 0.5 + Math.sin(i) * 0.4)));
  expect(up.mas).toHaveLength(6);
  expect(up.maSummary.buy).toBe(12);
  expect(up.maSummary.verdict).toBe('strong_buy');
  expect(['buy', 'strong_buy']).toContain(up.summary);
  const dn = Fc.technicalSummary(mk(Array.from({ length: 260 }, (_, i) => 300 - i * 0.5 + Math.sin(i) * 0.4)));
  expect(dn.maSummary.verdict).toBe('strong_sell');
  expect(['sell', 'strong_sell']).toContain(dn.summary);
});
test('oscillator table is complete and every action is a known code', () => {
  const r = Fc.technicalSummary(mk(Array.from({ length: 240 }, (_, i) => 100 + Math.sin(i / 6) * 5)));
  expect(r.oscillators).toHaveLength(12);
  for (const o of r.oscillators) expect(['buy', 'sell', 'neutral', 'overbought', 'oversold', 'high_vol', 'low_vol']).toContain(o.action);
  expect(r.counts.buy + r.counts.sell + r.counts.neutral).toBe(24);
});
test('classic pivots come from the previous candle', () => {
  const p = Fc.pivots({ open: 9, high: 12, low: 8, close: 10 });
  expect(p.classic.P).toBeCloseTo(10);
  expect(p.classic.R1).toBeCloseTo(12); expect(p.classic.S1).toBeCloseTo(8);
  expect(p.fibonacci.R1).toBeCloseTo(10 + 0.382 * 4);
  expect(p.demark.P).toBeCloseTo((2 * 12 + 8 + 10) / 4);
});
test('verdict thresholds and short input', () => {
  expect(Fc.verdict(10, 1)).toBe('strong_buy'); expect(Fc.verdict(5, 3)).toBe('buy'); expect(Fc.verdict(4, 4)).toBe('neutral');
  expect(Fc.verdict(1, 9)).toBe('strong_sell'); expect(Fc.verdict(0, 0)).toBe('neutral');
  expect(Fc.technicalSummary(mk([1, 2, 3]))).toBeNull();
});
