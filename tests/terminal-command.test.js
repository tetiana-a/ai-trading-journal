const C = require('../src/terminal/command.js');
const R = require('../src/terminal/rates.js');

test('tickers map to terminal symbols the way a trader types them', () => {
  expect(C.symbolOf('btc')).toBe('BTCUSDT');
  expect(C.symbolOf('XBT')).toBe('BTCUSDT');
  expect(C.symbolOf('XBTUSD')).toBe('BTCUSDT');
  expect(C.symbolOf('ETH.P')).toBe('ETHUSDT.P');
  expect(C.symbolOf('XAU')).toBe('XAUUSDT.P');
  expect(C.symbolOf('gold')).toBe('XAUUSDT.P');
  expect(C.symbolOf('SOLUSDC')).toBe('SOLUSDC');
  expect(C.symbolOf('$$')).toBe(null);
});

test('Bloomberg-style commands', () => {
  expect(C.parse('BTC OMON')).toEqual({ symbol: 'BTCUSDT', fn: 'omon', code: 'OMON' });
  expect(C.parse('xau gc')).toEqual({ symbol: 'XAUUSDT.P', fn: 'gc', code: 'GC' });
  expect(C.parse('XBTUSD Curncy GP <GO>')).toEqual({ symbol: 'BTCUSDT', fn: 'gp', code: 'GP' });
  expect(C.parse('ECO')).toEqual({ symbol: null, fn: 'eco', code: 'ECO' });
  expect(C.parse('SOL')).toEqual({ symbol: 'SOLUSDT', fn: 'gp', code: 'GP' });
  expect(C.parse('GOLD')).toEqual({ symbol: 'XAUUSDT.P', fn: 'gp', code: 'GP' });
  expect(C.parse('XAU GOLD').fn).toBe('metals');
  expect(C.parse('BTC ETH OMON').error).toBe('syntax');
  expect(C.parse('')).toBe(null);
  expect(C.suggest('BTC OM').map(s => s.code)).toEqual(['OMON']);
  expect(C.suggest('BTC ').length).toBe(C.FUNCS.length);
});

const props = (date, f) => '<m:properties><d:NEW_DATE m:type="Edm.DateTime">' + date + 'T00:00:00</d:NEW_DATE>' + Object.entries(f).map(([k, v]) => '<d:' + k + ' m:type="Edm.Double">' + v + '</d:' + k + '>').join('') + '</m:properties>';
const day = (date, lvl) => props(date, Object.fromEntries(R.NOMINAL.map(([, k], i) => [k, (lvl + 0.04 * i).toFixed(2)])));

test('Treasury XML: curve, week/month ago, spreads, breakeven, readings', () => {
  expect(R.monthKey(Date.UTC(2026, 0, 10), 1)).toBe('202512');
  const days = [];
  for (let i = 0; i < 50; i++) { const d = new Date(Date.UTC(2026, 9, 10) + i * 86400000); if (d.getUTCDay() % 6) days.push(day(d.toISOString().slice(0, 10), 4 + i * 0.004)); }
  const nom = R.parseXml('<feed>' + days.join('') + '</feed>');
  const last = nom[nom.length - 1].date;
  const real = R.parseXml(props(last, { TC_5YEAR: '1.40', TC_10YEAR: '1.80' }) + props(nom[nom.length - 6].date, { TC_10YEAR: '1.60' }));
  const b = R.build(nom, real);
  expect(b.date).toBe(last);
  expect(b.y10).toBeCloseTo(b.curve[10].y, 9);
  expect(b.spreads.s2s10).toBeCloseTo(+(b.y10 - b.y2).toFixed(2), 9);
  expect(b.spreads.breakeven10).toBeCloseTo(+(b.y10 - 1.8).toFixed(2), 9);
  expect(b.changes.r10w).toBeCloseTo(0.2, 9);
  expect(b.weekAgo.date < last && b.monthAgo.date < b.weekAgo.date).toBe(true);
  expect(R.signals(b).map(s => s[0])).toEqual(expect.arrayContaining(['gc_s_normal', 'gc_s_real_up']));
  expect(R.curveSvg(b, { aria: 'x', real: 'r' })).toMatch(/class="now"/);
  expect(R.historySvg(b.series, { aria: 'h' })).toMatch(/class="real"/);
  expect(R.build([], [])).toBe(null);
});
