/**
 * TKBot — "🤖 Autobot" dock tab: settings, status, positions, history and log of the server demo bot
 * (supabase/functions/autobot, runs every 5 minutes without the browser).
 * Demo only: paper (simulated) or Bybit testnet (fake money). The database refuses any other mode.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TKBot = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const TFS = ['15m', '30m', '1h', '4h', '1d'];
  const QUICK = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XAUUSDT', 'XAGUSDT', 'TSLAUSDT', 'NVDAUSDT', 'SPYUSDT'];
  const DEFAULTS = { enabled: false, mode: 'paper', symbols: ['BTCUSDT', 'ETHUSDT', 'XAUUSDT'], timeframe: '1h', strategy_name: 'ma_cross', strategy_code: '', direction: 'both',
    sl_pct: 1.5, tp_pct: 3, risk_pct: 1, day_loss_pct: 3, max_positions: 3, max_leverage: 3, paper_balance: 10000, news_filter: true };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const num = (v, d) => (Number.isFinite(+v) ? +v : d);

  /** Clean the form values before saving (the database checks the same limits). */
  function sanitize(f) {
    const symbols = Array.from(new Set(String(f.symbols || '').toUpperCase().split(/[\s,;]+/).map(s => s.replace(/\.P$/, '')).filter(Boolean).map(s => (/USDT$/.test(s) ? s : s + 'USDT')).filter(s => /^[A-Z0-9]{2,20}USDT$/.test(s)))).slice(0, 20);
    const clamp = (v, lo, hi, d) => Math.min(hi, Math.max(lo, num(v, d)));
    return {
      enabled: !!f.enabled, mode: ['demo', 'testnet'].includes(f.mode) ? f.mode : 'paper', symbols: symbols.length ? symbols : DEFAULTS.symbols,
      timeframe: TFS.includes(f.timeframe) ? f.timeframe : '1h', strategy_name: String(f.strategy_name || 'custom').slice(0, 60), strategy_code: String(f.strategy_code || ''),
      direction: ['both', 'long', 'short'].includes(f.direction) ? f.direction : 'both',
      sl_pct: clamp(f.sl_pct, 0.1, 20, 1.5), tp_pct: clamp(f.tp_pct, 0, 50, 3), risk_pct: clamp(f.risk_pct, 0.1, 5, 1), day_loss_pct: clamp(f.day_loss_pct, 0.5, 20, 3),
      max_positions: Math.round(clamp(f.max_positions, 1, 20, 3)), max_leverage: clamp(f.max_leverage, 1, 10, 3), paper_balance: clamp(f.paper_balance, 10, 1e9, 10000), news_filter: !!f.news_filter
    };
  }

  /** Stats of closed bot trades. */
  function stats(closed) {
    const pnl = closed.map(p => Number(p.pnl) || 0), wins = pnl.filter(v => v > 0), losses = pnl.filter(v => v < 0);
    const gw = wins.reduce((s, v) => s + v, 0), gl = -losses.reduce((s, v) => s + v, 0);
    return { n: pnl.length, net: gw - gl, winRate: pnl.length ? wins.length / pnl.length * 100 : 0, pf: gl > 0 ? gw / gl : (gw > 0 ? Infinity : 0) };
  }

  class BotPanel {
    constructor(panels) {
      this.p = panels; this.app = panels.app;
      this.cfg = null; this.open = []; this.closed = []; this.events = []; this.err = null; this.busy = false; this.loadedAt = 0; this.signedIn = null;
      setInterval(() => { if (this.isVisible() && !document.hidden && !this.editing()) this.load(true); }, 30000);
    }
    t(k) { return this.app.t(k); }
    get root() { return document.querySelector('[data-dock-panel="autobot"]'); }
    isVisible() { const r = this.root; return !!(r && !r.hidden && r.offsetParent); }
    editing() { const a = document.activeElement; return !!(a && this.root && this.root.contains(a) && /INPUT|SELECT|TEXTAREA/.test(a.tagName)); }
    cloud() { return window.TradingCloud && window.TradingCloud.client ? window.TradingCloud : null; }
    async load(quiet) {
      const c = this.cloud();
      if (!c) { this.signedIn = false; this.draw(); return; }
      try {
        const s = await c.session();
        this.signedIn = !!s; this.uid = s && s.user.id;
        if (!s) { this.draw(); return; }
        const db = c.client;
        const [cfg, pos, ev] = await Promise.all([
          db.from('bot_config').select('*').eq('user_id', this.uid).maybeSingle(),
          db.from('bot_positions').select('*').eq('user_id', this.uid).order('opened_at', { ascending: false }).limit(200),
          db.from('bot_events').select('*').eq('user_id', this.uid).order('at', { ascending: false }).limit(40)
        ]);
        for (const r of [cfg, pos, ev]) if (r.error) throw new Error(r.error.message);
        this.cfg = cfg.data; this.events = ev.data || [];
        const mode = this.cfg ? this.cfg.mode : 'paper';
        this.open = (pos.data || []).filter(p => p.status === 'open' && p.mode === mode);
        this.closed = (pos.data || []).filter(p => p.status === 'closed' && p.mode === mode);
        this.err = null; this.loadedAt = Date.now();
        if (this.open.length) window.TKFeed.startHub('futures');
      } catch (e) { this.err = e.message || String(e); }
      if (!quiet || !this.editing()) this.draw();
    }
    form() {
      const c = Object.assign({}, DEFAULTS, this.cfg || {});
      if (!c.strategy_code) c.strategy_code = (window.TKAnalysis.STRATEGIES[c.strategy_name] || window.TKAnalysis.STRATEGIES.ma_cross).code;
      return c;
    }
    draw() {
      const root = this.root; if (!root) return;
      const t = k => this.t(k);
      if (this.signedIn === false) {
        root.innerHTML = '<div class="tk-bot"><h4>🤖 ' + t('bot_title') + '</h4><p class="tk-hint">' + t('bot_login') + '</p><p><a class="tk-btn" href="index.html#cloud" target="_blank" rel="noopener">' + t('bot_login_btn') + '</a></p>' + this.helpHtml() + '</div>';
        return;
      }
      const c = this.form(), S = window.TKAnalysis.STRATEGIES, st = (this.cfg && this.cfg.state) || {};
      const known = Object.keys(S).includes(c.strategy_name);
      const field = (k, label, attrs) => '<label>' + label + '<input name="' + k + '" value="' + esc(c[k]) + '" ' + (attrs || 'type="number" step="any"') + '></label>';
      const statusCls = !this.cfg ? 'off' : c.enabled ? 'on' : 'off';
      let h = '<div class="tk-bot"><div class="tk-bot-head"><h4>🤖 ' + t('bot_title') + '</h4><span class="tk-bot-badge ' + statusCls + '">' + (c.enabled ? '▶ ' + t('bot_on') : '⏸ ' + t('bot_off')) + ' · ' + ({ testnet: '🧪 Bybit testnet', demo: '🎮 Bybit Demo' }[c.mode] || '📄 Paper') + '</span>' +
        '<button type="button" data-bot-toggle class="' + (c.enabled ? 'danger' : 'primary') + '">' + (c.enabled ? '⛔ ' + t('bot_stop') : '▶ ' + t('bot_start')) + '</button>' +
        '<button type="button" data-bot-run' + (this.busy ? ' disabled' : '') + '>🔄 ' + t('bot_run') + '</button><span class="muted" data-bot-msg>' + (this.err ? '⚠ ' + esc(this.err) : '') + '</span></div>';
      // status line
      const s = stats(this.closed);
      h += '<div class="tk-bot-stats">' +
        this.cell(t('bot_equity'), st.equity != null ? (+st.equity).toFixed(2) + ' USDT' : '—') +
        this.cell(t('bot_today'), st.dayPnl != null ? ((st.dayPnl >= 0 ? '+' : '') + (+st.dayPnl).toFixed(2)) : '—', st.dayPnl >= 0 ? 'up' : 'down') +
        this.cell(t('bot_trades'), String(s.n)) + this.cell(t('bot_winrate'), s.n ? s.winRate.toFixed(0) + '%' : '—') +
        this.cell('Profit factor', s.n ? (Number.isFinite(s.pf) ? s.pf.toFixed(2) : '∞') : '—') +
        this.cell(t('bot_net'), s.n ? (s.net >= 0 ? '+' : '') + s.net.toFixed(2) : '—', s.net >= 0 ? 'up' : 'down') +
        this.cell(t('bot_last'), this.cfg && this.cfg.last_run_at ? new Date(this.cfg.last_run_at).toLocaleTimeString() : t('bot_never')) + '</div>';
      if (this.cfg && this.cfg.last_error) h += '<p class="tk-bot-err">⚠ ' + esc(this.cfg.last_error) + '</p>';
      h += '<div class="tk-bot-cols"><form class="tk-bot-form" data-bot-form>' +
        '<fieldset><legend>' + t('bot_what') + '</legend>' +
        '<div class="tk-seg">' + [['paper', '📄 Paper'], ['demo', '🎮 Bybit Demo'], ['testnet', '🧪 Bybit testnet']].map(([v, l]) => '<label class="' + (c.mode === v ? 'on' : '') + '"><input type="radio" name="mode" value="' + v + '"' + (c.mode === v ? ' checked' : '') + '> ' + l + '</label>').join('') + '</div>' +
        '<p class="tk-hint">' + t('bot_mode_' + c.mode) + '</p>' +
        '<label>' + t('bot_symbols') + '<input name="symbols" value="' + esc((c.symbols || []).join(', ')) + '"></label>' +
        '<div class="tk-bot-quick">' + QUICK.map(q => '<button type="button" data-bot-add="' + q + '">+ ' + q.replace('USDT', '') + '</button>').join('') + '</div>' +
        '<div class="tk-row"><label>' + t('bot_tf') + '<select name="timeframe">' + TFS.map(x => '<option' + (x === c.timeframe ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></label>' +
        '<label>' + t('bot_dir') + '<select name="direction">' + [['both', 'bot_dir_both'], ['long', 'bot_dir_long'], ['short', 'bot_dir_short']].map(([v, l]) => '<option value="' + v + '"' + (v === c.direction ? ' selected' : '') + '>' + t(l) + '</option>').join('') + '</select></label></div>' +
        '<label>' + t('bot_strategy') + '<select name="strategy_name">' + Object.entries(S).map(([k, v]) => '<option value="' + k + '"' + (k === c.strategy_name ? ' selected' : '') + '>' + esc(v.name) + '</option>').join('') + '<option value="tester"' + (c.strategy_name === 'tester' ? ' selected' : '') + '>' + t('bot_from_tester') + '</option><option value="custom"' + (!known && c.strategy_name !== 'tester' ? ' selected' : '') + '>Custom</option></select></label>' +
        '<details><summary>TKScript</summary><textarea name="strategy_code" rows="6" class="mono">' + esc(c.strategy_code) + '</textarea></details></fieldset>' +
        '<fieldset><legend>' + t('bot_risk') + '</legend><div class="tk-row">' + field('sl_pct', 'Stop Loss, %') + field('tp_pct', 'Take Profit, %') + '</div>' +
        '<div class="tk-row">' + field('risk_pct', t('bot_risk_pct')) + field('day_loss_pct', t('bot_day_stop')) + '</div>' +
        '<div class="tk-row">' + field('max_positions', t('bot_max_pos'), 'type="number" min="1" max="20" step="1"') + field('max_leverage', t('bot_max_lev'), 'type="number" min="1" max="10" step="1"') + '</div>' +
        (c.mode === 'paper' ? field('paper_balance', t('bot_balance')) : '') +
        '<label class="tk-chk"><input type="checkbox" name="news_filter"' + (c.news_filter ? ' checked' : '') + '> ' + t('bot_news') + '</label></fieldset>' +
        '<button type="submit" class="primary">💾 ' + t('bot_save') + '</button><p class="tk-hint">' + t('bot_test_hint') + '</p></form>';
      // right column: positions, history, log
      h += '<div class="tk-bot-side"><h5>' + t('bot_open') + ' (' + this.open.length + ')</h5>' + this.openHtml() +
        '<h5>' + t('bot_history') + '</h5>' + this.closedHtml() +
        '<details open><summary>' + t('bot_log') + '</summary><ul class="tk-bot-log">' + (this.events.length ? this.events.map(e => '<li class="' + e.level + '"><time>' + new Date(e.at).toLocaleString() + '</time> ' + esc(e.text).replace(/\n/g, '<br>') + '</li>').join('') : '<li class="muted">' + t('bot_log_empty') + '</li>') + '</ul></details>' +
        this.helpHtml() + '</div></div></div>';
      root.innerHTML = h;
      this.bind();
    }
    cell(l, v, cls) { return '<div><span>' + esc(l) + '</span><b class="' + (cls || '') + '">' + esc(v) + '</b></div>'; }
    openHtml() {
      const t = k => this.t(k), K = window.TKCore, F = window.TKFeed;
      if (!this.open.length) return '<p class="muted">' + t('bot_none_open') + '</p>';
      return '<table class="tk-table"><thead><tr><th></th><th>' + t('entry') + '</th><th>SL / TP</th><th>' + t('pnl') + '</th><th></th></tr></thead><tbody>' + this.open.map(p => {
        const px = F.price(p.symbol + '.P'), u = Number.isFinite(px) ? (p.side === 'long' ? px - p.entry : p.entry - px) * p.qty : NaN;
        return '<tr><td class="' + (p.side === 'long' ? 'up' : 'down') + '"><b>' + (p.side === 'long' ? 'LONG' : 'SHORT') + '</b> ' + esc(p.symbol) + '</td><td class="num">' + K.fmtPrice(+p.entry) + '<br><small>' + new Date(p.opened_at).toLocaleString() + '</small></td><td class="num">' + K.fmtPrice(+p.sl) + '<br>' + (p.tp ? K.fmtPrice(+p.tp) : '—') + '</td><td class="num ' + (u >= 0 ? 'up' : 'down') + '">' + (Number.isFinite(u) ? (u >= 0 ? '+' : '') + u.toFixed(2) : '…') + '</td><td><button type="button" data-bot-close="' + p.id + '">✕ ' + t('bot_close') + '</button></td></tr>';
      }).join('') + '</tbody></table>';
    }
    closedHtml() {
      const t = k => this.t(k), K = window.TKCore;
      if (!this.closed.length) return '<p class="muted">' + t('bot_none_closed') + '</p>';
      return '<table class="tk-table"><tbody>' + this.closed.slice(0, 20).map(p => '<tr><td class="' + (p.side === 'long' ? 'up' : 'down') + '">' + (p.side === 'long' ? 'L' : 'S') + ' ' + esc(p.symbol) + '</td><td class="num">' + K.fmtPrice(+p.entry) + ' → ' + K.fmtPrice(+p.exit) + '</td><td class="num ' + (p.pnl >= 0 ? 'up' : 'down') + '">' + (p.pnl >= 0 ? '+' : '') + (+p.pnl).toFixed(2) + '</td><td class="muted">' + esc(p.reason || '') + '</td></tr>').join('') + '</tbody></table>';
    }
    helpHtml() {
      const t = k => this.t(k);
      return '<details class="tk-bot-help"><summary>📘 ' + t('bot_help') + '</summary><ol>' + [1, 2, 3, 4, 5, 6].map(i => '<li>' + t('bot_h' + i) + '</li>').join('') + '</ol></details>';
    }
    values(form) {
      const fd = new FormData(form), o = {};
      for (const [k, v] of fd.entries()) o[k] = v;
      o.enabled = this.cfg ? this.cfg.enabled : false;
      o.news_filter = !!form.querySelector('[name=news_filter]').checked;
      if (!o.paper_balance) o.paper_balance = this.cfg ? this.cfg.paper_balance : 10000;
      return o;
    }
    bind() {
      const root = this.root, form = root.querySelector('[data-bot-form]'), S = window.TKAnalysis.STRATEGIES;
      const msg = text => { const m = root.querySelector('[data-bot-msg]'); if (m) m.textContent = text; };
      form.querySelector('[name=strategy_name]').onchange = e => {
        const v = e.target.value, code = form.querySelector('[name=strategy_code]');
        if (S[v]) code.value = S[v].code;
        else if (v === 'tester') code.value = (this.p.bt && this.p.bt.code) || code.value;
      };
      form.querySelector('[name=strategy_code]').oninput = () => { form.querySelector('[name=strategy_name]').value = 'custom'; };
      form.onchange = e => { if (e.target.name === 'mode') { const v = this.values(form); this.cfg = Object.assign({}, this.cfg || {}, sanitize(v)); this.draw(); } };
      form.onsubmit = async e => { e.preventDefault(); await this.save(sanitize(this.values(form))); };
      root.onclick = async e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.botAdd) { const inp = form.querySelector('[name=symbols]'); const list = inp.value.split(/[\s,;]+/).filter(Boolean); if (!list.includes(b.dataset.botAdd)) list.push(b.dataset.botAdd); inp.value = list.join(', '); }
        else if (b.hasAttribute('data-bot-toggle')) {
          const v = sanitize(this.values(form)); v.enabled = !(this.cfg && this.cfg.enabled);
          await this.save(v, true);
        } else if (b.hasAttribute('data-bot-run')) { msg('…'); await this.runNow(); }
        else if (b.dataset.botClose) {
          if (!confirm(this.t('bot_close_q'))) return;
          const state = Object.assign({}, (this.cfg && this.cfg.state) || {});
          state.closeReq = Array.from(new Set((state.closeReq || []).concat(b.dataset.botClose)));
          const r = await this.cloud().client.from('bot_config').update({ state }).eq('user_id', this.uid);
          if (r.error) { msg('⚠ ' + r.error.message); return; }
          await this.runNow();
        }
      };
    }
    async save(v, toggled) {
      const c = this.cloud(); if (!c) return;
      try {
        if (!c.client || !this.uid) throw new Error(this.t('bot_login'));
        const vars = window.TKInd.runScript(v.strategy_code, window.TKInd.context([{ time: 0, open: 1, high: 1, low: 1, close: 1, volume: 1 }])).vars;
        if (!vars.long_entry && !vars.short_entry) throw new Error(this.t('bot_need_entry'));
        const row = Object.assign({ user_id: this.uid, updated_at: new Date().toISOString() }, v);
        const r = await c.client.from('bot_config').upsert(row, { onConflict: 'user_id' }).select().single();
        if (r.error) throw new Error(r.error.message);
        this.cfg = r.data;
        this.app.toast(toggled ? (v.enabled ? '▶ ' + this.t('bot_started') : '⛔ ' + this.t('bot_stopped')) : this.t('saved'), 'ok', 5000);
        if (toggled && v.enabled) await this.runNow();
        else await this.load();
      } catch (e) { this.app.toast('⚠ ' + (e.message || e), 'err', 8000); }
    }
    async runNow() {
      const c = this.cloud(); if (!c || this.busy) return;
      this.busy = true;
      try {
        const r = await c.client.functions.invoke('autobot', { body: {} });
        if (r.error) throw new Error(r.error.message);
        const run = r.data && r.data.runs && r.data.runs[0];
        if (run && run.skipped === 'disabled') this.app.toast(this.t('bot_is_off'), '', 5000);
        else if (run) this.app.toast(this.t('bot_ran') + ': +' + (run.opened || 0) + ' / −' + (run.closed || 0) + (run.errors && run.errors.length ? ' · ⚠ ' + run.errors[0] : ''), run.errors && run.errors.length ? 'err' : 'ok', 7000);
      } catch (e) { this.app.toast('⚠ ' + (e.message || e), 'err', 8000); }
      finally { this.busy = false; }
      await this.load();
    }
  }

  return { sanitize, stats, DEFAULTS, BotPanel };
});
