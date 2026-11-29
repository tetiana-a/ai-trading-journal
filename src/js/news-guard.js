/**
 * News guard for the journal's "New trade" form: the official trade-window light
 * (green / yellow / red) for the ticker being entered, plus the next top-tier official release.
 * Same data and rules as the terminal's "Official news" tab (src/terminal/news.js).
 */
(function () {
  'use strict';
  const N = window.TKNews;
  if (!N) return;
  const L = {
    ru: { green: 'Можно торговать по плану', yellow: 'Осторожно: повышенный риск', red: 'Не открывать новые сделки', next: 'Следующее важное', in: 'через', until: 'до', open: 'Календарь и официальные новости →', soon: 'Скоро выходит', after: 'Только что вышло', fresh: 'Свежая важная новость',
      k: { fomc: 'ФРС: решение по ставке', fomc_strategy: 'ФРС: заседание по стратегии', cpi: 'Инфляция США (CPI)', nfp: 'Рынок труда США (NFP)', ppi: 'Цены производителей (PPI)', pce: 'Инфляция PCE', gdp: 'ВВП США', ecb: 'ЕЦБ: решение по ставке' } },
    en: { green: 'Normal: trade your plan', yellow: 'Caution: elevated risk', red: 'Do not open new trades', next: 'Next important', in: 'in', until: 'until', open: 'Calendar & official news →', soon: 'Coming up', after: 'Just released', fresh: 'Fresh important news',
      k: { fomc: 'Fed rate decision', fomc_strategy: 'Fed strategy meeting', cpi: 'US inflation (CPI)', nfp: 'US jobs report (NFP)', ppi: 'Producer prices (PPI)', pce: 'PCE inflation', gdp: 'US GDP', ecb: 'ECB rate decision' } }
  };
  let data = null;
  const lang = () => { let l; try { l = localStorage.getItem('tk_lang'); } catch (_) { l = null; } return l === 'ru' || l === 'uk' || !l ? 'ru' : 'en'; };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  function box() {
    let el = document.getElementById('newsGuard');
    if (el) return el;
    const card = document.querySelector('#add .form-card');
    if (!card) return null;
    el = document.createElement('div');
    el.id = 'newsGuard'; el.className = 'news-guard'; el.setAttribute('role', 'status');
    card.parentNode.insertBefore(el, card);
    return el;
  }
  function render() {
    const el = box(); if (!el || !data) return;
    const l = L[lang()], input = document.getElementById('fTicker');
    const sym = (input && input.value.trim().toUpperCase().replace(/[^A-Z0-9.]/g, '')) || 'BTCUSDT';
    const now = Date.now(), w = N.tradeWindow(data.schedule, data.items, sym, now), loc = lang() === 'ru' ? 'ru-RU' : 'en-GB';
    const when = ms => new Date(ms).toLocaleString(loc, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    let why = '';
    if (w.reason && w.reason.type === 'event') why = (w.reason.phase === 'before' ? l.soon : l.after) + ': ' + esc(l.k[w.reason.ev.kind] || w.reason.ev.kind);
    else if (w.reason && w.reason.type === 'news') why = l.fresh + ': ' + esc(w.reason.item.org) + ' — ' + esc(w.reason.item.title);
    el.dataset.state = w.state;
    el.innerHTML = '<span class="ng-lamp">' + { green: '🟢', yellow: '🟡', red: '🔴' }[w.state] + '</span><div class="ng-body"><b>' + l[w.state] + '</b> <span class="ng-sym">' + esc(N.baseOf(sym)) + '</span>' +
      (w.until ? ' · ' + l.until + ' ' + new Date(w.until).toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' }) : '') +
      (why ? '<br><small>' + why + '</small>' : '') +
      (w.next ? '<br><small>' + l.next + ': <b>' + esc(l.k[w.next.kind] || w.next.kind) + '</b> — ' + when(Date.parse(w.next.at)) + ' · ' + l.in + ' ' + N.countdown(Date.parse(w.next.at) - now, lang()) + '</small>' : '') +
      '</div><a class="ng-link" href="terminal.html#official">' + l.open + '</a>';
  }
  async function load() {
    try { const r = await fetch(N.URL, { cache: 'no-store' }); if (r.ok) { data = await r.json(); render(); } } catch (_) { /* the form works without it */ }
  }
  function start() {
    load();
    setInterval(() => { if (!document.hidden) load(); }, 5 * 60000);
    setInterval(render, 30000);
    const input = document.getElementById('fTicker');
    if (input) input.addEventListener('input', () => { clearTimeout(start.t); start.t = setTimeout(render, 300); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
