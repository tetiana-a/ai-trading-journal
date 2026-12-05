import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHandler, routeOf, price, pct, analyse, usSession, tradePnl, sourceBadge, COMMANDS } from '../supabase/functions/telegram-bot/handler.mjs';

const require = createRequire(import.meta.url);
const N = require('../src/terminal/news.js');
const NOW = Date.parse('2026-12-07T15:00:00Z'); // Monday, US market open

/* fake Supabase: from(table).select().eq()… thenable, insert/update */
function fakeDb(tables) {
  return { from(t) {
    const f = []; let single = false, op = 'select', payload = null, lim = Infinity;
    const b = {
      select() { return b; }, eq(k, v) { f.push(r => r[k] === v); return b; }, neq(k, v) { f.push(r => r[k] !== v); return b; }, gte(k, v) { f.push(r => r[k] >= v); return b; },
      order() { return b; }, limit(n) { lim = n; return b; }, maybeSingle() { single = true; return b; }, single() { single = true; return b; },
      insert(rows) { op = 'insert'; payload = rows; return b; }, update(p) { op = 'update'; payload = p; return b; },
      then(res) {
        tables[t] = tables[t] || [];
        if (op === 'insert') { (Array.isArray(payload) ? payload : [payload]).forEach((r, i) => tables[t].push(Object.assign({ id: t + tables[t].length + i, created_at: new Date(NOW).toISOString() }, r))); return res({ data: null, error: null }); }
        const rows = tables[t].filter(r => f.every(fn => fn(r)));
        if (op === 'update') { rows.forEach(r => Object.assign(r, payload)); return res({ data: null, error: null }); }
        const out = rows.slice(0, lim);
        res({ data: single ? (out[0] || null) : out, error: null });
      }
    };
    return b;
  } };
}
const T24 = (s, last, chg) => ({ symbol: s, lastPrice: String(last), priceChangePercent: String(chg), highPrice: String(last * 1.02), lowPrice: String(last * 0.97), quoteVolume: '123456789' });
const kl = n => Array.from({ length: n }, (_, i) => [NOW - (n - i) * 3600e3, '100', String(101 + i * 0.1), String(99 + i * 0.1), String(100 + i * 0.1), '1']);

function setup(tables) {
  const sent = [];
  const fetchImpl = async (url, init) => {
    const u = String(url);
    if (u.startsWith('https://api.telegram.org/')) { const method = u.split('/').pop(); sent.push({ method, body: JSON.parse(init.body) }); return { ok: true, json: async () => ({ ok: true }) }; }
    const json = body => ({ ok: true, json: async () => body });
    if (u.includes('/api/v3/ticker/24hr')) return json([T24('BTCUSDT', 43283.8, -4.2), T24('ETHUSDT', 2500, 1.5), T24('SOLUSDT', 140, 3), T24('BNBUSDT', 600, 0.2)]);
    if (u.includes('/fapi/v1/ticker/24hr')) return json([T24('XAUUSDT', 3660, 0.8), T24('XAGUSDT', 44, -1.1), T24('TSLAUSDT', 431, 2.4), T24('NVDAUSDT', 181, -3.3), T24('AAPLUSDT', 230, 0.1)]);
    if (u.includes('klines')) return json(kl(120));
    if (u.includes('premiumIndex')) return json({ lastFundingRate: '0.0001' });
    if (u.includes('official-news')) return json({ schedule: [{ title: 'US CPI', at: new Date(NOW + 3 * 3600e3).toISOString(), kind: 'cpi', impact: 'high' }], items: [] });
    if (u.includes('/functions/v1/autobot')) return json({ ok: true });
    throw new Error('unexpected ' + u);
  };
  const env = k => ({ TELEGRAM_BOT_TOKEN: 't', TELEGRAM_ALLOWED_CHAT_ID: '42', TELEGRAM_WEBHOOK_SECRET: 's', SUPABASE_URL: 'https://x.supabase.co' })[k] || '';
  const h = createHandler({ env, admin: fakeDb(tables), fetchImpl, libs: async () => ({ N }), now: () => NOW });
  const call = body => h(new Request('https://x/', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 's' }, body: JSON.stringify(body) }));
  return { sent, call };
}
const msg = text => ({ message: { chat: { id: 42 }, text } });
const press = data => ({ callback_query: { id: 'q', data, message: { chat: { id: 42 }, message_id: 7 } } });

