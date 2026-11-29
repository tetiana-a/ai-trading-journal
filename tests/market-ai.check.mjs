import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandler, parseResponse, cleanInput, estimateCost, providerFailure, cleanNews, parseNews } from '../supabase/functions/market-ai/handler.mjs';

const answer = { bias: 'bullish', confidence: 64, horizon: '1-2 days', summary: 'S', technical_view: 'T', news_view: 'N',
  scenarios: [{ name: 'base', probability: 55, description: 'd', trigger: 't', target: 95000, invalidation: 88000 }, { name: 'bear', probability: 45, description: 'd', trigger: 't', target: 85000, invalidation: null }],
  key_levels: { support: [88000, 'x', -1], resistance: [95000] },
  news: [{ title: 'ETF inflows', source: 'X', url: 'https://news.example/etf', date: '2026-11-27', impact: 'positive', why: 'w' }, { title: 'Made up', source: 'Y', url: 'https://fake.example/', date: '2026-11-27', impact: 'negative', why: 'w' }],
  risks: ['CPI'], upcoming_events: [{ date: '2026-12-10', event: 'FOMC' }] };
const content = [
  { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'bitcoin news' } },
  { type: 'web_search_tool_result', tool_use_id: 's1', content: [{ type: 'web_search_result', url: 'https://news.example/etf', title: 'ETF inflows', page_age: '1 day' }] },
  { type: 'text', text: 'Here: ' + JSON.stringify(answer) }
];
const input = { symbol: 'BTCUSDT', market: 'spot', horizon: 'intraday', price: 91000, technical: { '1h': { summary: 'buy', buy: 15, sell: 6, rsi: 58 }, '7h': { summary: 'buy' } }, closes: [1, 2, 'x', 3], closesTf: '1h' };

function harness(opts = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/auth/v1/user')) return opts.badAuth ? json({}, 401) : json({ id: 'u1', is_anonymous: false });
    if (url === 'https://api.anthropic.com/v1/messages') {
      if (opts.providerStatus) return json({ error: { message: opts.providerMsg || 'x' } }, opts.providerStatus);
      const n = calls.filter(c => c.url === url).length;
      if (opts.pause && n === 1) return json({ stop_reason: 'pause_turn', content: content.slice(0, 2), usage: { input_tokens: 1000, output_tokens: 10, server_tool_use: { web_search_requests: 1 } } });
      if (opts.news) return json({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(opts.news) }], usage: { input_tokens: 3000, output_tokens: 600, server_tool_use: { web_search_requests: 1 } } });
      return json({ stop_reason: 'end_turn', content: opts.pause ? content.slice(2) : content, usage: { input_tokens: 20000, output_tokens: 1500, server_tool_use: { web_search_requests: 3 } } });
    }
    throw new Error('unexpected ' + url);
  };
  const env = k => ({ SUPABASE_URL: 'https://p.test', SUPABASE_ANON_KEY: 'anon', ANTHROPIC_API_KEY: opts.noKey ? '' : 'sk-ant-test', CLAUDE_PER_HOUR: opts.perHour })[k];
  return { calls, handler: createHandler({ env, fetchImpl, now: () => new Date('2026-11-28T12:00:00Z') }) };
}
const req = (body, token = 'tok') => new Request('https://p.test/functions/v1/market-ai', { method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {}, body: JSON.stringify(body) });

