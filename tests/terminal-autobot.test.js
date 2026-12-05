const B = require('../src/terminal/autobot.js');

test('sanitize keeps values inside the limits the database accepts', () => {
  const v = B.sanitize({ mode: 'live', symbols: 'btc, ETHUSDT.P, xau ; bad-sym, TSLA', timeframe: '7m', direction: 'up', sl_pct: '0', tp_pct: '99', risk_pct: '12', day_loss_pct: 'x', max_positions: '50', max_leverage: '125', paper_balance: '', news_filter: 1, strategy_code: 'long_entry = 1' });
  expect(v.mode).toBe('paper');
  expect(v.symbols).toEqual(['BTCUSDT', 'ETHUSDT', 'XAUUSDT', 'TSLAUSDT']);
  expect(v).toMatchObject({ timeframe: '1h', direction: 'both', sl_pct: 0.1, tp_pct: 50, risk_pct: 5, day_loss_pct: 3, max_positions: 20, max_leverage: 10, news_filter: true });
  expect(B.sanitize({ mode: 'testnet', symbols: '' }).symbols).toEqual(B.DEFAULTS.symbols);
  expect(B.sanitize({ mode: 'testnet' }).mode).toBe('testnet');
  expect(B.sanitize({ mode: 'demo' }).mode).toBe('demo');
});

test('stats: win rate, profit factor, net', () => {
  expect(B.stats([{ pnl: 100 }, { pnl: -50 }, { pnl: 30 }, { pnl: -20 }])).toEqual({ n: 4, net: 60, winRate: 50, pf: 130 / 70 });
  expect(B.stats([])).toEqual({ n: 0, net: 0, winRate: 0, pf: 0 });
});
