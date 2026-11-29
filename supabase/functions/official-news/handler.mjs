/**
 * official-news — read-only proxy for OFFICIAL market news and the official release calendar.
 *
 * Only primary sources: the Federal Reserve, ECB, BLS, BEA, SEC, CFTC, exchange announcements
 * (Binance) and protocol teams (Ethereum Foundation, Bitcoin Core). No media, no rumours.
 * The browser cannot read these feeds directly (no CORS), so the terminal reads them here.
 * Only the fixed URLs below are fetched (no user input goes upstream); results are classified
 * by rules (category, impact, affected assets) and cached for 3 minutes.
 *
 * The release calendar is copied from the official schedules (links in SCHEDULE_SOURCES);
 * times are converted to UTC here, so every client shows them in its own time zone.
 */

export const SOURCES = [
  { id: 'fed_monetary', org: 'Federal Reserve', name: 'FOMC / monetary policy', url: 'https://www.federalreserve.gov/feeds/press_monetary.xml', cat: 'rates', scope: 'macro' },
  { id: 'fed_all', org: 'Federal Reserve', name: 'Press releases', url: 'https://www.federalreserve.gov/feeds/press_all.xml', cat: 'central_bank', scope: 'macro' },
  { id: 'fed_speeches', org: 'Federal Reserve', name: 'Speeches', url: 'https://www.federalreserve.gov/feeds/speeches.xml', cat: 'speech', scope: 'macro' },
  { id: 'ecb', org: 'ECB', name: 'Press releases', url: 'https://www.ecb.europa.eu/rss/press.html', cat: 'central_bank', scope: 'macro' },
  { id: 'bls', org: 'BLS', name: 'Latest releases (CPI, jobs)', url: 'https://www.bls.gov/feed/bls_latest.rss', cat: 'data', scope: 'macro' },
  { id: 'bea', org: 'BEA', name: 'Releases (GDP, PCE)', url: 'https://apps.bea.gov/rss/rss.xml', cat: 'data', scope: 'macro' },
  { id: 'sec', org: 'SEC', name: 'Press releases', url: 'https://www.sec.gov/news/pressreleases.rss', cat: 'regulation', scope: 'regulation' },
  { id: 'cftc', org: 'CFTC', name: 'Press releases', url: 'https://www.cftc.gov/RSS/RSSGP/rssgp.xml', cat: 'regulation', scope: 'regulation' },
  { id: 'binance_list', org: 'Binance', name: 'New listings', url: 'https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&catalogId=48&pageNo=1&pageSize=20', cat: 'listing', scope: 'token', kind: 'binance' },
  { id: 'binance_delist', org: 'Binance', name: 'Delistings', url: 'https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&catalogId=161&pageNo=1&pageSize=20', cat: 'delisting', scope: 'token', kind: 'binance' },
  { id: 'ethereum', org: 'Ethereum Foundation', name: 'Blog', url: 'https://blog.ethereum.org/feed.xml', cat: 'protocol', scope: 'token', assets: ['ETH'] },
  { id: 'bitcoin_core', org: 'Bitcoin Core', name: 'Releases & security', url: 'https://bitcoincore.org/en/rss.xml', cat: 'protocol', scope: 'token', assets: ['BTC'] }
];

export const SCHEDULE_SOURCES = {
  fomc: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm',
  cpi: 'https://www.bls.gov/schedule/news_release/cpi.htm',
  nfp: 'https://www.bls.gov/schedule/news_release/empsit.htm',
  ppi: 'https://www.bls.gov/schedule/news_release/ppi.htm',
  bea: 'https://www.bea.gov/news/schedule',
  ecb: 'https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html'
};

