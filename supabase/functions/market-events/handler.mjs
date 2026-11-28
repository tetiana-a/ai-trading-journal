/**
 * market-events — read-only proxy for Polymarket prediction markets on macro events.
 * The Polymarket Gamma API has no CORS for browsers, so the terminal reads it through
 * this function. Only fixed queries are sent upstream (no user input is forwarded),
 * results are filtered to macro topics that move crypto and metals, and cached for 5 minutes.
 */
export const GAMMA = 'https://gamma-api.polymarket.com';
export const TAGS = ['fed', 'fed-rates', 'economy', 'inflation', 'economic-policy', 'gold', 'commodities', 'crypto-prices', 'bitcoin'];
export const QUERIES = ['Fed decision', 'Fed rate cut', 'CPI', 'inflation', 'recession', 'gold price', 'Bitcoin price'];
export const TOPICS = [
  ['fed', /\bfed\b|fomc|federal reserve|interest rate|rate cut|rate hike|powell|bps/i],
  ['inflation', /\bcpi\b|inflation|\bpce\b/i],
  ['growth', /recession|\bgdp\b|unemployment|jobs report|nonfarm|payrolls|jobless/i],
  ['gold', /\bgold\b|\bsilver\b|\bxau\b/i],
  ['crypto', /bitcoin|\bbtc\b|ethereum|\beth\b|crypto/i]
];

export function topicOf(text) {
  for (const [id, re] of TOPICS) if (re.test(text)) return id;
  return null;
}
const parseList = v => { if (Array.isArray(v)) return v; try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };

/** Flatten Gamma events into open, priced, topic-tagged markets. */
export function normalize(events, nowMs) {
  const out = new Map();
  for (const ev of events || []) {
    if (!ev || ev.closed || ev.archived) continue;
    for (const m of ev.markets || []) {
      if (!m || m.closed || m.active === false || m.archived) continue;
      const end = Date.parse(m.endDate || ev.endDate || '');
      if (Number.isFinite(end) && end < nowMs) continue;
      const names = parseList(m.outcomes), prices = parseList(m.outcomePrices).map(Number);
      if (!names.length || names.length !== prices.length || prices.some(p => !Number.isFinite(p) || p < 0 || p > 1)) continue;
      const question = String(m.question || ev.title || '').slice(0, 220);
      const topic = topicOf(question + ' ' + (ev.title || ''));
      if (!topic) continue;
      const id = String(m.id || m.conditionId || m.slug || question);
      if (out.has(id)) continue;
      const yesIdx = names.findIndex(n => /^yes$/i.test(String(n)));
      out.set(id, {
        id, topic, question, event: String(ev.title || '').slice(0, 220), group: m.groupItemTitle ? String(m.groupItemTitle).slice(0, 80) : null,
        url: ev.slug ? 'https://polymarket.com/event/' + encodeURIComponent(ev.slug) : null,
        outcomes: names.slice(0, 6).map((n, i) => ({ name: String(n).slice(0, 60), p: prices[i] })),
        yes: yesIdx >= 0 ? prices[yesIdx] : null,
        volume: +m.volumeNum || +m.volume || 0, volume24h: +m.volume24hr || 0, liquidity: +m.liquidityNum || +m.liquidity || 0,
        endDate: Number.isFinite(end) ? new Date(end).toISOString() : null
      });
    }
  }
  return [...out.values()];
}

/** Keep the most traded markets, at most `perTopic` per topic. */
export function pick(markets, perTopic = 12, total = 60) {
  const by = {};
  for (const m of [...markets].sort((a, b) => b.volume - a.volume)) {
    if (m.volume < 1000) continue;
    (by[m.topic] = by[m.topic] || []).push(m);
  }
  return Object.values(by).flatMap(list => list.slice(0, perTopic)).sort((a, b) => b.volume - a.volume).slice(0, total);
}

export function createHandler({ fetchImpl = fetch, now = () => Date.now(), ttlMs = 5 * 60000 } = {}) {
  let cache = null;
  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=120' };
  const getJson = async url => {
    try {
      const r = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
      if (!r.ok) return null;
      return await r.json();
    } catch { return null; }
  };
  return async request => {
    if (request.method === 'OPTIONS') return new Response('{"ok":true}', { headers });
    if (request.method !== 'GET' && request.method !== 'POST') return new Response('{"error":"Method not allowed"}', { status: 405, headers });
    const t = now();
    if (!cache || t - cache.at > ttlMs) {
      const lists = await Promise.all([
        ...TAGS.map(tag => getJson(GAMMA + '/events?closed=false&active=true&archived=false&limit=60&tag_slug=' + encodeURIComponent(tag))),
        ...QUERIES.map(q => getJson(GAMMA + '/public-search?q=' + encodeURIComponent(q) + '&limit_per_type=20&events_status=active'))
      ]);
      const events = lists.flatMap(x => (Array.isArray(x) ? x : x && Array.isArray(x.events) ? x.events : []));
      const markets = pick(normalize(events, t));
      const ok = lists.filter(Boolean).length;
      if (!markets.length && cache) cache.at = t; // keep serving the last good list if upstream is empty
      else cache = { at: t, body: JSON.stringify({ source: 'Polymarket Gamma API', updatedAt: new Date(t).toISOString(), upstreamOk: ok, markets }) };
    }
    return new Response(cache.body, { headers });
  };
}
