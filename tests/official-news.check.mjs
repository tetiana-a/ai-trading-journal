import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFeed, parseBinance, classify, buildFeed, schedule, zonedToUtc, SOURCES, SCHEDULE, createHandler, decode } from '../supabase/functions/official-news/handler.mjs';

const NOW = Date.parse('2026-11-29T16:00:00Z');
const src = id => SOURCES.find(s => s.id === id);
const rss = items => '<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>' + items.map(i =>
  '<item><title><![CDATA[' + i.title + ']]></title><link><![CDATA[' + i.link + ']]></link><pubDate>' + i.date + '</pubDate><description>' + (i.d || '') + '</description></item>').join('') + '</channel></rss>';

test('times: official wall-clock times become the right UTC instant across DST', () => {
  assert.equal(new Date(zonedToUtc('2026-12-10', '08:30', 'America/New_York')).toISOString(), '2026-12-10T13:30:00.000Z'); // EST
  assert.equal(new Date(zonedToUtc('2027-07-14', '08:30', 'America/New_York')).toISOString(), '2027-07-14T12:30:00.000Z'); // EDT
  assert.equal(new Date(zonedToUtc('2026-12-17', '14:15', 'Europe/Berlin')).toISOString(), '2026-12-17T13:15:00.000Z'); // CET
  assert.equal(new Date(zonedToUtc('2027-06-10', '14:15', 'Europe/Berlin')).toISOString(), '2027-06-10T12:15:00.000Z'); // CEST
  assert.equal(new Date(zonedToUtc('2027-03-17', '14:00', 'America/New_York')).toISOString(), '2027-03-17T18:00:00.000Z'); // after US DST start, before EU
});

test('schedule: future official events in order, with the next FOMC, CPI and NFP', () => {
  const s = schedule(NOW, NOW + 30 * 86400000);
  assert.ok(s.every((e, i) => i === 0 || s[i - 1].at <= e.at));
  assert.deepEqual(s.filter(e => e.impact === 'high').slice(0, 4).map(e => e.id), ['nfp_2026-12-04', 'fomc_2026-12-09', 'cpi_2026-12-10', 'pce_2026-12-23']);
  const fomc = s.find(e => e.kind === 'fomc');
  assert.equal(fomc.at, '2026-12-09T19:00:00.000Z'); assert.equal(fomc.sep, true);
  assert.ok(fomc.source.startsWith('https://www.federalreserve.gov/'));
  assert.ok(SCHEDULE.every(e => /^\d{4}-\d{2}-\d{2}$/.test(e.date) && /^\d\d:\d\d$/.test(e.time)));
  // every date is a weekday
  assert.ok(SCHEDULE.every(e => { const d = new Date(e.date + 'T12:00:00Z').getUTCDay(); return d > 0 && d < 6; }));
});

