const M = require('../src/terminal/metals');
const day = 86400;
const mk = (closes, t0 = 1767225600, step = day) => closes.map((c, i) => ({ time: t0 + i * step, open: c, high: c * 1.01, low: c * 0.99, close: c, volume: 1 }));

test('ratios and token premium', () => {
  expect(M.ratio(3660.89, 43.77)).toBeCloseTo(83.64, 2);
  expect(M.ratio(1, 0)).toBeNaN();
  expect(M.premiumPct(3670, 3660)).toBeCloseTo(0.2732, 3);
  expect(M.premiumPct(3650, 3660)).toBeLessThan(0);
});
test('correlation is +1 for proportional moves, -1 for mirrored, and uses shared timestamps only', () => {
  const base = Array.from({ length: 60 }, (_, i) => 100 * Math.exp(0.01 * Math.sin(i) + 0.002 * i));
  const a = mk(base), b = mk(base.map(v => v * 3));
  expect(M.correlation(a, b).r).toBeCloseTo(1, 6);
  const mirror = mk(base.map(v => 10000 / v));
  expect(M.correlation(a, mirror).r).toBeCloseTo(-1, 6);
  const shifted = mk(base.slice(10), 1767225600 + 10 * day);
  const c = M.correlation(a, shifted);
  expect(c.n).toBe(49); expect(c.r).toBeCloseTo(1, 6);
  expect(M.correlation(a, b, 20).n).toBe(20);
});
test('correlation matrix is symmetric with ones on the diagonal', () => {
  const base = Array.from({ length: 40 }, (_, i) => 50 + Math.sin(i / 3) * 5 + i * 0.1);
  const cm = M.correlationMatrix({ A: mk(base), B: mk(base.map(v => v * 2 + Math.cos(v))), C: mk(base.map(v => 200 - v)) }, 30);
  expect(cm.keys).toEqual(['A', 'B', 'C']);
  for (let i = 0; i < 3; i++) { expect(cm.m[i][i]).toBe(1); for (let j = 0; j < 3; j++) expect(cm.m[i][j]).toBeCloseTo(cm.m[j][i], 12); }
  expect(cm.m[0][2]).toBeLessThan(-0.9);
});
test('volatility profile groups absolute moves by UTC hour and weekday', () => {
  // 1h bars over two days; only the 13:00 UTC bar moves by 1 %
  const bars = []; let p = 100; const t0 = Date.UTC(2026, 10, 23) / 1000; // Monday 00:00 UTC
  for (let i = 0; i < 48; i++) { const h = i % 24; if (h === 13) p *= 1.01; else if (h === 14) p /= 1.01; bars.push({ time: t0 + i * 3600, close: p }); }
  const vp = M.volatilityProfile(bars);
  expect(vp.hour[13]).toBeCloseTo(1, 6);
  expect(vp.hour[14]).toBeCloseTo((1 - 1 / 1.01) * 100, 6);
  expect(vp.hour[3]).toBe(0);
  expect(vp.hourN[0]).toBe(1); // first bar has no previous close
  expect(vp.dayN[1] + vp.dayN[2]).toBe(47);
});
test('Wilder ATR and % change', () => {
  const flat = Array.from({ length: 30 }, (_, i) => ({ time: i, open: 100, high: 102, low: 98, close: 100 }));
  expect(M.atr(flat, 14)).toBeCloseTo(4, 10);
  expect(M.atr(flat.slice(0, 10), 14)).toBeNaN();
  expect(M.changePct(mk([100, 110, 121]), 2)).toBeCloseTo(21, 10);
});
test('position size follows risk$ / stop distance and gives 1:2 / 1:3 targets', () => {
  const r = M.positionSize({ balance: 1000, riskPct: 1, entry: 3660, stop: 3640, leverage: 10, qtyStep: 0.001 });
  expect(r.side).toBe('long');
  expect(r.riskUsd).toBe(10);
  expect(r.qty).toBeCloseTo(0.5, 10);
  expect(r.qtyRounded).toBeCloseTo(0.5, 10);
  expect(r.notional).toBeCloseTo(1830, 6);
  expect(r.margin).toBeCloseTo(183, 6);
  expect(r.tp[2]).toBe(3700); expect(r.tp[3]).toBe(3720);
  expect(r.profit[2]).toBeCloseTo(20, 6);
  const s = M.positionSize({ balance: 500, riskPct: 2, entry: 43.5, stop: 44.5 });
  expect(s.side).toBe('short'); expect(s.qty).toBeCloseTo(10, 10); expect(s.tp[2]).toBe(41.5);
  expect(M.positionSize({ balance: 1000, riskPct: 1, entry: 10, stop: 10 })).toBeNull();
  expect(M.positionSize({ balance: 0, riskPct: 1, entry: 10, stop: 9 })).toBeNull();
});
test('LBMA and New York times follow daylight saving', () => {
  const winter = M.zonedTime(new Date(Date.UTC(2026, 10, 28, 12)), 10, 30, 'Europe/London');
  expect(winter.toISOString()).toBe('2026-11-28T10:30:00.000Z');
  const summer = M.zonedTime(new Date(Date.UTC(2026, 6, 15, 12)), 10, 30, 'Europe/London');
  expect(summer.toISOString()).toBe('2026-07-15T09:30:00.000Z');
  expect(M.zonedTime(new Date(Date.UTC(2026, 10, 28, 12)), 8, 30, 'America/New_York').toISOString()).toBe('2026-11-28T13:30:00.000Z');
  expect(M.zonedTime(new Date(Date.UTC(2026, 6, 15, 12)), 14, 0, 'America/New_York').toISOString()).toBe('2026-07-15T18:00:00.000Z');
  expect(M.keyTimes(new Date(Date.UTC(2026, 10, 28, 12))).map(k => k.id)).toEqual(['lbma_gold_am', 'lbma_silver', 'lbma_gold_pm', 'us_data', 'fomc']);
});
test('watchlist and instrument list cover the metals', () => {
  expect(M.WATCHLIST).toEqual(expect.arrayContaining(['XAUUSDT.P', 'XAGUSDT.P', 'XPTUSDT.P', 'XPDUSDT.P', 'COPPERUSDT.P', 'PAXGUSDT', 'XAUTUSDT']));
  for (const k of M.WATCHLIST) expect(M.METALS.find(m => m.key === k)).toBeTruthy();
});