const NY = 'America/New_York', FRA = 'Europe/Berlin';
const MACRO = ['USD', 'BTC', 'ETH', 'XAU'];
/** Official calendar, checked against the pages above on 29 Nov 2026. FOMC dates are tentative until confirmed. */
export const SCHEDULE = [
  // FOMC: statement 14:00 ET, press conference 14:30 ET (second day of the meeting). * = with projections (SEP)
  ...[['2026-12-09', 1], ['2027-01-27'], ['2027-03-17', 1], ['2027-04-28'], ['2027-06-09', 1], ['2027-07-28'], ['2027-09-15', 1], ['2027-11-17']]
    .map(([d, sep]) => ({ kind: 'fomc', date: d, time: '14:00', tz: NY, impact: 'high', sep: !!sep, src: 'fomc' })),
  { kind: 'fomc_strategy', date: '2027-10-27', time: '14:00', tz: NY, impact: 'medium', src: 'fomc' },
  // CPI 08:30 ET
  ...['2026-12-10', '2027-01-13', '2027-02-11', '2027-03-10', '2027-04-13', '2027-05-12', '2027-06-10', '2027-07-14', '2027-08-11', '2027-09-14', '2027-10-14', '2027-11-10', '2027-12-10']
    .map(d => ({ kind: 'cpi', date: d, time: '08:30', tz: NY, impact: 'high', src: 'cpi' })),
  // Employment Situation (NFP) 08:30 ET
  ...['2026-12-04', '2027-01-08', '2027-02-05', '2027-03-05', '2027-04-02', '2027-05-07', '2027-06-04', '2027-07-02', '2027-08-06', '2027-09-03', '2027-10-08', '2027-11-05', '2027-12-03']
    .map(d => ({ kind: 'nfp', date: d, time: '08:30', tz: NY, impact: 'high', src: 'nfp' })),
  // PPI 08:30 ET (dates published so far)
  ...['2026-12-15', '2027-01-14', '2027-02-12', '2027-05-13', '2027-06-11']
    .map(d => ({ kind: 'ppi', date: d, time: '08:30', tz: NY, impact: 'medium', src: 'ppi' })),
  // BEA 08:30 ET: Personal Income and Outlays (PCE, the Fed's preferred inflation gauge) and GDP on the same morning
  ...[['2026-12-23', 'third'], ['2027-01-28', 'advance'], ['2027-02-25', 'second'], ['2027-03-31', 'third'], ['2027-04-29', 'advance'], ['2027-05-27', 'second'], ['2027-06-25', 'third'],
    ['2027-07-29', 'advance'], ['2027-08-25', 'second'], ['2027-09-30', 'third'], ['2027-10-28', 'advance'], ['2027-11-24', 'second'], ['2027-12-22', 'third']]
    .flatMap(([d, est]) => [
      { kind: 'pce', date: d, time: '08:30', tz: NY, impact: 'high', src: 'bea' },
      { kind: 'gdp', date: d, time: '08:30', tz: NY, impact: est === 'advance' ? 'high' : 'medium', estimate: est, src: 'bea' }
    ]),
  // ECB monetary policy decision 14:15 CET, press conference 14:45 CET
  ...['2026-12-17', '2027-02-04', '2027-03-18', '2027-04-29', '2027-06-10', '2027-07-22', '2027-09-09', '2027-10-28', '2027-12-16']
    .map(d => ({ kind: 'ecb', date: d, time: '14:15', tz: FRA, impact: 'medium', src: 'ecb' }))
];

/** Minutes between UTC and the wall clock of `tz` at the instant `ms`. */
export function tzOffsetMin(ms, tz) {
  const p = {};
  for (const x of new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms))) p[x.type] = x.value;
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000) / 60000;
}
/** Wall-clock date + time in `tz` → UTC milliseconds (DST-safe). */
export function zonedToUtc(date, time, tz) {
  const [y, m, d] = date.split('-').map(Number), [h, mi] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let t = guess - tzOffsetMin(guess, tz) * 60000;
  t = guess - tzOffsetMin(t, tz) * 60000;
  return t;
}

/** The calendar with UTC instants, kept from `fromMs` on. */
export function schedule(fromMs, toMs = Infinity) {
  return SCHEDULE.map(e => {
    const at = zonedToUtc(e.date, e.time, e.tz);
    return { id: e.kind + '_' + e.date, kind: e.kind, at: new Date(at).toISOString(), date: e.date, localTime: e.time, tz: e.tz, impact: e.impact, sep: !!e.sep, estimate: e.estimate || null,
      assets: e.kind === 'ecb' ? ['EUR', 'BTC', 'ETH', 'XAU'] : MACRO, source: SCHEDULE_SOURCES[e.src] };
  }).filter(e => { const t = Date.parse(e.at); return t >= fromMs && t <= toMs; }).sort((a, b) => a.at.localeCompare(b.at));
}