test('RSS and Atom parsing: CDATA, entities, links, dates; broken items are skipped', () => {
  const items = parseFeed(rss([
    { title: 'Federal Reserve issues FOMC statement', link: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261028a.htm', date: 'Wed, 28 Oct 2026 18:00:00 GMT', d: '&lt;p&gt;Rates &amp;amp; more&lt;/p&gt;' },
    { title: 'No link', link: 'javascript:alert(1)', date: 'Wed, 28 Oct 2026 18:00:00 GMT' }
  ]));
  assert.equal(items.length, 1);
  assert.equal(items[0].publishedAt, '2026-10-28T18:00:00.000Z');
  assert.equal(items[0].summary, 'Rates & more');
  const atom = parseFeed('<feed><entry><title>Fusaka mainnet announcement</title><link href="https://blog.ethereum.org/2026/11/01/x"/><updated>2026-11-01T10:00:00Z</updated><summary>Upgrade</summary></entry></feed>');
  assert.equal(atom[0].url, 'https://blog.ethereum.org/2026/11/01/x');
  assert.equal(decode('&#x1F4C8; &#8217; &unknown; Bras&iacute;lia'), '📈 ’ &unknown; Brasília');
});

test('Binance announcements become items with tickers', () => {
  const list = parseBinance({ data: { catalogs: [{ articles: [{ code: 'abc', title: 'Binance Will List Foo (FOO) with Seed Tag Applied', releaseDate: NOW - 3600000 }, { title: 'no code' }] }] } });
  assert.equal(list.length, 1);
  assert.equal(list[0].url, 'https://www.binance.com/en/support/announcement/detail/abc');
  assert.deepEqual(classify(list[0], src('binance_list')), { cat: 'listing', impact: 'high', assets: ['FOO'], scope: 'token' });
  assert.equal(classify({ title: 'Binance Futures Will Launch USDⓈ-Margined BARUSDT Perpetual Contract', summary: '' }, src('binance_list')).impact, 'medium');
  assert.deepEqual(classify({ title: 'Binance Futures Will Launch USDⓈ-Margined BARUSDT Perpetual Contract', summary: '' }, src('binance_list')).assets, ['BAR']);
  assert.equal(classify({ title: 'Binance Will Delist BAZ (BAZ), QUX (QUX) on 2026-12-05', summary: '' }, src('binance_delist')).impact, 'high');
});

test('classification: rates, inflation, jobs, speeches, crypto regulation; ordinary SEC news is low', () => {
  const c = (title, id) => classify({ title, summary: '' }, src(id));
  assert.deepEqual([c('Federal Reserve issues FOMC statement', 'fed_monetary').cat, c('Federal Reserve issues FOMC statement', 'fed_monetary').impact], ['rates', 'high']);
  assert.equal(c('Minutes of the Federal Open Market Committee, October 27-28, 2026', 'fed_all').impact, 'high');
  assert.equal(c('Consumer Price Index – October 2026', 'bls').cat, 'inflation');
  assert.equal(c('The Employment Situation — October 2026', 'bls').impact, 'high');
  assert.equal(c('Personal Income and Outlays, October 2026', 'bea').impact, 'high');
  assert.equal(c('Speech by Chair Warsh on the economic outlook', 'fed_speeches').impact, 'high');
  assert.equal(c('Speech by Vice Chair Jefferson on productivity', 'fed_speeches').impact, 'low');
  assert.equal(c('Warsh, The Economic Outlook', 'fed_speeches').impact, 'high');
  assert.equal(c('Jefferson, Monetary Policy amid Frequent and Complex Shocks', 'fed_speeches').impact, 'medium');
  assert.equal(c('Barr, Investing in America’s Underserved Communities', 'fed_speeches').impact, 'low');
  assert.equal(c("Minutes of the Board's discount rate meetings on October 19 and October 28, 2026", 'fed_monetary').impact, 'medium');
  assert.equal(classify({ title: 'SEC Investor Advisory Committee to Host Dec. 3 Virtual Meeting', summary: 'Panels on crypto custody and an order of business' }, src('sec')).impact, 'low');
  assert.equal(c('SEC: Eight Entities Used Fake Crypto Asset Trading Platforms to Steal More Than $37 Million From U.S. Investors', 'sec').impact, 'high');
  assert.equal(c('SEC Issues Proposal to Restructure the Consolidated Audit Trail', 'sec').impact, 'low');
  const sec = c('SEC Approves Rule Changes to List Spot Solana Exchange-Traded Products', 'sec');
  assert.equal(sec.impact, 'high');
  assert.equal(c('SEC Announces Roundtable on Tokenization', 'sec').impact, 'medium');
  assert.equal(c('SEC Charges Crypto Exchange With Operating Unregistered Platform', 'sec').impact, 'high');
  assert.equal(c('SEC Charges Crypto Exchange With Operating Unregistered Platform', 'sec').scope, 'crypto');
  assert.equal(c('SEC Proposes Executive and Director Compensation Disclosure Reforms', 'sec').impact, 'low');
  assert.equal(c('Bitcoin Core 30.1 released', 'bitcoin_core').impact, 'medium');
  assert.equal(c('Disclosure of a vulnerability fixed in 29.0', 'bitcoin_core').impact, 'high');
});

test('feed: de-duplicated, newest first, old and future-dated items dropped', () => {
  const it = (title, url, h) => ({ title, url, publishedAt: new Date(NOW - h * 3600000).toISOString(), summary: '' });
  const feed = buildFeed([
    { src: src('fed_all'), items: [it('Federal Reserve issues FOMC statement', 'https://www.federalreserve.gov/a.htm', 5), it('Old', 'https://www.federalreserve.gov/old.htm', 24 * 20), it('Future', 'https://www.federalreserve.gov/f.htm', -5)] },
    { src: src('fed_monetary'), items: [it('Federal Reserve issues FOMC statement', 'https://www.federalreserve.gov/a.htm?x=1', 5)] },
    { src: src('sec'), items: [it('SEC Charges Crypto Exchange With Fraud', 'https://www.sec.gov/b', 1)] }
  ], NOW);
  assert.deepEqual(feed.map(x => x.title), ['SEC Charges Crypto Exchange With Fraud', 'Federal Reserve issues FOMC statement']);
  assert.equal(feed[1].impact, 'high');
  assert.ok(feed.every(x => x.id && x.publishedAt && x.org));
});

test('handler: fixed upstream URLs only, survives failing sources, caches, keeps old items of a failed source', async () => {
  const calls = []; let fail = false;
  const fetchImpl = async url => {
    calls.push(url);
    if (fail && url.includes('federalreserve')) return new Response('', { status: 503 });
    if (url.includes('press_monetary')) return new Response(rss([{ title: 'Federal Reserve issues FOMC statement', link: 'https://www.federalreserve.gov/m.htm', date: new Date(NOW - 7200000).toUTCString() }]));
    if (url.includes('binance')) return new Response(JSON.stringify({ data: { catalogs: [{ articles: [{ code: 'z', title: 'Binance Will List Zed (ZED)', releaseDate: NOW - 600000 }] }] } }));
    if (url.includes('sec.gov')) throw new Error('down');
    return new Response('<rss></rss>');
  };
  let t = NOW;
  const h = createHandler({ fetchImpl, now: () => t });
  const r1 = await (await h(new Request('https://x/official-news'))).json();
  assert.deepEqual(new Set(calls), new Set(SOURCES.map(s => s.url)));
  assert.equal(r1.items[0].title, 'Binance Will List Zed (ZED)');
  assert.ok(r1.items.some(i => i.source === 'fed_monetary'));
  assert.equal(r1.sources.find(s => s.id === 'sec').ok, false);
  assert.ok(r1.schedule.length > 50 && r1.schedule[0].at >= new Date(NOW - 86400000).toISOString());
  const n = calls.length;
  await h(new Request('https://x/official-news'));
  assert.equal(calls.length, n, 'cached');
  t += 4 * 60000; fail = true;
  const r3 = await (await h(new Request('https://x/official-news'))).json();
  assert.ok(r3.items.some(i => i.source === 'fed_monetary'), 'last good Fed items kept while the Fed feed is down');
  assert.equal((await h(new Request('https://x/official-news', { method: 'DELETE' }))).status, 405);
});
