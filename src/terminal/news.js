/**
 * TKNews — official news hub of the Pro Terminal.
 *
 * Reads the Supabase function `official-news` (primary sources only: Fed, ECB, BLS, BEA, SEC,
 * CFTC, Binance announcements, Ethereum Foundation, Bitcoin Core) and the official release calendar.
 * Shows what comes out when (in the user's own time zone), a trade-window light for the active symbol
 * (green = normal, yellow = caution, red = do not open new trades) built on the rules professionals use
 * around top-tier releases, and a one-click Claude (Opus) brief for any item.
 * The light is risk management, not a direction call.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TKNews = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const URL = 'https://fzaawuwfpewqfkwmobpj.supabase.co/functions/v1/official-news';
  const MIN = 60000;
  const METAL = /^(XAU|XAG|XPT|XPD|COPPER|PAXG|XAUT)$/;

  /** Minutes around a release: [redFrom, redTo, yellowFrom, yellowTo]; null red = no red zone. */
  const WINDOWS = {
    fomc: [-60, 90, -240, 240], // statement, then the press conference 30 min later often reverses the first move
    cpi: [-30, 30, -120, 120], nfp: [-30, 30, -120, 120], pce: [-30, 30, -120, 120],
    gdp_high: [-30, 30, -120, 120], gdp: [null, null, -15, 45],
    ecb: [null, null, -15, 75], ppi: [null, null, -15, 45], fomc_strategy: [null, null, -15, 45]
  };
  const CHIPS = { cb: ['rates', 'central_bank', 'speech'], infl: ['inflation'], jobs: ['jobs'], growth: ['growth', 'data'], reg: ['regulation'], exch: ['listing', 'delisting'], proto: ['protocol'] };
  const RANK = { green: 0, yellow: 1, red: 2 };

  function baseOf(symbol) {
    return String(symbol || '').toUpperCase().replace(/\.P$/, '').replace(/(USDT|USDC|FDUSD|BUSD|USD|EUR|TRY|BTC)$/, '') || 'BTC';
  }
  /** How an item concerns the symbol: 'token', 'crypto', 'macro' or null. */
  function relevance(item, symbol) {
    const base = baseOf(symbol), metal = METAL.test(base);
    if ((item.assets || []).includes(base)) return 'token';
    if (item.scope === 'macro') return 'macro';
    if (item.scope === 'crypto' && !metal) return 'crypto';
    return null;
  }
  function windowOf(ev) {
    if (ev.kind === 'gdp') return ev.impact === 'high' ? WINDOWS.gdp_high : WINDOWS.gdp;
    return WINDOWS[ev.kind] || [null, null, -15, 45];
  }

  /**
   * Trade-window light for `symbol` at `now`.
   * Scheduled releases set red/yellow zones; a fresh high-impact official item about the symbol
   * (or about crypto regulation for a coin) turns the light yellow for an hour, or red for two hours
   * when it is a listing/delisting of this very token.
   */
  function tradeWindow(schedule, items, symbol, now) {
    let state = 'green', until = null, reason = null;
    const set = (lvl, end, why) => {
      if (RANK[lvl] > RANK[state] || (lvl === state && end > until)) { state = lvl; until = end; reason = why; }
    };
    const base = baseOf(symbol), metal = METAL.test(base);
    for (const ev of schedule || []) {
      if (metal && ev.kind === 'ecb') continue;
      const at = Date.parse(ev.at), w = windowOf(ev), d = (now - at) / MIN;
      if (w[0] != null && d >= w[0] && d <= w[1]) set('red', at + w[1] * MIN, { type: 'event', ev, phase: d < 0 ? 'before' : 'after' });
      else if (d >= w[2] && d <= w[3]) set('yellow', at + w[3] * MIN, { type: 'event', ev, phase: d < 0 ? 'before' : 'after' });
    }
    for (const it of items || []) {
      if (it.impact !== 'high') continue;
      const rel = relevance(it, symbol), age = (now - Date.parse(it.publishedAt)) / MIN;
      if (!rel || age < 0) continue;
      if (rel === 'token' && (it.category === 'listing' || it.category === 'delisting') && age <= 120) set('red', Date.parse(it.publishedAt) + 120 * MIN, { type: 'news', item: it });
      else if (age <= 60 && (rel === 'token' || rel === 'crypto' || it.category === 'rates')) set('yellow', Date.parse(it.publishedAt) + 60 * MIN, { type: 'news', item: it });
    }
    const next = (schedule || []).filter(e => Date.parse(e.at) > now && e.impact === 'high' && !(metal && e.kind === 'ecb'))[0] || null;
    return { state, until, reason, next };
  }

  function countdown(ms, lang) {
    const en = lang === 'en';
    if (!isFinite(ms)) return '—';
    const neg = ms < 0; ms = Math.abs(ms);
    const d = Math.floor(ms / 86400000), h = Math.floor(ms % 86400000 / 3600000), m = Math.floor(ms % 3600000 / MIN);
    const s = d ? d + (en ? 'd ' : ' д ') + h + (en ? 'h' : ' ч') : h ? h + (en ? 'h ' : ' ч ') + m + (en ? 'm' : ' мин') : Math.max(m, 0) + (en ? ' min' : ' мин');
    return neg ? (en ? s + ' ago' : s + ' назад') : s;
  }
  function chipOf(cat) { for (const [k, v] of Object.entries(CHIPS)) if (v.includes(cat)) return k; return 'growth'; }
  function filterItems(items, f, symbol) {
    return (items || []).filter(it => {
      if (f.chip && f.chip !== 'all' && chipOf(it.category) !== f.chip) return false;
      if (f.impact === 'high' && it.impact !== 'high') return false;
      if (f.impact === 'medium' && it.impact === 'low') return false;
      if (f.mine && !relevance(it, symbol)) return false;
      return true;
    });
  }
  /** Calendar rows grouped by local day. */
  function groupByDay(schedule, fromMs, toMs) {
    const out = [];
    for (const e of schedule || []) {
      const t = Date.parse(e.at); if (t < fromMs || t > toMs) continue;
      const d = new Date(t), key = d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
      if (!out.length || out[out.length - 1].key !== key) out.push({ key, day: d, items: [] });
      out[out.length - 1].items.push(e);
    }
    return out;
  }

  /* ================= UI panel ================= */
  class OfficialPanel {
    constructor(panels) {
      this.p = panels; this.app = panels.app;
      this.data = null; this.loadedAt = 0; this.busy = false; this.err = null; this.aiBusy = {};
      const LS = window.TKStore;
      this.f = Object.assign({ chip: 'all', impact: 'medium', mine: false, days: 14 }, LS.get('tkt_off_f', {}));
      this.briefs = LS.get('tkt_off_ai', {});
      this.open = null;
      setTimeout(() => this.load().catch(() => {}), 2500);
      setInterval(() => { if (!document.hidden) this.load().catch(() => {}); }, 5 * MIN);
      setInterval(() => this.tick(), 30000);
      const light = document.getElementById('tkNewsLight');
      if (light) light.addEventListener('click', () => { this.app.ui.dock = 'official'; this.app.ui.dockOpen = true; this.app.applyUi(); if (this.app.isPhone && this.app.isPhone() && this.app.mv !== 'dock') this.app.setMv('dock'); });
    }
    t(k) { return this.app.t(k); }
    get root() { return document.querySelector('[data-dock-panel="official"]'); }
    symbol() { const p = this.app.active; return p && p.ds ? window.TKCore.parseSymbol(p.ds.key).symbol : 'BTCUSDT'; }
    async load(force) {
      if (this.busy) return;
      if (!force && this.data && Date.now() - this.loadedAt < 3 * MIN) { this.draw(); return; }
      this.busy = true; if (this.isVisible()) this.draw(true);
      try {
        const r = await fetch(URL + (force ? '?t=' + Date.now() : ''), { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        this.data = await r.json(); this.loadedAt = Date.now(); this.err = null;
      } catch (e) { this.err = e.message || String(e); }
      finally { this.busy = false; }
      this.draw();
    }
    isVisible() { const r = this.root; return !!(r && !r.hidden && r.offsetParent); }
    win() { return this.data ? tradeWindow(this.data.schedule, this.data.items, this.symbol(), Date.now()) : null; }
    tick() { this.drawLight(); if (this.isVisible() && !this.busy && !(this.root.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName))) this.draw(); }
    fmtTime(ms, withDay) {
      const lang = this.app.lang === 'en' ? 'en-GB' : 'ru-RU';
      return new Date(ms).toLocaleString(lang, withDay ? { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' });
    }
    evName(e) {
      let s = this.t('on_k_' + e.kind);
      if (e.kind === 'gdp' && e.estimate) s += ' · ' + this.t('on_est_' + e.estimate);
      if (e.sep) s += ' · ' + this.t('on_sep');
      return s;
    }
    reasonText(w) {
      if (!w || !w.reason) return this.t('on_green_why');
      const r = w.reason, esc = window.TKEsc;
      if (r.type === 'event') return (r.phase === 'before' ? this.t('on_before') : this.t('on_after')) + ': <b>' + esc(this.evName(r.ev)) + '</b> (' + this.fmtTime(Date.parse(r.ev.at), true) + ')';
      return this.t('on_fresh') + ': <b>' + esc(r.item.org) + '</b> — ' + esc(r.item.title);
    }
    drawLight() {
      const el = document.getElementById('tkNewsLight'); if (!el) return;
      const w = this.win();
      if (!w) { el.textContent = '⚪'; el.title = this.t('on_title'); return; }
      el.textContent = { green: '🟢', yellow: '🟡', red: '🔴' }[w.state];
      el.dataset.state = w.state;
      el.title = this.t('on_state_' + w.state) + ' · ' + this.symbol() + (w.next ? ' · ' + this.t('on_next') + ': ' + this.evName(w.next) + ' ' + countdown(Date.parse(w.next.at) - Date.now(), this.app.lang) : '');
    }
    draw(loading) {
      this.drawLight();
      const host = this.root; if (!host || host.hidden) return;
      const t = k => this.t(k), esc = window.TKEsc, lang = this.app.lang, now = Date.now(), sym = this.symbol(), d = this.data;
      let h = '<div class="tk-on">';
      const okN = d ? d.sources.filter(s => s.ok).length : 0;
      h += '<div class="tk-on-head"><b>🏛 ' + t('on_title') + '</b><button type="button" data-on-refresh>↻ ' + t('fc_refresh') + '</button><span class="muted">' +
        (loading || this.busy ? t('loading') + '…' : d ? t('fc_updated') + ' ' + new Date(this.loadedAt).toLocaleTimeString() : '') + '</span>' +
        (d ? '<span class="tk-on-health" title="' + esc(d.sources.map(s => (s.ok ? '✓ ' : '✗ ') + s.org + ' · ' + s.name + (s.ok ? ' (' + s.count + ')' : ' — ' + s.error)).join('\n')) + '">' + t('on_sources') + ' ' + okN + '/' + d.sources.length + '</span>' : '') + '</div>';
      if (this.err && !d) { host.innerHTML = h + '<p class="tk-hint down">' + t('on_err') + ' (' + esc(this.err) + ')</p></div>'; this.bind(); return; }
      if (!d) { host.innerHTML = h + '<p class="tk-hint">' + t('loading') + '…</p></div>'; this.bind(); return; }
      // trade-window light
      const w = this.win();
      h += '<div class="tk-on-window ' + w.state + '"><div class="tk-on-lamp">' + { green: '🟢', yellow: '🟡', red: '🔴' }[w.state] + '</div><div><b>' + t('on_state_' + w.state) + '</b> <span class="mono">' + esc(sym) + '</span>' +
        (w.until ? ' · ' + t('on_until') + ' ' + this.fmtTime(w.until) + ' (' + countdown(w.until - now, lang) + ')' : '') +
        '<br><small>' + this.reasonText(w) + '</small>' +
        (w.next ? '<br><small>' + t('on_next') + ': <b>' + esc(this.evName(w.next)) + '</b> — ' + this.fmtTime(Date.parse(w.next.at), true) + ' · ' + t('on_in') + ' ' + countdown(Date.parse(w.next.at) - now, lang) + '</small>' : '') +
        '</div></div>';
      h += '<div class="tk-on-grid">';
      // calendar
      const days = groupByDay(d.schedule, now - 12 * 3600000, now + this.f.days * 86400000);
      h += '<section class="tk-on-cal"><h4>📅 ' + t('on_cal') + ' <select data-on-days>' + [7, 14, 30, 90].map(n => '<option value="' + n + '"' + (n === this.f.days ? ' selected' : '') + '>' + n + ' ' + t('on_days') + '</option>').join('') + '</select></h4>';
      h += days.length ? days.map(g => '<div class="tk-on-day"><div class="tk-on-dh">' + g.day.toLocaleDateString(lang === 'en' ? 'en-GB' : 'ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }) + '</div>' +
        g.items.map(e => {
          const at = Date.parse(e.at), past = at < now;
          return '<div class="tk-on-ev ' + e.impact + (past ? ' past' : '') + '" title="' + esc(t('on_why_' + e.kind)) + '"><span class="mono tm">' + this.fmtTime(at) + '</span><i class="dot"></i><span class="nm">' + esc(this.evName(e)) + '</span>' +
            '<span class="cd">' + (past ? t('on_out') + ' ' + countdown(at - now, lang) : countdown(at - now, lang)) + '</span><a href="' + esc(e.source) + '" target="_blank" rel="noopener noreferrer" title="' + t('on_official') + '">↗</a></div>';
        }).join('') + '</div>').join('') : '<p class="tk-hint">' + t('on_cal_empty') + '</p>';
      h += '<p class="tk-hint">' + t('on_cal_note').replace('{d}', esc(d.scheduleCheckedAt || '')) + '</p></section>';
      // feed
      const items = filterItems(d.items, this.f, sym);
      h += '<section class="tk-on-feed"><h4>📰 ' + t('on_feed') + '</h4><div class="tk-on-filters">' +
        ['all', 'cb', 'infl', 'jobs', 'growth', 'reg', 'exch', 'proto'].map(c => '<button type="button" data-on-chip="' + c + '" class="' + (this.f.chip === c ? 'on' : '') + '">' + t('on_c_' + c) + '</button>').join('') +
        '<select data-on-impact><option value="all"' + (this.f.impact === 'all' ? ' selected' : '') + '>' + t('on_imp_all') + '</option><option value="medium"' + (this.f.impact === 'medium' ? ' selected' : '') + '>' + t('on_imp_medium') + '</option><option value="high"' + (this.f.impact === 'high' ? ' selected' : '') + '>' + t('on_imp_high') + '</option></select>' +
        '<label><input type="checkbox" data-on-mine' + (this.f.mine ? ' checked' : '') + '> ' + t('on_mine') + ' ' + esc(baseOf(sym)) + '</label></div>';
      h += items.length ? '<div class="tk-on-list">' + items.slice(0, 80).map(it => {
        const rel = relevance(it, sym), b = this.briefs[it.id], busy = this.aiBusy[it.id];
        return '<article class="tk-on-item ' + it.impact + '"><div class="tk-on-meta"><span class="imp">' + t('on_i_' + it.impact) + '</span><span class="org">' + esc(it.org) + '</span><span class="muted">' + t('on_c_' + chipOf(it.category)) + '</span>' +
          (rel ? '<span class="rel ' + rel + '">' + (rel === 'token' ? t('on_rel_token') + ' ' + esc(baseOf(sym)) : t('on_rel_' + rel)) + '</span>' : '') +
          '<span class="muted" title="' + esc(new Date(it.publishedAt).toLocaleString()) + '">' + countdown(Date.parse(it.publishedAt) - now, lang) + '</span></div>' +
          '<a class="ttl" href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer">' + esc(it.title) + '</a>' +
          (it.summary ? '<p class="sum">' + esc(it.summary.slice(0, 220)) + (it.summary.length > 220 ? '…' : '') + '</p>' : '') +
          '<div class="tk-on-act">' + (it.assets && it.assets.length ? it.assets.map(a => '<span class="as">' + esc(a) + '</span>').join('') : '') +
          '<button type="button" data-on-ai="' + esc(it.id) + '"' + (busy ? ' disabled' : '') + '>🤖 ' + (busy ? t('on_ai_busy') : b ? t('on_ai_again') : t('on_ai')) + '</button></div>' +
          (b ? this.briefHtml(b) : '') + '</article>';
      }).join('') + '</div>' : '<p class="tk-hint">' + t('on_feed_empty') + '</p>';
      h += '</section></div>';
      // rules
      h += '<section class="tk-on-rules"><h4>🎓 ' + t('on_rules') + '</h4><ol>' + [1, 2, 3, 4, 5, 6].map(i => '<li>' + t('on_rule' + i) + '</li>').join('') + '</ol>' +
        '<p class="tk-hint">' + t('on_note') + '</p></section></div>';
      host.innerHTML = h;
      this.bind();
    }
    briefHtml(r) {
      const t = k => this.t(k), esc = window.TKEsc, b = r.brief || {};
      const tw = { wait: 'red', caution: 'yellow', normal: 'green' }[b.trade_window] || 'yellow';
      return '<div class="tk-on-brief"><div class="hd"><b class="' + (b.bias === 'bullish' ? 'up' : b.bias === 'bearish' ? 'down' : '') + '">' + t('on_bias_' + b.bias) + '</b> · ' + t('ai_conf') + ' ' + b.confidence + '%' +
        (b.surprise && b.surprise !== 'n/a' ? ' · ' + t('on_surprise') + ': <b>' + t('on_s_' + b.surprise) + '</b>' : '') +
        ' · <span class="tw ' + tw + '">' + { red: '🔴', yellow: '🟡', green: '🟢' }[tw] + ' ' + t('on_tw_' + b.trade_window) + (b.wait_minutes ? ' ' + b.wait_minutes + ' ' + t('on_min') : '') + '</span></div>' +
        (b.summary && b.summary.length ? '<ul>' + b.summary.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '') +
        (b.for_asset ? '<p><b>' + t('on_for_asset') + ' ' + esc(r.symbol || '') + ':</b> ' + esc(b.for_asset) + '</p>' : '') +
        (b.trade_window_reason ? '<p><b>' + t('on_tw_why') + ':</b> ' + esc(b.trade_window_reason) + '</p>' : '') +
        (b.watch && b.watch.length ? '<p><b>' + t('on_watch') + ':</b> ' + b.watch.map(esc).join(' · ') + '</p>' : '') +
        (r.sources && r.sources.length ? '<p class="src">' + r.sources.slice(0, 4).map(s => '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">' + esc(s.title.slice(0, 60)) + '</a>').join(' · ') + '</p>' : '') +
        '<small>' + esc(r.model || '') + ' · $' + (r.costUsd != null ? r.costUsd : '?') + ' · ' + new Date(r.createdAt).toLocaleString() + ' · ' + t('on_ai_note') + '</small></div>';
    }
    async brief(id) {
      const it = this.data && this.data.items.find(x => x.id === id);
      if (!it || this.aiBusy[id]) return;
      this.aiBusy[id] = true; this.draw();
      try {
        const r = await this.p.aiInvoke({ action: 'news', symbol: this.symbol(), language: this.app.lang, news: it });
        this.briefs[id] = r;
        const keys = Object.keys(this.briefs).sort((a, b) => (this.briefs[b].createdAt || '').localeCompare(this.briefs[a].createdAt || ''));
        keys.slice(30).forEach(k => delete this.briefs[k]);
        window.TKStore.set('tkt_off_ai', this.briefs);
      } catch (e) { this.app.toast ? this.app.toast(e.message, 'err') : alert(e.message); }
      finally { delete this.aiBusy[id]; }
      this.draw();
    }
    save() { window.TKStore.set('tkt_off_f', this.f); this.draw(); }
    bind() {
      const r = this.root; if (!r) return;
      const q = s => r.querySelector(s);
      if (q('[data-on-refresh]')) q('[data-on-refresh]').onclick = () => this.load(true);
      if (q('[data-on-days]')) q('[data-on-days]').onchange = e => { this.f.days = +e.target.value; this.save(); };
      if (q('[data-on-impact]')) q('[data-on-impact]').onchange = e => { this.f.impact = e.target.value; this.save(); };
      if (q('[data-on-mine]')) q('[data-on-mine]').onchange = e => { this.f.mine = e.target.checked; this.save(); };
      r.querySelectorAll('[data-on-chip]').forEach(b => { b.onclick = () => { this.f.chip = b.dataset.onChip; this.save(); }; });
      r.querySelectorAll('[data-on-ai]').forEach(b => { b.onclick = () => this.brief(b.dataset.onAi); });
    }
  }

  return { URL, WINDOWS, CHIPS, baseOf, relevance, tradeWindow, countdown, chipOf, filterItems, groupByDay, OfficialPanel };
});
