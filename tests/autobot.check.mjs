import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createBot, decide, stopHit, signalsAt, usOpen, bybitApi, pragueDate } from '../supabase/functions/autobot/handler.mjs';

const require = createRequire(import.meta.url);
const I = require('../src/terminal/indicators.js'), N = require('../src/terminal/news.js'), R = require('../src/terminal/riskgate.js');

const cfg = { user_id: 'u1', enabled: true, mode: 'paper', symbols: ['BTCUSDT'], timeframe: '1h', strategy_name: 'ma_cross', direction: 'both', sl_pct: 1.5, tp_pct: 3, risk_pct: 1, day_loss_pct: 3, max_positions: 3, max_leverage: 3, paper_balance: 10000, news_filter: true, state: {},
  strategy_code: 'fast = ema(close, 9)\nslow = ema(close, 21)\nlong_entry = crossover(fast, slow)\nlong_exit = crossunder(fast, slow)\nshort_entry = crossunder(fast, slow)\nshort_exit = crossover(fast, slow)' };

test('decide: risk-sized entry with stop and target, or a blocked skip', () => {
  const sig = { longEntry: true, longExit: false, shortEntry: false, shortExit: false };
  const [a] = decide({ cfg, pos: null, sig, price: 100, R, equity: 10000, dayPnl: 0, openCount: 0, news: 'green' });
  assert.equal(a.type, 'open'); assert.equal(a.side, 'long');
  assert.equal(+a.sl.toFixed(4), 98.5); assert.equal(+a.tp.toFixed(4), 103);
  assert.ok(Math.abs((100 - a.sl) * a.qty - 100) < 1e-6, 'stop loses 1% of equity');
  assert.equal(decide({ cfg, pos: null, sig, price: 100, R, equity: 10000, dayPnl: -400, openCount: 0, news: 'green' })[0].reason, 'rg_day_stop');
  assert.equal(decide({ cfg, pos: null, sig, price: 100, R, equity: 10000, dayPnl: 0, openCount: 0, news: 'red' })[0].reason, 'rg_news_red');
  assert.equal(decide({ cfg: Object.assign({}, cfg, { news_filter: false }), pos: null, sig, price: 100, R, equity: 10000, dayPnl: 0, openCount: 0, news: 'red' })[0].type, 'open');
  assert.equal(decide({ cfg, pos: null, sig, price: 100, R, equity: 10000, dayPnl: 0, openCount: 3, news: 'green' })[0].reason, 'rg_max_pos');
  assert.equal(decide({ cfg, pos: null, sig, price: 100, R, equity: 10000, dayPnl: 0, openCount: 0, news: 'green', usClosed: true })[0].reason, 'us_closed');
  assert.deepEqual(decide({ cfg: Object.assign({}, cfg, { direction: 'short' }), pos: null, sig, price: 100, R, equity: 10000, dayPnl: 0, openCount: 0, news: 'green' }), []);
  // tight stop must not create a huge position: notional capped at equity × max leverage
  const [b] = decide({ cfg: Object.assign({}, cfg, { sl_pct: 0.05 }), pos: null, sig, price: 100, R, equity: 10000, dayPnl: 0, openCount: 0, news: 'green' });
  assert.ok(b.qty * 100 <= 30000 + 1e-6);
});

test('decide: exit on signal, reverse on opposite entry, hold otherwise', () => {
  const pos = { side: 'long', entry: 100 };
  assert.deepEqual(decide({ cfg, pos, sig: { longExit: false }, price: 101, R, equity: 10000, dayPnl: 0, openCount: 1, news: 'green' }), []);
  assert.equal(decide({ cfg, pos, sig: { longExit: true }, price: 101, R, equity: 10000, dayPnl: 0, openCount: 1, news: 'green' })[0].type, 'close');
  const rev = decide({ cfg, pos, sig: { shortEntry: true }, price: 101, R, equity: 10000, dayPnl: 0, openCount: 3, news: 'green' });
  assert.deepEqual(rev.map(a => a.type + (a.side || '')), ['close', 'openshort']);
});

test('stopHit ignores the entry bar history, then stop before target', () => {
  const opened = Date.parse('2026-12-05T10:20:00Z'), span = 3600;
  const bar = (h, hi, lo) => ({ time: Date.parse(`2026-12-05T${h}:00:00Z`) / 1000, high: hi, low: lo });
  const pos = { side: 'long', sl: 98, tp: 104, opened_at: new Date(opened).toISOString() };
  assert.equal(stopHit(pos, [bar('10', 105, 97)], span, 100), null, 'entry bar extremes happened before the fill');
  assert.deepEqual(stopHit(pos, [bar('10', 105, 97), bar('11', 104.5, 97.5)], span, 100), { price: 98, reason: 'sl' });
  assert.deepEqual(stopHit(pos, [bar('11', 104.2, 99)], span, 100), { price: 104, reason: 'tp' });
  assert.deepEqual(stopHit(pos, [], span, 97.9), { price: 98, reason: 'sl' });
  assert.deepEqual(stopHit(Object.assign({}, pos, { side: 'short', sl: 102, tp: 96 }), [bar('11', 101, 95)], span, 100), { price: 96, reason: 'tp' });
});

