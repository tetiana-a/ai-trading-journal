/**
 * TKCommand — Bloomberg-style command line: "<TICKER> <FUNCTION>" then Enter (the <GO> key).
 * Examples: "BTC OMON", "XAU GC", "ETH N", "ECO", "SOL GP". "/" or Ctrl+K focuses the line.
 * Bloomberg yellow-key words (Curncy, Comdty, Index, Equity) and "<GO>" / "GO" are accepted and ignored.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TKCommand = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  /** code → function id; aliases point to the same id. */
  const FUNCS = [
    { id: 'gp', codes: ['GP', 'G', 'CHART'] },
    { id: 'omon', codes: ['OMON', 'OV', 'OVDV', 'DVOL', 'OPT'] },
    { id: 'gc', codes: ['GC', 'YCRV', 'RATES', 'UST'] },
    { id: 'news', codes: ['N', 'CN', 'TOP', 'NEWS'] },
    { id: 'eco', codes: ['ECO', 'CAL', 'EVTS'] },
    { id: 'fcst', codes: ['FCST', 'ANR', 'AI', 'DES'] },
    { id: 'eqs', codes: ['EQS', 'SCR', 'MOST'] },
    { id: 'metals', codes: ['CMDTY', 'MTL', 'METALS', 'GOLD'] },
    { id: 'stocks', codes: ['STK', 'STOCKS', 'USEQ', 'WEI'] },
    { id: 'autobot', codes: ['BOT', 'AUTO', 'ALGO'] },
    { id: 'bt', codes: ['BT', 'BTST', 'TEST'] },
    { id: 'alrt', codes: ['ALRT', 'ALERT'] },
    { id: 'trade', codes: ['TRADE', 'JRNL', 'TRD'] },
    { id: 'learn', codes: ['LRN', 'EDU', 'BU'] },
    { id: 'help', codes: ['HELP', 'H', '?'] }
  ];
  const CODE = new Map(FUNCS.flatMap(f => f.codes.map(c => [c, f.id])));
  const YELLOW = /^(CURNCY|COMDTY|INDEX|EQUITY|CRYPTO|US|<GO>|GO)$/;
  const ALIAS = { XBT: 'BTC', GOLD: 'XAU', SILVER: 'XAG' };
  const METAL = /^(XAU|XAG|XPT|XPD|COPPER)$/;

  /** A typed ticker → terminal symbol key (BTC → BTCUSDT, XAU → XAUUSDT.P, ETH.P → ETHUSDT.P). */
  function symbolOf(tok) {
    let s = String(tok || '').toUpperCase().replace(/[^A-Z0-9.]/g, '');
    if (!s) return null;
    let perp = /\.P$/.test(s); s = s.replace(/\.P$/, '');
    if (/USD$/.test(s) && !/(USDT|USDC|BUSD|FDUSD)$/.test(s)) s = s.slice(0, -3); // XBTUSD → XBT
    const base0 = s.replace(/(USDT|USDC|FDUSD|BUSD)$/, '');
    const quote = s.slice(base0.length) || 'USDT';
    const base = ALIAS[base0] || base0;
    if (!/^[A-Z0-9]{2,12}$/.test(base)) return null;
    if (METAL.test(base)) perp = true; // Binance metals are perpetual futures
    const st = typeof self !== 'undefined' ? self.TKStocks : null;
    if (st && st.NAMES[base] && quote === 'USDT') perp = true; // US stocks exist only as Binance TradFi perpetuals
    return base + quote + (perp ? '.P' : '');
  }
  /** "BTC OMON" → { symbol, fn, code }; unknown function → { error }. */
  function parse(text) {
    const toks = String(text || '').toUpperCase().split(/\s+/).filter(t => t && !YELLOW.test(t));
    if (!toks.length) return null;
    let fn = null, code = null, symbol = null;
    const last = toks[toks.length - 1];
    if (CODE.has(last) && !(toks.length === 1 && last === 'GOLD')) { fn = CODE.get(last); code = last; toks.pop(); }
    if (toks.length > 1) return { error: 'syntax' };
    if (toks.length === 1) { symbol = symbolOf(toks[0]); if (!symbol) return { error: 'ticker', token: toks[0] }; }
    if (!fn) fn = symbol ? 'gp' : null;
    if (!fn) return { error: 'function', token: last };
    return { symbol, fn, code: code || 'GP' };
  }
  /** Functions whose code starts with the last typed word (for the hint list). */
  function suggest(text) {
    const toks = String(text || '').toUpperCase().trim().split(/\s+/).filter(Boolean);
    const last = toks.length > 1 || (toks.length === 1 && /\s$/.test(text)) ? (/\s$/.test(text) ? '' : toks[toks.length - 1]) : (toks[0] || '');
    return FUNCS.filter(f => !last || f.codes.some(c => c.startsWith(last))).map(f => ({ id: f.id, code: f.codes.find(c => c.startsWith(last)) || f.codes[0] }));
  }

  /* ================= UI ================= */
  class CommandLine {
    constructor(app) {
      this.app = app; this.sel = 0; this.items = [];
      this.input = document.getElementById('tkCmd');
      if (!this.input) return;
      this.input.addEventListener('input', () => this.hint());
      this.input.addEventListener('focus', () => this.hint());
      this.input.addEventListener('blur', () => setTimeout(() => this.close(), 150));
      this.input.addEventListener('keydown', e => this.onKey(e));
      document.addEventListener('keydown', e => {
        const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement && document.activeElement.tagName);
        if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) { e.preventDefault(); e.stopPropagation(); this.input.focus(); this.input.select(); }
      }, true);
    }
    t(k) { return this.app.t(k); }
    box() {
      let b = document.getElementById('tkCmdHint');
      if (!b) { b = document.createElement('div'); b.id = 'tkCmdHint'; b.className = 'tk-cmd-hint'; b.setAttribute('role', 'listbox'); document.body.appendChild(b); }
      return b;
    }
    hint() {
      const b = this.box(), v = this.input.value, esc = window.TKEsc;
      const p = parse(v), toks = v.trim().split(/\s+/).filter(Boolean);
      this.items = suggest(v);
      if (this.sel >= this.items.length) this.sel = 0;
      const sym = p && p.symbol ? p.symbol : toks.length === 1 && !suggest(v).length ? symbolOf(toks[0]) : null;
      let h = '<div class="hd">' + (sym ? '<b class="mono">' + esc(sym) + '</b> · ' : '') + this.t('cmd_hint') + '</div>';
      h += this.items.map((it, i) => '<div class="it' + (i === this.sel ? ' on' : '') + '" data-cmd-i="' + i + '"><b class="mono">' + it.code + '</b><span>' + this.t('cmd_f_' + it.id) + '</span></div>').join('');
      if (p && p.error && !this.items.length) h += '<div class="err">' + this.t('cmd_err_' + p.error).replace('{x}', esc(p.token || '')) + '</div>';
      b.innerHTML = h;
      const r = this.input.getBoundingClientRect();
      b.style.left = Math.max(4, Math.min(r.left, innerWidth - 340)) + 'px'; b.style.top = (r.bottom + 4) + 'px'; b.hidden = false;
      b.querySelectorAll('[data-cmd-i]').forEach(el => { el.onmousedown = e => { e.preventDefault(); this.pick(+el.dataset.cmdI); }; });
    }
    close() { const b = document.getElementById('tkCmdHint'); if (b) b.hidden = true; }
    pick(i) {
      const it = this.items[i]; if (!it) return;
      const toks = this.input.value.trim().split(/\s+/).filter(Boolean);
      if (toks.length && !CODE.has(toks[toks.length - 1].toUpperCase()) && suggest(toks[toks.length - 1]).length && (toks.length > 1 || !symbolOf(toks[0]) || it.code.startsWith(toks[0].toUpperCase()))) toks.pop();
      toks.push(it.code);
      this.input.value = toks.join(' ');
      this.run();
    }
    onKey(e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); this.sel = (this.sel + 1) % Math.max(1, this.items.length); this.hint(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); this.sel = (this.sel - 1 + this.items.length) % Math.max(1, this.items.length); this.hint(); }
      else if (e.key === 'Tab' && this.items.length) { e.preventDefault(); const toks = this.input.value.trim().split(/\s+/).filter(Boolean); if (toks.length > 1 || (toks.length && this.items[this.sel].code.startsWith(toks[0].toUpperCase()))) toks.pop(); toks.push(this.items[this.sel].code); this.input.value = toks.join(' ') + ' '; this.hint(); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        // a half-typed code ("BTC OM") takes the highlighted function, like Bloomberg's autocomplete
        const toks = this.input.value.trim().toUpperCase().split(/\s+/).filter(Boolean), last = toks[toks.length - 1] || '', it = this.items[this.sel];
        if (it && last && !CODE.has(last) && it.code.startsWith(last) && (toks.length > 1 || !parse(last) || parse(last).error)) this.pick(this.sel);
        else this.run();
      }
      else if (e.key === 'Escape') { this.input.blur(); this.close(); }
    }
    dock(id) {
      const app = this.app;
      app.ui.dock = id; app.ui.dockOpen = true; app.applyUi();
      if (app.isPhone && app.isPhone()) app.setMv('dock');
      const el = document.querySelector('[data-dock-panel="' + id + '"]');
      if (el) setTimeout(() => el.scrollIntoView({ block: 'nearest' }), 50);
    }
    run() {
      const p = parse(this.input.value), app = this.app, P = app.panels;
      if (!p) return;
      if (p.error) { app.toast(this.t('cmd_err_' + p.error).replace('{x}', p.token || '')); this.input.select(); return; }
      const cur = () => { const a = app.active; return a && a.ds ? window.TKCore.parseSymbol(a.ds.key).symbol : 'BTCUSDT'; };
      const sym = p.symbol ? p.symbol.replace(/\.P$/, '') : cur();
      const base = sym.replace(/(USDT|USDC|FDUSD|BUSD)$/, '');
      if (p.fn === 'omon' && !/^(BTC|ETH)$/.test(base)) { app.toast(this.t('cmd_omon_only')); this.input.select(); return; }
      if (p.symbol && p.fn !== 'help' && p.fn !== 'learn') app.setSymbol(p.symbol);
      switch (p.fn) {
        case 'gp': if (app.isPhone && app.isPhone()) app.setMv('chart'); break;
        case 'omon':
          if (P.options) { P.options.cur = base; P.options.sel = null; }
          this.dock('options'); break;
        case 'gc':
          if (P.rates) P.rates.focus = /^(XAU|XAG|XPT|XPD|PAXG|XAUT|COPPER)$/.test(base) ? 'gold' : p.symbol ? 'crypto' : null;
          this.dock('rates'); break;
        case 'news': if (P.official) { P.official.f.mine = !!p.symbol; P.official.f.chip = 'all'; } this.dock('official'); break;
        case 'eco': this.dock('official'); setTimeout(() => { const c = document.querySelector('.tk-on-cal'); if (c) c.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, 400); break;
        case 'fcst': this.dock('forecast'); break;
        case 'eqs': this.dock('screener'); break;
        case 'metals': this.dock('metals'); break;
        case 'stocks': this.dock('stocks'); break;
        case 'autobot': this.dock('autobot'); break;
        case 'bt': this.dock('tester'); break;
        case 'alrt': if (P) setTimeout(() => P.alertDialog(), p.symbol ? 300 : 0); break;
        case 'trade': window.open('index.html#add', '_blank', 'noopener'); break;
        case 'learn': window.open(/^(XAU|XAG|XPT|XPD|PAXG|XAUT)$/.test(base) ? 'learning-gold.html' : 'learning.html', '_blank', 'noopener'); break;
        case 'help': this.help(); return;
      }
      this.input.value = ''; this.close(); this.input.blur();
    }
    help() {
      const t = k => this.t(k);
      const rows = FUNCS.map(f => '<tr><td class="mono">' + f.codes.join(' · ') + '</td><td>' + t('cmd_f_' + f.id) + '</td></tr>').join('');
      const html = '<div class="tk-cmd-help"><p>' + t('cmd_help_intro') + '</p><table class="tk-table"><tbody>' + rows + '</tbody></table><p class="tk-hint">' + t('cmd_help_examples') + '</p></div>';
      if (this.app.modal) this.app.modal(t('cmd_help_title'), html); else alert(t('cmd_help_intro'));
      this.input.value = ''; this.close();
    }
  }

  return { FUNCS, symbolOf, parse, suggest, CommandLine };
});
