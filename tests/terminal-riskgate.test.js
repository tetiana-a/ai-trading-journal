const R = require('../src/terminal/riskgate.js');

describe('TKRisk.size', () => {
  test('loses exactly riskPct of equity at the stop', () => {
    const s = R.size({ entry: 100, sl: 98, riskPct: 1, equity: 10000, lev: 5 });
    expect(s.riskUsd).toBe(100);
    expect(s.qty).toBeCloseTo(50);
    expect(s.notional).toBeCloseTo(5000);
    expect(s.margin).toBeCloseTo(1000);
    expect(s.stopPct).toBeCloseTo(2);
    expect(R.size({ entry: 100, sl: 100, riskPct: 1, equity: 10000 })).toBeNull();
  });
});

describe('TKRisk.check', () => {
  const base = { side: 'buy', entry: 100, sl: 98, tp: 106, usdt: 1000, lev: 5, equity: 10000, dayPnl: 0, openCount: 0, news: 'green' };
  const codes = o => R.check(Object.assign({}, base, o)).items.map(x => x.level + ':' + x.code);
  test('a clean trade passes', () => {
    const r = R.check(base);
    expect(r.pass).toBe(true);
    expect(codes({})).toEqual(['ok:rg_risk_ok', 'ok:rg_rr_ok']);
  });
  test('blocks the classic mistakes', () => {
    expect(R.check(Object.assign({}, base, { sl: 0 })).pass).toBe(false);
    expect(codes({ sl: 101 })).toContain('block:rg_sl_side');
    expect(codes({ usdt: 2000 })).toContain('block:rg_risk_big');
    expect(codes({ dayPnl: -300 })).toContain('block:rg_day_stop');
    expect(codes({ openCount: 3 })).toContain('block:rg_max_pos');
    expect(codes({ openCount: 3, sameKeyOpen: true })).not.toContain('block:rg_max_pos');
    expect(codes({ news: 'red' })).toContain('block:rg_news_red');
    expect(codes({ side: 'sell', sl: 102, tp: 110 })).toContain('block:rg_tp_side');
  });
  test('warnings do not block', () => {
    const r = R.check(Object.assign({}, base, { tp: 101, news: 'yellow', lev: 20, usdt: 250 }));
    expect(r.pass).toBe(true);
    expect(r.items.map(x => x.code)).toEqual(expect.arrayContaining(['rg_rr_low', 'rg_news_yellow', 'rg_lev_high']));
    expect(codes({ tp: 0 })).toContain('warn:rg_no_tp');
    expect(codes({ usClosed: true })).toContain('warn:rg_us_closed');
  });
});

describe('TKRisk.montecarlo', () => {
  test('is repeatable and ordered', () => {
    const pnls = Array.from({ length: 60 }, (_, i) => (i % 3 === 0 ? -100 : 80));
    const a = R.montecarlo(pnls, 10000, { runs: 2000, seed: 3 }), b = R.montecarlo(pnls, 10000, { runs: 2000, seed: 3 });
    expect(a).toEqual(b);
    expect(a.ret.p5).toBeLessThanOrEqual(a.ret.p50);
    expect(a.ret.p50).toBeLessThanOrEqual(a.ret.p95);
    expect(a.ret.p50).toBeGreaterThan(0);
    expect(a.probLoss).toBeGreaterThanOrEqual(0);
    expect(R.mcVerdict(a)).not.toBe('no');
  });
  test('a losing set is called out and tiny sets are flagged', () => {
    const bad = R.montecarlo(Array.from({ length: 40 }, (_, i) => (i % 2 ? -120 : 100)), 10000, { runs: 2000 });
    expect(R.mcVerdict(bad)).toBe('no');
    expect(R.mcVerdict(R.montecarlo([10, -5, 3], 10000, { runs: 100 }))).toBe('few');
    expect(R.montecarlo([5], 10000)).toBeNull();
  });
});
