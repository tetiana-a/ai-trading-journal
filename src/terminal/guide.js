/**
 * TKGuide — plain-language help for the Pro Terminal.
 * - a short "in plain words" strip above the active analysis tab and the side list (can be hidden, ? brings it back)
 * - every tab button gets a plain-language tooltip
 * - a "How to use" guide (❓ in the toolbar), opened once automatically on the first visit
 * - fresh data: when the window comes back into view, the visible panel reloads whatever is stale
 */
(function (root) {
  'use strict';
  const DOCK = ['forecast', 'official', 'options', 'rates', 'metals', 'stocks', 'autobot', 'tester', 'screener', 'trades', 'alertlog', 'calendar', 'news'];
  const SIDE = ['watchlist', 'alerts', 'dom', 'portfolio'];

  class Guide {
    constructor(app) {
      this.app = app;
      const LS = window.TKStore;
      this.off = LS.get('tkt_hp_off', false);
      this.build();
      const btn = document.getElementById('tkGuide');
      if (btn) btn.addEventListener('click', () => this.open());
      if (!LS.get('tkt_guide_seen', false)) setTimeout(() => { this.open(); LS.set('tkt_guide_seen', true); }, 1800);
      // fresh data after the tab was in the background: panels reload only what is older than their own refresh time
      document.addEventListener('visibilitychange', () => { if (!document.hidden && this.app.panels) this.app.panels.onTab(this.app.ui.side, this.app.ui.dock); });
    }
    t(k) { return this.app.t(k); }
    build() {
      const dockNav = document.querySelector('#tkDock .tk-tabs'), sideTab = document.querySelector('[data-side-tab]');
      if (dockNav && !document.getElementById('tkDockHelp')) {
        const q = document.createElement('button'); q.type = 'button'; q.className = 'tk-hp-q'; q.id = 'tkHpShow'; q.textContent = '?';
        q.addEventListener('click', () => { this.off = !this.off; window.TKStore.set('tkt_hp_off', this.off); this.update(); });
        dockNav.insertBefore(q, document.getElementById('tkDockToggle'));
        const strip = document.createElement('div'); strip.id = 'tkDockHelp'; strip.className = 'tk-hp';
        dockNav.insertAdjacentElement('afterend', strip);
      }
      if (sideTab && !document.getElementById('tkSideHelp')) {
        const strip = document.createElement('div'); strip.id = 'tkSideHelp'; strip.className = 'tk-hp side';
        sideTab.parentNode.insertAdjacentElement('afterend', strip);
      }
    }
    strip(el, key) {
      if (!el) return;
      if (this.off) { el.hidden = true; return; }
      el.hidden = false;
      el.innerHTML = '<span class="ic">💡</span><p>' + this.t(key) + '</p><button type="button" class="x" title="' + window.TKEsc(this.t('hp_hide')) + '">✕</button>';
      el.querySelector('.x').onclick = () => { this.off = true; window.TKStore.set('tkt_hp_off', true); this.update(); this.app.toast(this.t('hp_hidden')); };
    }
    update() {
      const ui = this.app.ui;
      document.querySelectorAll('[data-dock-tab]').forEach(b => { b.title = this.t('hp_tab_' + b.dataset.dockTab); });
      document.querySelectorAll('[data-side-tab]').forEach(b => { b.title = this.t('hp_tab_' + b.dataset.sideTab); });
      const q = document.getElementById('tkHpShow'); if (q) { q.classList.toggle('on', !this.off); q.title = this.t(this.off ? 'hp_show' : 'hp_hide'); }
      if (DOCK.includes(ui.dock)) this.strip(document.getElementById('tkDockHelp'), 'hp_tab_' + ui.dock);
      if (SIDE.includes(ui.side)) this.strip(document.getElementById('tkSideHelp'), 'hp_tab_' + ui.side);
    }
    open() {
      const t = k => this.t(k);
      const sec = (title, body) => '<section><h4>' + title + '</h4>' + body + '</section>';
      const list = keys => '<ul>' + keys.map(k => '<li>' + t(k) + '</li>').join('') + '</ul>';
      const tabs = '<dl class="tk-gd-tabs">' + DOCK.concat(SIDE).map(id => '<dt>' + t('tab_' + id) + '</dt><dd>' + t('hp_tab_' + id) + '</dd>').join('') + '</dl>';
      const words = '<dl class="tk-gd-words">' + ['candle', 'tf', 'support', 'stop', 'risk', 'lev', 'funding', 'oi', 'rsi', 'atr', 'iv', 'yield', 'paper'].map(k => '<dt>' + t('gd_w_' + k) + '</dt><dd>' + t('gd_wd_' + k) + '</dd>').join('') + '</dl>';
      const html = '<div class="tk-guide">' +
        '<p class="lead">' + t('gd_lead') + '</p>' +
        sec('1. ' + t('gd_start'), '<ol>' + [1, 2, 3, 4, 5, 6].map(i => '<li>' + t('gd_step' + i) + '</li>').join('') + '</ol>') +
        sec('2. ' + t('gd_light'), '<p>' + t('gd_light_t') + '</p>') +
        sec('3. ' + t('gd_cmd'), '<p>' + t('gd_cmd_t') + '</p>') +
        sec('4. ' + t('gd_where'), tabs) +
        sec('5. ' + t('gd_fresh'), list(['gd_fresh1', 'gd_fresh2', 'gd_fresh3', 'gd_fresh4'])) +
        sec('6. ' + t('gd_words'), words) +
        sec('7. ' + t('gd_safety'), list(['gd_safe1', 'gd_safe2', 'gd_safe3'])) +
        '</div>';
      this.app.modal('❓ ' + t('gd_title'), html, [[t('gd_ok'), () => true]], 'wide');
    }
  }
  root.TKGuide = Guide;
})(typeof self !== 'undefined' ? self : this);
