const O = require('../src/terminal/options.js');

const NOW = Date.UTC(2026, 10, 29, 12); // 29 Nov 2026 12:00 UTC
const row = (name, iv, oi, F = 100000, vol = 0) => ({ instrument_name: name, mark_iv: iv, open_interest: oi, underlying_price: F, estimated_delivery_price: 99800, volume: vol });

test('instrument names and Black-76 deltas', () => {
  expect(O.parseName('BTC-5DEC26-60000-C')).toEqual({ cur: 'BTC', exp: Date.UTC(2026, 11, 5, 8), strike: 60000, type: 'C' });
  expect(O.parseName('ETH-26MAR27-3500-P').type).toBe('P');
  expect(O.parseName('BTC-PERPETUAL')).toBe(null);
  expect(O.normCdf(0)).toBeCloseTo(0.5, 6);
  expect(O.normCdf(1.96)).toBeCloseTo(0.975, 3);
  const T = 30 / 365;
  expect(O.delta(100, 100, T, 50, 'C')).toBeGreaterThan(0.5);
  expect(O.delta(100, 100, T, 50, 'C') - O.delta(100, 100, T, 50, 'P')).toBeCloseTo(1, 9); // put-call parity in delta
  expect(O.delta(100, 130, T, 50, 'C')).toBeLessThan(0.2);
});

// one expiry, 26 days out, a put-skewed smile: puts dearer than calls
const smile = K => 50 + (100000 - K) / 1000 * 0.4;
const strikes = [70000, 75000, 80000, 85000, 90000, 95000, 100000, 105000, 110000, 115000, 120000, 125000, 130000];
const rows = strikes.flatMap(K => [row('BTC-25DEC26-' + K + '-C', smile(K), K === 110000 ? 900 : K === 100000 ? 300 : 100), row('BTC-25DEC26-' + K + '-P', smile(K), K === 90000 ? 700 : 100)])
  .concat([row('BTC-27NOV26-100000-C', 60, 5)]); // already expired: dropped

test('chain, ATM IV, 25-delta skew, max pain, walls and expected move', () => {
  const ch = O.chain(rows, NOW);
  expect(ch.length).toBe(1);
  const g = ch[0];
  expect(g.F).toBe(100000);
  expect(g.days).toBeCloseTo(25.83, 1);
  expect(O.atmIv(g)).toBeCloseTo(50, 6);
  const sk = O.skew(g);
  expect(sk.rr25).toBeLessThan(-2); // puts dearer
  expect(sk.c25).toBeLessThan(50); expect(sk.p25).toBeGreaterThan(50);
  const w = O.walls(g);
  expect(w.call).toBe(110000); expect(w.put).toBe(90000);
  // brute-force max pain check
  const pay = S => g.calls.reduce((s, c) => s + Math.max(0, S - c.K) * c.oi, 0) + g.puts.reduce((s, p) => s + Math.max(0, p.K - S) * p.oi, 0);
  const best = strikes.reduce((b, k) => (pay(k) < pay(b) ? k : b), strikes[0]);
  expect(O.maxPain(g)).toBe(best);
});

test('analyze: headline numbers, DVOL stats, readings and AI context', () => {
  const dv = Array.from({ length: 30 * 24 }, (_, i) => [NOW - (30 * 24 - i) * 3600000, 0, 0, 0, 40 + i / 72]); // rising 40 → 50
  const m = O.analyze(rows, NOW, dv, [[NOW - 3600000, 38]]);
  expect(m.index).toBe(99800);
  expect(m.key.exp).toBe(Date.UTC(2026, 11, 25, 8));
  expect(m.dvol).toBeCloseTo(49.99, 1);
  expect(m.dvolPctile).toBe(100);
  expect(m.dvolChg24).toBeCloseTo(24 / 72, 2);
  expect(m.ivRv).toBeCloseTo(m.dvol - 38, 6);
  expect(m.key.movePct).toBeCloseTo(50 * Math.sqrt(m.key.T), 6);
  expect(m.pcr).toBeCloseTo((100 * 12 + 700) / (100 * 11 + 900 + 300), 6);
  const keys = O.signals(m).map(s => s[0]);
  expect(keys).toEqual(expect.arrayContaining(['opt_s_iv_high', 'opt_s_iv_rich', 'opt_s_rr_put']));
  const ai = O.aiContext(m);
  expect(ai.callWall).toBe(110000);
  expect(ai.rr25_7d).toBeLessThan(-2);
  expect(Object.values(ai).every(Number.isFinite)).toBe(true);
  expect(O.aiContext(null)).toEqual({});
});

test('SVG output: open interest chart with forward and max pain, and a sparkline', () => {
  const g = O.analyze(rows, NOW, [], []).key;
  const svg = O.oiChart(g, { aria: 'OI', fwd: 'price', mp: 'Max pain' });
  expect(svg).toMatch(/^<svg/);
  expect((svg.match(/class="c"/g) || []).length).toBeGreaterThan(5);
  expect(svg).toMatch(/class="mp"/);
  expect(O.sparkline([[1, 1], [2, 3], [3, 2]], 100, 20)).toMatch(/polyline/);
  expect(O.sparkline([], 100, 20)).toBe('');
});