test('formatting and routing helpers', () => {
  assert.equal(price(43283.8), '43 283.80');
  assert.equal(price(0.18), '0.18');
  assert.equal(pct(-4.2), '−4.20%');
  assert.equal(routeOf('/start'), 'm'); assert.equal(routeOf('📊 Рынок'), 'mk'); assert.equal(routeOf('/metals'), 'mk:m');
  assert.equal(routeOf('xau'), 'a:XAUUSDT'); assert.equal(routeOf('Tesla'), 'a:TSLAUSDT'); assert.equal(routeOf('hello'), null);
  assert.equal(usSession(NOW)[0], 'open'); assert.equal(usSession(Date.parse('2026-12-05T15:00:00Z'))[0], 'closed');
  assert.equal(tradePnl({ side: 'Short', entry: 100, exit: 90, volume: 2 }), 20);
  assert.equal(tradePnl({ realized_pnl: -5 }), -5);
  assert.deepEqual([sourceBadge({ source: 'tk-bot' }), sourceBadge({ external_id: 'tkp-1' }), sourceBadge({})], ['🤖', '🔗', '✍️']);
  assert.ok(COMMANDS.length >= 10 && COMMANDS.every(c => /^[a-z]+$/.test(c.command)));
});

test('analyse: rising market passes the system checks, red news blocks', () => {
  const up = Array.from({ length: 120 }, (_, i) => ({ h: 101 + i, l: 99 + i, c: 100 + i + (i % 3 ? 0.5 : -0.5) }));
  const a = analyse(up, up, 'green', 'na');
  assert.equal(a.trend, 'up');
  const red = analyse(up, up, 'red', 'na');
  assert.ok(red.ok < a.ok || red.verdict !== 'go');
  assert.equal(red.checks[2][0], false);
});

test('rejects strangers and wrong webhook secret', async () => {
  const { sent, call } = setup({});
  await call({ message: { chat: { id: 99 }, text: '/start' } });
  assert.equal(sent[0].body.text, 'This bot is private.');
  const env = () => '';
  const h = createHandler({ env, admin: fakeDb({}), fetchImpl: async () => ({}) });
  assert.equal((await h(new Request('https://x/', { method: 'POST', body: '{}' }))).status, 401);
});

test('/start: enables buttons (webhook with callback_query, commands, keyboard) and shows the menu', async () => {
  const { sent, call } = setup({ bot_config: [{ user_id: 'u', enabled: true, mode: 'paper', state: { equity: 10050 }, updated_at: 'z' }], trades: [] });
  await call(msg('/start'));
  const hook = sent.find(s => s.method === 'setWebhook');
  assert.deepEqual(hook.body.allowed_updates, ['message', 'callback_query']);
  assert.ok(sent.find(s => s.method === 'setMyCommands'));
  assert.ok(sent.some(s => s.body.reply_markup && s.body.reply_markup.keyboard));
  const menu = sent.filter(s => s.method === 'sendMessage').pop().body;
  assert.equal(menu.parse_mode, 'HTML');
  assert.match(menu.text, /Trading Desk/); assert.match(menu.text, /работает/); assert.match(menu.text, /US CPI/);
  assert.equal(menu.reply_markup.inline_keyboard[0][0].callback_data, 'mk');
});

