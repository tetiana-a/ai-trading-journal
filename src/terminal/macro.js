/**
 * TKMacro — Polymarket prediction-market probabilities for macro events
 * (Fed, inflation, growth, gold, crypto), read through the Supabase function
 * `market-events` (Polymarket has no browser CORS). Prices are crowd probabilities,
 * not certainties: they are least reliable in the middle of the 0–100 % range.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TKMacro = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const URL = 'https://fzaawuwfpewqfkwmobpj.supabase.co/functions/v1/market-events';
  const METAL = /^(XAU|XAG|XPT|XPD|COPPER|PAXG|XAUT)/;

  /** Which topics matter for the symbol, in display order. */
  function topicsFor(symbol) {
    return METAL.test(String(symbol || '')) ? ['fed', 'gold', 'inflation', 'growth'] : ['fed', 'crypto', 'inflation', 'growth'];
  }

  /** Group markets into events, outcomes sorted by probability. */
  function groupEvents(markets, topics, maxEvents, maxOutcomes, perTopic) {
    const by = new Map();
    for (const m of markets || []) {
      if (topics && !topics.includes(m.topic)) continue;
      const k = m.event || m.question;
      if (!by.has(k)) by.set(k, { title: k, topic: m.topic, url: m.url, endDate: m.endDate, volume: 0, items: [] });
      const e = by.get(k);
      e.volume += m.volume || 0;
      if (m.endDate && (!e.endDate || m.endDate < e.endDate)) e.endDate = m.endDate;
      const p = m.yes != null ? m.yes : (m.outcomes && m.outcomes[0] ? m.outcomes[0].p : NaN);
      e.items.push({ label: m.group || m.question, question: m.question, p, volume: m.volume || 0 });
    }
    const order = t => (topics ? topics.indexOf(t) : 0);
    return [...by.values()]
      .map(e => Object.assign(e, { items: e.items.sort((a, b) => b.p - a.p).slice(0, maxOutcomes || 4) }))
      .sort((a, b) => order(a.topic) - order(b.topic) || b.volume - a.volume)
      .filter((e, i, arr) => arr.slice(0, i).filter(x => x.topic === e.topic).length < (perTopic || 2)) // at most 2 events per topic, so every topic is seen
      .slice(0, maxEvents || 8);
  }

  /** Top probabilities for the Claude prompt. */
  function aiEvents(markets, symbol, n) {
    return groupEvents(markets, topicsFor(symbol), 6, 3).flatMap(e => e.items.map(i => ({ q: (e.title + ' — ' + i.label).slice(0, 200), p: +(+i.p).toFixed(3), end: (e.endDate || '').slice(0, 10) })))
      .filter(x => isFinite(x.p)).slice(0, n || 12);
  }

  let cache = null;
  async function load(force) {
    if (!force && cache && Date.now() - cache.at < 5 * 60000) return cache.data;
    const r = await fetch(URL, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    cache = { at: Date.now(), data };
    return data;
  }

  function html(data, symbol, t, esc, opts) {
    opts = opts || {};
    const events = groupEvents((data && data.markets) || [], opts.topics || topicsFor(symbol), opts.maxEvents || 6, 4);
    let h = '<section class="tk-pm"><h4>🎯 ' + t('pm_title') + ' <small class="muted">Polymarket' + (data && data.updatedAt ? ' · ' + new Date(data.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '') + '</small></h4>';
    if (!events.length) return h + '<p class="tk-hint">' + t('pm_empty') + '</p></section>';
    h += '<div class="tk-pm-grid">' + events.map(e =>
      '<div class="tk-pm-ev"><div class="tk-pm-t"><span class="tk-pm-topic">' + t('pm_t_' + e.topic) + '</span>' + (e.url ? '<a href="' + esc(e.url) + '" target="_blank" rel="noopener noreferrer">' + esc(e.title) + '</a>' : esc(e.title)) + '</div>' +
      e.items.map(i => '<div class="tk-pm-row" title="' + esc(i.question) + '"><span>' + esc(i.label) + '</span><i><b style="width:' + Math.max(1, Math.min(100, i.p * 100)).toFixed(1) + '%"></b></i><em class="mono">' + (isFinite(i.p) ? (i.p * 100 < 1 ? '<1' : Math.round(i.p * 100)) + '%' : '—') + '</em></div>').join('') +
      '<small class="muted">$' + Math.round(e.volume).toLocaleString('en-US') + (e.endDate ? ' · ' + t('pm_until') + ' ' + e.endDate.slice(0, 10) : '') + '</small></div>').join('') + '</div>';
    return h + '<p class="tk-hint">' + t('pm_note') + '</p></section>';
  }

  return { URL, topicsFor, groupEvents, aiEvents, load, html };
});