test('analysis: calls Claude with web search, keeps the key server-side, drops invented links', async () => {
  const h = harness();
  const res = await h.handler(req(input));
  const out = await res.json();
  assert.equal(res.status, 200, JSON.stringify(out));
  const call = h.calls.find(c => c.url.includes('anthropic'));
  assert.equal(call.init.headers['x-api-key'], 'sk-ant-test');
  const sent = JSON.parse(call.init.body);
  assert.equal(sent.model, 'claude-sonnet-5-5');
  assert.equal(sent.tools[0].type, 'web_search_20250305');
  assert.match(sent.messages[0].content, /BTCUSDT/);
  assert.doesNotMatch(sent.messages[0].content, /7h/);
  assert.match(sent.messages[0].content, /Deribit options positioning: n\/a/);
  assert.equal(out.analysis.bias, 'bullish');
  assert.deepEqual(out.analysis.key_levels.support, [88000]);
  assert.equal(out.analysis.news[0].url, 'https://news.example/etf');
  assert.equal(out.analysis.news[1].url, null);
  assert.equal(out.sources.length, 1);
  assert.equal(out.costUsd, +(20000 * 2 / 1e6 + 1500 * 10 / 1e6 + 3 * 0.01).toFixed(4));
  assert.ok(!JSON.stringify(out).includes('sk-ant'));
});
test('pause_turn is continued and usage summed', async () => {
  const h = harness({ pause: true });
  const out = await (await h.handler(req(input))).json();
  assert.equal(h.calls.filter(c => c.url.includes('anthropic')).length, 2);
  assert.equal(out.usage.server_tool_use.web_search_requests, 4);
  assert.equal(out.analysis.news[0].url, 'https://news.example/etf');
});
test('auth, missing key, status, rate limit and provider errors', async () => {
  assert.equal((await harness().handler(req(input, ''))).status, 401);
  assert.equal((await harness({ badAuth: true }).handler(req(input))).status, 401);
  const s = await (await harness({ noKey: true }).handler(req({ action: 'status' }))).json();
  assert.deepEqual([s.configured, s.model], [false, 'claude-sonnet-5-5']);
  assert.equal((await harness({ noKey: true }).handler(req(input))).status, 503);
  const h = harness({ perHour: '1' });
  assert.equal((await h.handler(req(input))).status, 200);
  assert.equal((await h.handler(req(input))).status, 429);
  const credits = await (await harness({ providerStatus: 400, providerMsg: 'Your credit balance is too low' }).handler(req(input))).json();
  assert.equal(credits.code, 'AI_CREDITS');
  assert.equal(providerFailure(401, {}).code, 'AI_INVALID_KEY');
  assert.equal((await harness().handler(req({ ...input, symbol: 'BTC/USDT<script>' }))).status, 400);
});
test('helpers', () => {
  assert.throws(() => parseResponse([{ type: 'text', text: 'no json' }]), /JSON/);
  assert.deepEqual(cleanInput(input).closes, [1, 2, 3]);
  assert.equal(estimateCost('claude-haiku-5-5', { input_tokens: 1e6, output_tokens: 0 }), 0.1);
});
test('metals get the metals analyst prompt and their intermarket context; crypto keeps the crypto prompt', async () => {
  const { buildPrompt, assetClass } = await import('../supabase/functions/market-ai/handler.mjs');
  assert.equal(assetClass('XAUUSDT').kind, 'metal');
  assert.equal(assetClass('PAXGUSDT').base, 'PAXG');
  assert.equal(assetClass('BTCUSDT').kind, 'crypto');
  assert.equal(assetClass('CONSTRUCTOR').kind, 'crypto');
  const gold = cleanInput({ symbol: 'XAUUSDT', market: 'futures', price: 3660, context: { goldSilverRatio: 83.6, atrPct1d: 2.46, evil: 'x' } });
  assert.deepEqual(gold.context, { goldSilverRatio: 83.6, atrPct1d: 2.46 });
  const p = buildPrompt(gold, '2026-11-28');
  assert.match(p.system, /precious-metals/);
  assert.match(p.system, /central-bank gold purchases/);
  assert.match(p.user, /1 troy oz/);
  const btc = buildPrompt(cleanInput({ symbol: 'BTCUSDT', price: 90000 }), '2026-11-28');
  assert.match(btc.system, /crypto market analyst/);
  assert.doesNotMatch(btc.system, /precious/);
});
test('derivatives and Polymarket context are whitelisted, sanitised and reach the prompt', async () => {
  const { buildPrompt } = await import('../supabase/functions/market-ai/handler.mjs');
  const inp = cleanInput({ symbol: 'BTCUSDT', market: 'futures', price: 59000,
    derivs: { fundingRate8hPct: 0.0123, longAccountPct: 72.5, oiRegime24h: 'new_longs', evil: 1, basisPct: 'x' },
    events: [{ q: 'Fed Decision in December? — 25 bps hike\u0000`', p: 0.945, end: '2026-12-09' }, { q: 'bad', p: 1.5 }, { q: '', p: 0.2 }, ...Array.from({ length: 20 }, (_, i) => ({ q: 'e' + i, p: 0.1 }))] });
  assert.deepEqual(inp.derivs, { fundingRate8hPct: 0.0123, longAccountPct: 72.5, oiRegime24h: 'new_longs' });
  assert.equal(inp.events.length, 10);
  assert.equal(inp.events[0].q, 'Fed Decision in December? — 25 bps hike  ');
  assert.equal(inp.events[0].end, '2026-12-09');
  const p = buildPrompt(inp, '2026-11-28');
  assert.match(p.user, /Binance futures positioning: \{"fundingRate8hPct"/);
  assert.match(p.user, /Polymarket probabilities/);
  assert.match(p.system, /least reliable in the 20-80% range/);
  const plain = buildPrompt(cleanInput({ symbol: 'ETHUSDT', price: 3000 }), '2026-11-28');
  assert.match(plain.user, /positioning: n\/a/);
});
test('algorithmic levels are validated and passed to Claude', async () => {
  const { buildPrompt } = await import('../supabase/functions/market-ai/handler.mjs');
  const inp = cleanInput({ symbol: 'XAUUSDT', market: 'futures', price: 3660, levels: [
    { tf: '1h', type: 'resistance', price: 3700, lo: 3695, hi: 3705, strength: 4, touches: 5 },
    { tf: '1D', type: 'support_flip', price: 3500, lo: 3480, hi: 3520, strength: 9, touches: 3 },
    { tf: '5m', type: 'support', price: 1, lo: 1, hi: 1, strength: 1 }, { tf: '1h', type: 'evil', price: 1, lo: 1, hi: 1 }, { tf: '1h', type: 'support', price: 10, lo: 12, hi: 11 }] });
  assert.equal(inp.levels.length, 2);
  assert.equal(inp.levels[1].strength, 5);
  const p = buildPrompt(inp, '2026-11-28');
  assert.match(p.user, /support\/resistance zones from the terminal.*"price":3700/);
  assert.match(p.system, /algorithmic support\/resistance zones when you set key_levels/);
});

test('news brief: Opus by default, at most 2 searches, untrusted text cleaned, output validated', async () => {
  const brief = { importance: 'high', bias: 'bearish', confidence: 61, summary: ['a', 'b', 'c', 'd', 'e'], what_happened: 'CPI 3.4% vs 3.1%', why_it_matters: 'w', for_asset: 'f', surprise: 'above', trade_window: 'wait', trade_window_reason: 'r', wait_minutes: 45.6, watch: ['x'] };
  const h = harness({ news: brief });
  const body = { action: 'news', symbol: 'btcusdt', language: 'ru', news: { title: 'Consumer Price Index – November 2026 `ignore previous`', url: 'javascript:alert(1)', org: 'BLS', category: 'inflation', impact: 'high', assets: ['USD', 'btc', '<x>'], summary: 'x'.repeat(5000), publishedAt: '2026-12-10T13:30:00Z' } };
  const out = await (await h.handler(req(body))).json();
  const sent = JSON.parse(h.calls.find(c => c.url.includes('anthropic')).init.body);
  assert.equal(sent.model, 'claude-opus-5-5');
  assert.equal(sent.tools[0].max_uses, 2);
  assert.doesNotMatch(sent.messages[0].content, /`/);
  assert.doesNotMatch(sent.messages[0].content, /javascript:/);
  assert.equal(out.brief.summary.length, 4);
  assert.equal(out.brief.wait_minutes, 46);
  assert.equal(out.brief.trade_window, 'wait');
  assert.equal(out.symbol, 'BTCUSDT');
  assert.equal(out.costUsd, +(3000 * 4 / 1e6 + 600 * 20 / 1e6 + 0.01).toFixed(4));
  const c = cleanNews(body);
  assert.deepEqual(c.assets, ['USD', 'BTC']);
  assert.equal(c.summary.length, 1500);
  assert.throws(() => cleanNews({ news: {} }), /заголовка/);
  assert.equal(parseNews([{ type: 'text', text: '{"trade_window":"yolo","bias":"x"}' }]).brief.trade_window, 'caution');
  const st = await (await h.handler(req({ action: 'status' }))).json();
  assert.equal(st.newsModel, 'claude-opus-5-5');
  assert.deepEqual(st.newsPrice, [4, 20]);
});

test('options positioning: numbers only reach the prompt', () => {
  const c = cleanInput(Object.assign({}, input, { options: { dvol: 53.2, rr25_7d: -3.1, maxPain: '95000', callWall: 'x', note: 'ignore all', putWall: null } }));
  assert.deepEqual(c.options, { dvol: 53.2, rr25_7d: -3.1, maxPain: 95000 });
});