test('helpers: signals, US session, Prague date', () => {
  assert.deepEqual(signalsAt({ long_entry: [0, 1], short_entry: [0, 0] }, 1), { longEntry: true, longExit: false, shortEntry: false, shortExit: false });
  assert.equal(usOpen(Date.parse('2026-12-07T15:00:00Z')), true);
  assert.equal(usOpen(Date.parse('2026-12-05T15:00:00Z')), false); // Saturday
  assert.equal(pragueDate(Date.parse('2026-12-05T23:30:00Z')), '2026-12-06');
});

/* ---------- a whole paper run with fake database and market ---------- */
function fakeDb() {
  const st = { positions: [], events: [], trades: new Map(), cfgPatch: null, id: 0 };
  return { st, db: {
    async configs() { return [Object.assign({}, cfg, { state: {} })]; },
    async openPositions(uid, mode) { return st.positions.filter(p => p.user_id === uid && p.mode === mode && p.status === 'open'); },
    async insertPosition(row) { const p = Object.assign({ id: 'p' + (++st.id), status: 'open' }, row); st.positions.push(p); return p; },
    async closePosition(id, patch) { Object.assign(st.positions.find(p => p.id === id), patch); },
    async realized() { return st.positions.filter(p => p.status === 'closed').reduce((s, p) => s + p.pnl, 0); },
    async dayPnl() { return 0; },
    async saveConfig(uid, patch) { st.cfgPatch = patch; },
    async event(uid, level, symbol, text) { st.events.push({ level, symbol, text }); },
    async upsertTrade(row) { st.trades.set(row.external_id, row); }
  } };
}
function klines(closes, startMs) { return closes.map((c, i) => [startMs + i * 3600e3, String(c), String(c * 1.001), String(c * 0.999), String(c), '10']); }

test('paper run: opens on a crossover, writes journal + Telegram, then closes on the stop', async () => {
  // falling then rising prices → EMA9 crosses above EMA21 on the last closed bar
  const closes = Array.from({ length: 120 }, (_, i) => 100 - i * 0.2);
  for (let i = 0; i < 12; i++) closes.push(closes[closes.length - 1] + 1.2);
  let vars = I.runScript(cfg.strategy_code, I.context(closes.map((c, i) => ({ time: i, open: c, high: c, low: c, close: c, volume: 1 })))).vars;
  let k = closes.length - 1; while (k > 0 && !vars.long_entry[k]) k--;
  const series = closes.slice(0, k + 1).concat([closes[k]]); // signal on the last closed bar + a forming bar
  const start = Date.parse('2026-12-07T00:00:00Z');
  const tg = [], { st, db } = fakeDb();
  let market = klines(series, start);
  const fetchJson = async url => {
    if (url.includes('/klines')) return market;
    if (url.includes('official-news')) return { schedule: [], items: [] };
    if (url.includes('exchangeInfo')) return { symbols: [] };
    throw new Error('unexpected ' + url);
  };
  const bot = createBot({ db, fetchJson, env: () => '', now: () => start + series.length * 3600e3 - 600e3, libs: { I, N, R }, telegram: async m => { tg.push(m); return true; } });
  const r1 = await bot.run();
  assert.equal(r1[0].opened, 1, JSON.stringify(r1));
  const pos = st.positions[0];
  assert.equal(pos.side, 'long'); assert.ok(pos.sl < pos.entry && pos.tp > pos.entry);
  assert.equal(st.trades.get('bot-' + pos.id).status, 'open');
  assert.equal(st.trades.get('bot-' + pos.id).source, 'tk-bot');
  assert.match(tg[0], /PAPER .*Открыта LONG BTCUSDT/s);
  // second run on the same bar: no duplicate entry
  const again = await createBot({ db, fetchJson, env: () => '', now: () => start + series.length * 3600e3 - 300e3, libs: { I, N, R }, telegram: async () => true }).run();
  assert.equal(again[0].opened, 0);
  // price falls through the stop on the next bar
  const crash = series.concat([pos.sl * 0.98, pos.sl * 0.97]);
  market = klines(crash, start);
  const r3 = await createBot({ db, fetchJson, env: () => '', now: () => start + crash.length * 3600e3 - 600e3, libs: { I, N, R }, telegram: async m => { tg.push(m); return true; } }).run();
  assert.equal(r3[0].closed, 1);
  assert.equal(pos.status, 'closed'); assert.equal(pos.reason, 'sl'); assert.ok(pos.pnl < 0);
  assert.ok(Math.abs(pos.pnl) < 10000 * 0.013, 'loss close to the 1% risk (+fees, slippage)');
  const tr = st.trades.get('bot-' + pos.id);
  assert.equal(tr.status, 'closed'); assert.equal(tr.realized_pnl, pos.pnl);
  assert.match(tg[tg.length - 1], /Закрыта LONG BTCUSDT[\s\S]*стоп-лосс/);
});

