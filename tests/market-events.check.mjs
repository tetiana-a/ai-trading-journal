import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, pick, topicOf, createHandler } from '../supabase/functions/market-events/handler.mjs';

const NOW = Date.parse('2026-11-28T12:00:00Z');
const ev = (title, markets, extra = {}) => Object.assign({ title, slug: title.toLowerCase().replace(/\W+/g, '-'), markets }, extra);
const mk = (question, prices, extra = {}) => Object.assign({ id: question, question, outcomes: '["Yes","No"]', outcomePrices: JSON.stringify(prices.map(String)), volumeNum: 50000, endDate: '2026-12-20T00:00:00Z' }, extra);

test('topics: Fed, inflation, growth, gold, crypto; everything else is dropped', () => {
  assert.equal(topicOf('Fed decision in December?'), 'fed');
  assert.equal(topicOf('Will CPI be above 3%?'), 'inflation');
  assert.equal(topicOf('US recession in 2027?'), 'growth');
  assert.equal(topicOf('Gold above $4,000 on Dec 31?'), 'gold');
  assert.equal(topicOf('Bitcoin above 100k?'), 'crypto');
  assert.equal(topicOf('Who wins the Super Bowl?'), null);
  assert.equal(topicOf('Fedora release date'), null);
});

test('normalize keeps open priced markets, parses JSON strings, drops closed/expired/broken ones and duplicates', () => {
  const list = normalize([
    ev('Fed decision in December?', [mk('25 bps cut?', [0.62, 0.38], { groupItemTitle: '25 bps decrease' }), mk('No change?', [0.35, 0.65]), mk('50+ bps cut?', [0.03, 0.97], { closed: true })]),
    ev('Fed decision in December?', [mk('25 bps cut?', [0.62, 0.38])]),
    ev('CPI November', [mk('CPI above 3%?', [0.4, 0.6], { endDate: '2026-11-01T00:00:00Z' })]),
    ev('Gold price', [mk('Gold above 4000?', ['x', 0.5])]),
    ev('NBA finals', [mk('Lakers win?', [0.2, 0.8])]),
    ev('Closed event', [mk('Fed hike?', [0.1, 0.9])], { closed: true })
  ], NOW);
  assert.deepEqual(list.map(m => m.question), ['25 bps cut?', 'No change?']);
  assert.equal(list[0].yes, 0.62);
  assert.equal(list[0].group, '25 bps decrease');
  assert.equal(list[0].topic, 'fed');
  assert.match(list[0].url, /^https:\/\/polymarket\.com\/event\/fed-decision-in-december-$/);
});

test('pick caps per topic, sorts by volume and drops illiquid markets', () => {
  const ms = Array.from({ length: 12 }, (_, i) => ({ id: 'f' + i, topic: 'fed', volume: 1e6 - i })).concat([{ id: 'g', topic: 'gold', volume: 5e5 }, { id: 'tiny', topic: 'gold', volume: 10 }]);
  const out = pick(ms, 8, 40);
  assert.equal(out.filter(m => m.topic === 'fed').length, 8);
  assert.ok(out.some(m => m.id === 'g'));
  assert.ok(!out.some(m => m.id === 'tiny'));
  assert.equal(out[0].id, 'f0');
});

test('handler sends only fixed upstream queries, merges tag and search results and caches', async () => {
  const urls = [];
  const fetchImpl = async url => {
    urls.push(url);
    if (/tag_slug=fed$/.test(url)) return new Response(JSON.stringify([ev('Fed decision in December?', [mk('25 bps cut?', [0.6, 0.4])])]));
    if (url.includes('public-search?q=gold')) return new Response(JSON.stringify({ events: [ev('Gold end of year', [mk('Gold above $4,000?', [0.3, 0.7], { volumeNum: 90000 })])] }));
    return new Response('[]', { status: url.includes('crypto-prices') ? 404 : 200 });
  };
  const h = createHandler({ fetchImpl, now: () => NOW });
  const r = await h(new Request('https://x/functions/v1/market-events?q=evil', { method: 'GET' }));
  const body = await r.json();
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(body.markets.map(m => m.question).sort(), ['25 bps cut?', 'Gold above $4,000?']);
  assert.ok(urls.every(u => u.startsWith('https://gamma-api.polymarket.com/') && !u.includes('evil')));
  const n = urls.length;
  await h(new Request('https://x/', { method: 'POST' }));
  assert.equal(urls.length, n, 'second call served from cache');
  assert.equal((await h(new Request('https://x/', { method: 'DELETE' }))).status, 405);
});
