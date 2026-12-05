const S = require('../src/terminal/stocks.js');

test('picks only live US equity perpetuals from exchangeInfo', () => {
  const info = { symbols: [
    { symbol: 'TSLAUSDT', status: 'TRADING', quoteAsset: 'USDT', contractType: 'TRADIFI_PERPETUAL', underlyingType: 'EQUITY' },
    { symbol: 'SPYUSDT', status: 'TRADING', quoteAsset: 'USDT', contractType: 'TRADIFI_PERPETUAL', underlyingType: 'EQUITY' },
    { symbol: 'XAUUSDT', status: 'TRADING', quoteAsset: 'USDT', contractType: 'TRADIFI_PERPETUAL', underlyingType: 'COMMODITY' },
    { symbol: 'BTCUSDT', status: 'TRADING', quoteAsset: 'USDT', contractType: 'PERPETUAL', underlyingType: 'COIN' },
    { symbol: 'OLDUSDT', status: 'SETTLING', quoteAsset: 'USDT', contractType: 'TRADIFI_PERPETUAL', underlyingType: 'EQUITY' }
  ] };
  expect(S.fromExchangeInfo(info)).toEqual(['SPYUSDT', 'TSLAUSDT']);
  expect(S.fromExchangeInfo(null)).toEqual([]);
});

test('US session in New York time', () => {
  expect(S.usSession(Date.parse('2026-12-07T15:00:00Z')).state).toBe('open');   // Mon 10:00 NY
  expect(S.usSession(Date.parse('2026-12-07T12:00:00Z')).state).toBe('pre');    // Mon 07:00 NY
  expect(S.usSession(Date.parse('2026-12-07T22:00:00Z')).state).toBe('post');   // Mon 17:00 NY
  expect(S.usSession(Date.parse('2026-12-08T03:00:00Z')).state).toBe('closed'); // Mon 22:00 NY
  expect(S.usSession(Date.parse('2026-12-05T16:00:00Z'))).toMatchObject({ state: 'closed', weekend: true }); // Saturday
  expect(S.usSession(Date.parse('2026-07-06T13:45:00Z')).state).toBe('open');   // summer time: 9:45 NY
});

test('rows: filter, group, sort, names', () => {
  const hub = new Map([['TSLAUSDT', { last: 420, changePct: -3, quoteVolume: 5e8 }], ['SPYUSDT', { last: 680, changePct: 0.5, quoteVolume: 9e8 }], ['COINUSDT', { last: 300, changePct: 6, quoteVolume: 1e8 }]]);
  const syms = ['COINUSDT', 'SPYUSDT', 'TSLAUSDT'];
  expect(S.rows(syms, hub).map(r => r.base)).toEqual(['SPY', 'TSLA', 'COIN']);
  expect(S.rows(syms, hub, { sort: 'change' }).map(r => r.base)).toEqual(['COIN', 'TSLA', 'SPY']);
  expect(S.rows(syms, hub, { group: 'etf' }).map(r => r.key)).toEqual(['SPYUSDT.P']);
  expect(S.rows(syms, hub, { q: 'tesla' })[0]).toMatchObject({ base: 'TSLA', name: 'Tesla', group: 'tech' });
  expect(S.isStockKey('TSLAUSDT.P', syms)).toBe(true);
  expect(S.isStockKey('TSLAUSDT', syms)).toBe(false);
});