test('market, group, asset card and alerts via buttons (edits the same message)', async () => {
  const tables = { bot_config: [{ user_id: 'u', enabled: false, mode: 'paper', state: {}, updated_at: 'z' }], trades: [], alerts: [] };
  const { sent, call } = setup(tables);
  await call(press('mk'));
  let e = sent.find(s => s.method === 'editMessageText').body;
  assert.match(e.text, /Крипта[\s\S]*BTC[\s\S]*43 283.80[\s\S]*Металлы[\s\S]*XAU[\s\S]*Акции[\s\S]*TSLA/);
  sent.length = 0; await call(press('mk:s'));
  e = sent.find(s => s.method === 'editMessageText').body;
  assert.match(e.text, /Акции США/); assert.match(e.text, /Биржа США открыта/);
  assert.ok(e.reply_markup.inline_keyboard.flat().some(b => b.callback_data === 'a:TSLAUSDT'));
  sent.length = 0; await call(press('a:XAUUSDT'));
  e = sent.find(s => s.method === 'editMessageText').body;
  assert.match(e.text, /XAU · Золото/); assert.match(e.text, /Проверка по системе \(\d\/4\)/); assert.match(e.text, /Funding/);
  assert.ok(e.reply_markup.inline_keyboard.flat().some(b => b.url && b.url.includes('terminal.html?symbol=XAUUSDT.P')));
  sent.length = 0; await call(press('aa:XAUUSDT:b3'));
  assert.equal(tables.alerts.length, 2);
  assert.deepEqual(tables.alerts.map(a => a.rule.direction), ['above', 'below']);
  assert.equal(tables.alerts[0].rule.market, 'futures');
  sent.length = 0; await call(press('ad:' + tables.alerts[0].id));
  assert.equal(tables.alerts[0].enabled, false);
});

test('autobot: start, close a position with confirmation, journal with badges', async () => {
  const tables = {
    bot_config: [{ user_id: 'u', enabled: false, mode: 'paper', state: {}, strategy_name: 'ma_cross', timeframe: '1h', direction: 'both', symbols: ['BTCUSDT'], risk_pct: 1, sl_pct: 1.5, tp_pct: 3, day_loss_pct: 3, max_positions: 3, max_leverage: 3, paper_balance: 10000, updated_at: 'z' }],
    bot_positions: [{ id: 'p1', user_id: 'u', mode: 'paper', status: 'open', symbol: 'BTCUSDT', side: 'long', qty: 0.1, entry: 43000, sl: 42000, tp: 45000 }],
    bot_secrets: [{ name: 'cron', value: 'k' }],
    trades: [{ user_id: 'u', external_id: 'bot-p1', source: 'tk-bot', ticker: 'BTCUSDT', side: 'Long', status: 'open', entry: 43000, volume: 0.1, trade_date: '2026-12-07' },
      { user_id: 'u', external_id: 'x1', source: 'journal', ticker: 'BTCUSD', side: 'Short', status: 'open', entry: 44000, volume: 0.05, trade_date: '2026-12-01' }]
  };
  const { sent, call } = setup(tables);
  await call(press('b:on'));
  assert.equal(tables.bot_config[0].enabled, true);
  assert.match(sent.find(s => s.method === 'editMessageText').body.text, /работает/);
  sent.length = 0; await call(press('b:pos'));
  let e = sent.find(s => s.method === 'editMessageText').body;
  assert.match(e.text, /LONG <b>BTC<\/b>/); assert.match(e.text, /\+28\.38/);
  sent.length = 0; await call(press('bc:p1'));
  e = sent.find(s => s.method === 'editMessageText').body;
  assert.match(e.text, /Закрыть/); assert.equal(e.reply_markup.inline_keyboard[0][0].callback_data, 'bcy:p1');
  sent.length = 0; await call(press('bcy:p1'));
  assert.deepEqual(tables.bot_config[0].state.closeReq, ['p1']);
  sent.length = 0; await call(msg('/open'));
  e = sent.find(s => s.method === 'sendMessage').body;
  assert.match(e.text, /🤖 🟢 L <b>BTCUSDT<\/b>/); assert.match(e.text, /✍️ 🔴 S <b>BTCUSD<\/b>/);
});