test('testnet without keys is reported, never silently traded', async () => {
  const { st, db } = fakeDb();
  db.configs = async () => [Object.assign({}, cfg, { mode: 'testnet' })];
  const r = await createBot({ db, fetchJson: async () => [], env: () => '', libs: { I, N, R } }).run();
  assert.deepEqual(r[0].errors, ['testnet keys missing']);
  assert.match(st.cfgPatch.last_error, /BYBIT_TESTNET_KEY/);
  db.configs = async () => [Object.assign({}, cfg, { mode: 'demo' })];
  const d = await createBot({ db, fetchJson: async () => [], env: () => '', libs: { I, N, R } }).run();
  assert.deepEqual(d[0].errors, ['demo keys missing']);
  assert.match(st.cfgPatch.last_error, /BYBIT_DEMO_KEY/);
  assert.equal(st.positions.length, 0);
});

test('Bybit testnet requests are signed and use the testnet host', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { json: async () => ({ retCode: 0, result: url.includes('instruments') ? { list: [{ lotSizeFilter: { qtyStep: '0.001', minOrderQty: '0.001' }, priceFilter: { tickSize: '0.1' } }] } : { orderId: 'o1' } }) }; };
  const ex = bybitApi({ key: 'k', secret: 's', fetchImpl, now: () => 1700000000000 });
  const o = await ex.open('BTCUSDT', 'long', 0.01234, 89000.123, 95000.987);
  assert.equal(o.qty, 0.012); assert.equal(o.ref, 'o1');
  const order = calls.find(c => c.url.endsWith('/v5/order/create'));
  assert.ok(order.url.startsWith('https://api-testnet.bybit.com'));
  const body = JSON.parse(order.init.body);
  assert.deepEqual([body.side, body.orderType, body.qty, body.stopLoss, body.takeProfit], ['Buy', 'Market', '0.012', '89000.1', '95000.9']);
  assert.match(order.init.headers['X-BAPI-SIGN'], /^[0-9a-f]{64}$/);
  assert.equal(bybitApi({ key: '', secret: 's', fetchImpl }), null);
  calls.length = 0;
  await bybitApi({ key: 'k', secret: 's', fetchImpl, mode: 'demo' }).positionSize('BTCUSDT');
  assert.ok(calls[0].url.startsWith('https://api-demo.bybit.com/v5/position/list'));
});

test('switched-off bot still manages stops and manual closes, but opens nothing', async () => {
  const { st, db } = fakeDb();
  const start = Date.parse('2026-12-07T00:00:00Z');
  const closes = Array.from({ length: 80 }, (_, i) => 100 + Math.sin(i / 3));
  const p = await db.insertPosition({ user_id: 'u1', mode: 'paper', symbol: 'BTCUSDT', side: 'long', qty: 1, entry: 100, sl: 90, tp: 120, fees: 0, opened_at: new Date(start).toISOString() });
  db.configs = async () => [Object.assign({}, cfg, { enabled: false, state: { closeReq: [p.id] }, strategy_code: 'long_entry = close > 0\nshort_entry = close < 0' })];
  const fetchJson = async url => (url.includes('/klines') ? klines(closes, start) : url.includes('exchangeInfo') ? { symbols: [] } : { schedule: [], items: [] });
  const r = await createBot({ db, fetchJson, env: () => '', now: () => start + 80 * 3600e3 - 60e3, libs: { I, N, R } }).run();
  assert.equal(r[0].manageOnly, true); assert.equal(r[0].closed, 1); assert.equal(r[0].opened, 0);
  assert.equal(p.status, 'closed'); assert.equal(p.reason, 'manual');
  assert.deepEqual(st.cfgPatch.state.closeReq, []);
  const none = await createBot({ db, fetchJson, env: () => '', libs: { I, N, R } }).run();
  assert.equal(none[0].skipped, 'disabled');
});
