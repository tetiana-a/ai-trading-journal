const N = require('../src/terminal/news.js');

const T = Date.parse('2026-12-10T13:30:00Z'); // CPI 08:30 New York
const ev = (kind, at, impact = 'high', extra = {}) => Object.assign({ id: kind + at, kind, at: new Date(at).toISOString(), impact }, extra);
const M = 60000;
const sched = [ev('nfp', Date.parse('2026-12-04T13:30:00Z')), ev('fomc', Date.parse('2026-12-09T19:00:00Z')), ev('cpi', T), ev('ppi', Date.parse('2026-12-15T13:30:00Z'), 'medium'), ev('ecb', Date.parse('2026-12-17T13:15:00Z'), 'medium')];

test('base asset of spot, perpetual and metal symbols', () => {
  expect(N.baseOf('BTCUSDT')).toBe('BTC');
  expect(N.baseOf('ETHUSDT.P')).toBe('ETH');
  expect(N.baseOf('XAUUSDT.P')).toBe('XAU');
  expect(N.baseOf('SOLFDUSD')).toBe('SOL');
});

test('trade window around CPI: yellow 2 h before, red 30 min either side, green after 2 h', () => {
  const at = m => N.tradeWindow(sched, [], 'BTCUSDT', T + m * M).state;
  expect(at(-180)).toBe('green');
  expect(at(-90)).toBe('yellow');
  expect(at(-20)).toBe('red');
  expect(at(25)).toBe('red');
  expect(at(60)).toBe('yellow');
  expect(at(130)).toBe('green');
  const w = N.tradeWindow(sched, [], 'BTCUSDT', T - 20 * M);
  expect(w.until).toBe(T + 30 * M);
  expect(w.reason.ev.kind).toBe('cpi');
  expect(w.reason.phase).toBe('before');
});

test('FOMC stays red through the press conference (90 min) and the next high event is reported', () => {
  const f = Date.parse('2026-12-09T19:00:00Z');
  expect(N.tradeWindow(sched, [], 'ETHUSDT', f + 80 * M).state).toBe('red');
  expect(N.tradeWindow(sched, [], 'ETHUSDT', f + 100 * M).state).toBe('yellow');
  expect(N.tradeWindow(sched, [], 'ETHUSDT', f + 100 * M).next.kind).toBe('cpi');
});

test('medium releases only give caution; ECB is ignored for metals', () => {
  const ecb = Date.parse('2026-12-17T13:15:00Z');
  expect(N.tradeWindow(sched, [], 'BTCUSDT', ecb + 10 * M).state).toBe('yellow');
  expect(N.tradeWindow(sched, [], 'XAUUSDT.P', ecb + 10 * M).state).toBe('green');
  expect(N.tradeWindow(sched, [], 'BTCUSDT', Date.parse('2026-12-15T13:30:00Z') - 10 * M).state).toBe('yellow');
});

test('fresh official news: delisting of this coin is red for 2 h, crypto regulation is yellow for 1 h, other coins are untouched', () => {
  const now = Date.parse('2026-12-20T12:00:00Z');
  const items = [
    { id: 'a', impact: 'high', category: 'delisting', scope: 'token', assets: ['FOO'], publishedAt: new Date(now - 30 * M).toISOString(), org: 'Binance', title: 'Binance Will Delist FOO (FOO)' },
    { id: 'b', impact: 'high', category: 'regulation', scope: 'crypto', assets: ['BTC', 'ETH', 'CRYPTO'], publishedAt: new Date(now - 20 * M).toISOString(), org: 'SEC', title: 'SEC Charges Crypto Exchange' }
  ];
  expect(N.tradeWindow([], items, 'FOOUSDT', now).state).toBe('red');
  expect(N.tradeWindow([], items, 'SOLUSDT', now).state).toBe('yellow');
  expect(N.tradeWindow([], items, 'SOLUSDT', now + 50 * M).state).toBe('green');
  expect(N.tradeWindow([], items, 'XAUUSDT.P', now).state).toBe('green');
  expect(N.relevance(items[1], 'XAUUSDT.P')).toBe(null);
  expect(N.relevance(items[0], 'FOOUSDT')).toBe('token');
  expect(N.relevance({ scope: 'macro', assets: [] }, 'XAUUSDT.P')).toBe('macro');
});

test('filters by chip, impact and "only my asset"', () => {
  const items = [
    { id: 1, category: 'rates', impact: 'high', scope: 'macro', assets: [] },
    { id: 2, category: 'listing', impact: 'medium', scope: 'token', assets: ['FOO'] },
    { id: 3, category: 'regulation', impact: 'low', scope: 'regulation', assets: [] }
  ];
  expect(N.filterItems(items, { chip: 'all', impact: 'all' }, 'BTCUSDT').map(x => x.id)).toEqual([1, 2, 3]);
  expect(N.filterItems(items, { chip: 'all', impact: 'medium' }, 'BTCUSDT').map(x => x.id)).toEqual([1, 2]);
  expect(N.filterItems(items, { chip: 'exch', impact: 'all' }, 'BTCUSDT').map(x => x.id)).toEqual([2]);
  expect(N.filterItems(items, { chip: 'all', impact: 'all', mine: true }, 'BTCUSDT').map(x => x.id)).toEqual([1]);
  expect(N.filterItems(items, { chip: 'all', impact: 'all', mine: true }, 'FOOUSDT').map(x => x.id)).toEqual([1, 2]);
});

test('countdown text and grouping by local day', () => {
  expect(N.countdown(3 * 86400000 + 4 * 3600000, 'ru')).toBe('3 д 4 ч');
  expect(N.countdown(2 * 3600000 + 5 * M, 'en')).toBe('2h 5m');
  expect(N.countdown(-12 * M, 'ru')).toBe('12 мин назад');
  const g = N.groupByDay(sched, T - 7 * 86400000, T + 86400000);
  expect(g.reduce((n, d) => n + d.items.length, 0)).toBe(3);
});