/* ---------- RSS / Atom ---------- */
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', ccedil: 'ç', auml: 'ä', ouml: 'ö', uuml: 'ü', szlig: 'ß', euro: '€' };
export function decode(s) {
  return String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
      return ENT[e.toLowerCase()] != null ? ENT[e.toLowerCase()] : m;
    });
}
export const stripHtml = s => decode(decode(s)).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const tag = (block, name) => {
  const m = block.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i'));
  return m ? m[1] : '';
};
/** Items from an RSS 2.0 / RDF / Atom document: title, link, date, summary. */
export function parseFeed(xml) {
  const out = [];
  const blocks = String(xml || '').match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) || [];
  for (const b of blocks) {
    const title = stripHtml(tag(b, 'title'));
    let link = decode(tag(b, 'link')).trim();
    if (!link) { const m = b.match(/<link[^>]*href="([^"]+)"/i); link = m ? decode(m[1]) : ''; }
    if (!link) link = decode(tag(b, 'guid')).trim();
    const dateRaw = stripHtml(tag(b, 'pubDate') || tag(b, 'dc:date') || tag(b, 'updated') || tag(b, 'published'));
    const t = Date.parse(dateRaw);
    const summary = stripHtml(tag(b, 'description') || tag(b, 'summary') || tag(b, 'content')).slice(0, 600);
    if (!title || !/^https?:\/\//i.test(link)) continue;
    out.push({ title: title.slice(0, 300), url: link.slice(0, 500), publishedAt: Number.isFinite(t) ? new Date(t).toISOString() : null, summary });
  }
  return out;
}
/** Binance CMS announcement list → feed items. */
export function parseBinance(json) {
  const cats = (json && json.data && json.data.catalogs) || [];
  return cats.flatMap(c => c.articles || []).map(a => ({
    title: String(a.title || '').slice(0, 300),
    url: a.code ? 'https://www.binance.com/en/support/announcement/detail/' + encodeURIComponent(a.code) : '',
    publishedAt: Number.isFinite(+a.releaseDate) ? new Date(+a.releaseDate).toISOString() : null, summary: ''
  })).filter(x => x.title && x.url);
}

/* ---------- classification ---------- */
const CRYPTO = /crypto|digital asset|bitcoin|\bether\b|ethereum|solana|\bxrp\b|dogecoin|litecoin|cardano|stablecoin|token|blockchain|\bdefi\b|virtual currenc/i;
const ACTION = /approv|charge|\bsues?\b|settle|exemption|\brules?\b|\border\b|enforcement|fraud|\bban(s|ned)?\b|\bhalt|suspend|registration|framework|guidance|clarif|steal|scheme/i;
/** The Fed Chair moves markets most; speech titles in the Fed feed start with the speaker's surname. */
export const FED_CHAIR = 'Warsh';
export function classify(item, src) {
  const t = item.title + ' ' + (item.summary || '').slice(0, 300);
  let cat = src.cat, impact = 'low', assets = src.assets ? src.assets.slice() : [], scope = src.scope;
  const tok = [...new Set([...item.title.matchAll(/\(([A-Z0-9]{2,12})\)/g)].map(m => m[1]))].slice(0, 8);
  if (src.id === 'binance_list' || src.id === 'binance_delist') {
    // spot listings and delistings move the token; futures/margin/earn additions much less
    impact = src.id === 'binance_delist' || (/will list|launchpool|hodler airdrop/i.test(item.title) && !/futures|margin|convert|earn|options|copy trading/i.test(item.title)) ? 'high' : 'medium';
    if (!tok.length) { const m = item.title.match(/\b([A-Z0-9]{2,10})USDT\b/); if (m) tok.push(m[1]); }
    assets = tok;
  } else if (src.org === 'SEC' || src.org === 'CFTC') {
    // only a crypto subject in the headline counts; a passing mention in the text does not
    if (CRYPTO.test(item.title)) { impact = ACTION.test(t) ? 'high' : 'medium'; assets = ['BTC', 'ETH', 'CRYPTO'].concat(tok); scope = 'crypto'; } else { impact = 'low'; assets = []; }
  } else if (src.cat === 'protocol') {
    impact = /security|vulnerab|incident|critical|cve-|disclosure/i.test(t) ? 'high' : /upgrade|hard ?fork|mainnet|release|fusaka|glamsterdam|activation/i.test(t) ? 'medium' : 'low';
  } else {
    assets = src.org === 'ECB' ? ['EUR', 'BTC', 'ETH', 'XAU'] : MACRO.slice();
    if (/FOMC statement|federal funds|policy rate|monetary policy decision|interest rate decision|Monetary policy decisions|issues FOMC/i.test(t)) { cat = 'rates'; impact = 'high'; }
    else if (/minutes of the Federal Open Market Committee|FOMC minutes/i.test(t)) { cat = 'rates'; impact = 'high'; }
    else if (/discount rate/i.test(item.title)) { cat = 'rates'; impact = 'medium'; }
    else if (/Consumer Price Index|\bCPI\b|Personal Income and Outlays|\bPCE\b/i.test(t)) { cat = 'inflation'; impact = 'high'; }
    else if (/Producer Price Index|\bPPI\b|Import and Export Price/i.test(t)) { cat = 'inflation'; impact = 'medium'; }
    else if (/Employment Situation|nonfarm|payroll/i.test(t)) { cat = 'jobs'; impact = 'high'; }
    else if (/Job Openings|JOLTS|Employment Cost Index|unemployment insurance/i.test(t)) { cat = 'jobs'; impact = 'medium'; }
    else if (/Gross Domestic Product|\bGDP\b/i.test(t) && !/county|state gdp only/i.test(t)) { cat = 'growth'; impact = /county|metropolitan/i.test(t) ? 'low' : 'medium'; }
    else if (src.cat === 'speech') {
      cat = 'speech';
      const chair = new RegExp('^' + FED_CHAIR + '\\b|\\bChair ' + FED_CHAIR + '\\b').test(item.title) || (/\bChair\b/.test(item.title) && !/Vice Chair/.test(item.title));
      impact = chair ? 'high' : /monetary policy|economic outlook|outlook for the economy|inflation|interest rate|labor market|balance sheet/i.test(item.title) ? 'medium' : 'low';
    }
    else if (/balance sheet|discount rate|liquidity|standing repo|emergency|stress test/i.test(t)) { cat = 'central_bank'; impact = 'medium'; }
    else if (CRYPTO.test(t)) { cat = 'regulation'; impact = 'medium'; scope = 'crypto'; }
    else { impact = 'low'; }
  }
  return { cat, impact, assets: [...new Set(assets)], scope };
}

