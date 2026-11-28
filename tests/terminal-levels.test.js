const A = require('../src/terminal/analysis');

// Range between ~100 and ~110: smooth swings with a period of 40 bars, then price in the middle.
function rangeBars(n, lo, hi, period, t0) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const mid = (lo + hi) / 2, amp = (hi - lo) / 2;
    const c = mid + amp * Math.sin(i / period * Math.PI * 2);
    const prev = i ? out[i - 1].close : c;
    out.push({ time: (t0 || 1795000000) + i * 3600, open: prev, close: c, high: Math.max(prev, c) + 0.15, low: Math.min(prev, c) - 0.15, volume: 100 + (i % 7) * 10 });
  }
  return out;
}

test('ATR and round-number step', () => {
  const bars = Array.from({ length: 20 }, (_, i) => ({ open: 100, high: 101, low: 99, close: 100, time: i }));
  expect(A.avgTrueRange(bars, 14)).toBeCloseTo(2, 10);
  expect(A.roundStep(3660)).toBe(100);
  expect(A.roundStep(59000)).toBe(1000);
  expect(A.roundStep(2.15)).toBeCloseTo(0.1, 12);
});

test('finds the range high as resistance and the range low as support, with several touches', () => {
  const bars = rangeBars(400, 100, 110, 40);
  // end in the middle of the range
  const L = A.autoLevels(bars.slice(0, 390), { sessions: false });
  const res = L.levels.filter(z => z.type === 'resistance'), sup = L.levels.filter(z => z.type === 'support');
  expect(res.length).toBeGreaterThan(0); expect(sup.length).toBeGreaterThan(0);
  const topRes = res.sort((a, b) => b.score - a.score)[0], topSup = sup.sort((a, b) => b.score - a.score)[0];
  expect(Math.abs(topRes.price - 110.15)).toBeLessThan(0.8);
  expect(Math.abs(topSup.price - 99.85)).toBeLessThan(0.8);
  expect(topRes.touches).toBeGreaterThanOrEqual(5);
  expect(topRes.strength).toBe(5);
  expect(topRes.lo).toBeLessThanOrEqual(topRes.price); expect(topRes.hi).toBeGreaterThanOrEqual(topRes.price);
  for (const z of L.levels) { expect(z.strength).toBeGreaterThanOrEqual(1); expect(z.strength).toBeLessThanOrEqual(5); }
});

test('old resistance that is broken and retested is marked as a flip (now support)', () => {
  const first = rangeBars(240, 100, 110, 40);
  const second = rangeBars(240, 110, 120, 40, first[first.length - 1].time + 3600); // new range sits on the old top
  const L = A.autoLevels(first.concat(second).slice(0, 470), { sessions: false });
  const z = L.levels.find(x => Math.abs(x.price - 110) < 1);
  expect(z).toBeTruthy();
  expect(z.flip).toBe(true);
  expect(z.type).toBe('support');
});

test('previous day / week levels and round numbers are found and tagged', () => {
  const t0 = Date.UTC(2026, 10, 16) / 1000; // Monday
  const bars = rangeBars(24 * 12, 3600, 3700, 24, t0);
  const s = A.sessionLevels(bars);
  const names = s.map(x => x.name);
  expect(names).toEqual(expect.arrayContaining(['PDH', 'PDL', 'DO', 'PWH', 'PWL']));
  const L = A.autoLevels(bars);
  expect(L.key.some(k => k.name === 'PDH')).toBe(true);
  expect(L.round).toContain(3500);
  expect(L.levels.some(z => z.tags.some(t => /^round/.test(t) || /^P[DW][HL]$/.test(t)))).toBe(true);
});

test('daily bars give no session levels; too little data gives no levels', () => {
  const daily = rangeBars(60, 100, 110, 20).map((b, i) => Object.assign({}, b, { time: 1795000000 + i * 86400 }));
  expect(A.sessionLevels(daily)).toEqual([]);
  expect(A.autoLevels(daily.slice(0, 20)).levels).toEqual([]);
});

test('per-side limit and distance cap are respected', () => {
  const bars = rangeBars(800, 100, 110, 25);
  const L = A.autoLevels(bars, { perSide: 2, sessions: false });
  expect(L.levels.filter(z => z.type === 'support').length).toBeLessThanOrEqual(2);
  expect(L.levels.filter(z => z.type === 'resistance').length).toBeLessThanOrEqual(2);
  for (const z of L.levels) expect(Math.abs(z.distAtr)).toBeLessThanOrEqual(25);
});