const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };

/** Merge, classify, de-duplicate and sort the newest official items. */
export function buildFeed(results, nowMs, maxAgeDays = 14, limit = 160) {
  const seen = new Set(), items = [];
  for (const { src, items: list } of results) {
    for (const it of list || []) {
      const key = it.url.replace(/[?#].*$/, '') + '|' + it.title.toLowerCase();
      if (seen.has(key)) continue;
      const t = Date.parse(it.publishedAt || '');
      if (!Number.isFinite(t) || t > nowMs + 3600000 || nowMs - t > maxAgeDays * 86400000) continue;
      seen.add(key);
      const c = classify(it, src);
      items.push({ id: hash(key), source: src.id, org: src.org, sourceName: src.name, title: it.title, url: it.url, publishedAt: new Date(t).toISOString(), summary: (it.summary || '').slice(0, 400), category: c.cat, impact: c.impact, assets: c.assets, scope: c.scope });
    }
  }
  // the same Fed release appears in "all" and "monetary": keep one
  return items.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, limit);
}

export function createHandler({ fetchImpl = fetch, now = () => Date.now(), ttlMs = 3 * 60000, env = () => '' } = {}) {
  let cache = null;
  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' };
  const ua = (env('NEWS_CONTACT') || '').trim() ? 'AI-Trading-Journal/1.0 (' + env('NEWS_CONTACT').trim() + ')' : 'AI-Trading-Journal/1.0 (+https://tetiana-a.github.io/ai-trading-journal/)';
  const get = async src => {
    try {
      const r = await fetchImpl(src.url, { headers: { 'user-agent': ua, accept: src.kind === 'binance' ? 'application/json' : 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5' }, signal: AbortSignal.timeout(9000) });
      if (!r.ok) return { src, ok: false, error: 'HTTP ' + r.status, items: [] };
      const items = src.kind === 'binance' ? parseBinance(await r.json()) : parseFeed(await r.text());
      return { src, ok: items.length > 0, error: items.length ? null : 'empty', items };
    } catch (e) { return { src, ok: false, error: e && e.name === 'TimeoutError' ? 'timeout' : 'network', items: [] }; }
  };
  return async request => {
    if (request.method === 'OPTIONS') return new Response('{"ok":true}', { headers });
    if (request.method !== 'GET' && request.method !== 'POST') return new Response('{"error":"Method not allowed"}', { status: 405, headers });
    const t = now();
    if (!cache || t - cache.at > ttlMs) {
      const results = await Promise.all(SOURCES.map(get));
      const items = buildFeed(results, t);
      const health = results.map(r => ({ id: r.src.id, org: r.src.org, name: r.src.name, ok: r.ok, count: r.items.length, error: r.error }));
      // keep serving the last good items for sources that failed this round
      if (cache && cache.items) {
        const failed = new Set(health.filter(h => !h.ok).map(h => h.id)), have = new Set(items.map(i => i.id));
        for (const old of cache.items) if (failed.has(old.source) && !have.has(old.id)) items.push(old);
        items.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
      }
      const body = { kind: 'official', updatedAt: new Date(t).toISOString(), sources: health, items,
        schedule: schedule(t - 86400000, t + 400 * 86400000), scheduleCheckedAt: '2026-11-29', scheduleSources: SCHEDULE_SOURCES };
      cache = { at: t, items, body: JSON.stringify(body) };
    }
    return new Response(cache.body, { headers });
  };
}
