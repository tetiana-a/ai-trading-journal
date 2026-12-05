/**
 * Telegram trading desk — one private bot for the whole system:
 * market (crypto · metals · US stocks), asset cards checked against the trading rules,
 * autobot control (demo), journal, official news calendar, risk and price alerts.
 * Navigation with inline buttons that edit the same message (no chat spam), plus a bottom keyboard
 * and the "Menu" command list. HTML formatting, monospace tables. Only the allowed chat can use it.
 */

const SITE = 'https://tetiana-a.github.io/ai-trading-journal/';
const SPOT = 'https://api.binance.com';
const FAPI = 'https://fapi.binance.com';
export const GROUPS = {
  c: { title: '🪙 Крипта', market: 'spot', list: [['BTCUSDT', 'Bitcoin'], ['ETHUSDT', 'Ethereum'], ['SOLUSDT', 'Solana'], ['BNBUSDT', 'BNB'], ['XRPUSDT', 'XRP'], ['DOGEUSDT', 'Dogecoin'], ['TONUSDT', 'Toncoin'], ['ADAUSDT', 'Cardano']] },
  m: { title: '🥇 Металлы', market: 'futures', list: [['XAUUSDT', 'Золото'], ['XAGUSDT', 'Серебро'], ['XPTUSDT', 'Платина'], ['XPDUSDT', 'Палладий'], ['COPPERUSDT', 'Медь']] },
  s: { title: '🇺🇸 Акции США', market: 'futures', list: [['TSLAUSDT', 'Tesla'], ['NVDAUSDT', 'NVIDIA'], ['AAPLUSDT', 'Apple'], ['MSFTUSDT', 'Microsoft'], ['AMZNUSDT', 'Amazon'], ['GOOGLUSDT', 'Google'], ['METAUSDT', 'Meta'], ['AMDUSDT', 'AMD'], ['COINUSDT', 'Coinbase'], ['MSTRUSDT', 'Strategy'], ['SPYUSDT', 'S&P 500'], ['QQQUSDT', 'Nasdaq-100']] }
};
const ALL = Object.entries(GROUPS).flatMap(([g, x]) => x.list.map(([s, n]) => ({ s, n, g, market: x.market })));
export const assetOf = sym => ALL.find(a => a.s === sym) || { s: sym, n: sym, g: /^(XAU|XAG|XPT|XPD|COPPER)/.test(sym) ? 'm' : 'c', market: /^(XAU|XAG|XPT|XPD|COPPER)/.test(sym) ? 'futures' : 'spot' };
const base = s => String(s).replace(/USDT$/, '');
const MODE = { paper: '📄 Paper', demo: '🎮 Bybit Demo', testnet: '🧪 Bybit testnet' };

/* ---------------- formatting ---------------- */
export const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export function price(v) {
  if (!Number.isFinite(v)) return '—';
  const d = v >= 1000 ? 2 : v >= 10 ? 3 : v >= 1 ? 4 : 6;
  return v.toLocaleString('en-US', { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d }).replace(/,/g, ' ');
}
export const pct = v => (Number.isFinite(v) ? (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%' : '—');
export const money = v => (Number.isFinite(v) ? (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) : '—');
const dot = v => (v > 0 ? '🟢' : v < 0 ? '🔴' : '⚪');
const pad = (s, n) => { s = String(s); return s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length); };
const lpad = (s, n) => { s = String(s); return s.length >= n ? s : ' '.repeat(n - s.length) + s; };
const compact = v => (!Number.isFinite(v) ? '—' : v >= 1e9 ? (v / 1e9).toFixed(1) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(0) + 'K' : v.toFixed(0));
const pragueTime = ms => new Date(ms).toLocaleString('ru-RU', { timeZone: 'Europe/Prague', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
export const pragueDate = (ms = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
function countdown(ms) {
  const m = Math.round(ms / 60000);
  if (m < 0) return 'идёт';
  if (m < 60) return 'через ' + m + ' мин';
  const h = Math.floor(m / 60);
  return h < 48 ? 'через ' + h + ' ч ' + (m % 60) + ' мин' : 'через ' + Math.round(h / 24) + ' дн';
}
export function usSession(now) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(new Date(now));
  const g = k => (p.find(x => x.type === k) || {}).value, wd = g('weekday'), m = (+g('hour') % 24) * 60 + +g('minute');
  if (wd === 'Sat' || wd === 'Sun') return ['closed', '⚪ Биржа США закрыта (выходные) — контракты торгуются, но на открытии возможен гэп'];
  if (m >= 570 && m < 960) return ['open', '🟢 Биржа США открыта (15:30–22:00 по Праге) — лучшее время для акций'];
  if (m >= 240 && m < 570) return ['pre', '🟡 Премаркет США — объёмы маленькие, цены прыгают'];
  if (m >= 960 && m < 1200) return ['post', '🟡 После закрытия США — часто выходят отчёты компаний'];
  return ['closed', '⚪ Биржа США закрыта — на открытии возможен гэп'];
}

/* ---------------- indicators (small, for asset cards) ---------------- */
export function ema(v, n) { const k = 2 / (n + 1), out = []; let e = v[0]; for (let i = 0; i < v.length; i++) { e = i ? v[i] * k + e * (1 - k) : v[0]; out.push(e); } return out; }
export function rsi(v, n = 14) {
  if (v.length <= n) return NaN;
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) { const d = v[i] - v[i - 1]; if (d > 0) g += d; else l -= d; }
  g /= n; l /= n;
  for (let i = n + 1; i < v.length; i++) { const d = v[i] - v[i - 1]; g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n; }
  return l === 0 ? 100 : 100 - 100 / (1 + g / l);
}
export function atrPct(b, n = 14) {
  if (b.length <= n) return NaN;
  let s = 0;
  for (let i = b.length - n; i < b.length; i++) s += Math.max(b[i].h - b[i].l, Math.abs(b[i].h - b[i - 1].c), Math.abs(b[i].l - b[i - 1].c));
  return s / n / b[b.length - 1].c * 100;
}
/** Plain-language read of trend, momentum and the system checks. */
export function analyse(h1, h4, light, session) {
  const c1 = h1.map(b => b.c), c4 = h4.map(b => b.c);
  const t1 = ema(c1, 20).at(-1) > ema(c1, 50).at(-1) ? 1 : -1, t4 = ema(c4, 20).at(-1) > ema(c4, 50).at(-1) ? 1 : -1;
  const r = rsi(c1), atr = atrPct(h1);
  const trend = t1 === t4 ? (t1 > 0 ? 'up' : 'down') : 'mixed';
  const checks = [
    [trend !== 'mixed', trend === 'up' ? 'Тренд вверх на 1ч и 4ч — ищем только Long' : trend === 'down' ? 'Тренд вниз на 1ч и 4ч — ищем только Short' : 'Тренды 1ч и 4ч спорят — лучше подождать'],
    [r > 30 && r < 70, r >= 70 ? 'RSI ' + r.toFixed(0) + ' — перекуплен, вход в Long поздний' : r <= 30 ? 'RSI ' + r.toFixed(0) + ' — перепродан, Short поздний' : 'RSI ' + r.toFixed(0) + ' — нейтрально'],
    [light !== 'red', light === 'red' ? 'Красный свет новостей — не входить' : light === 'yellow' ? 'Жёлтый свет новостей — объём поменьше' : 'Новости спокойны'],
    [session !== 'closed', session === 'closed' ? 'Биржа США закрыта — для акции подожди открытия' : session === 'na' ? 'Рынок 24/7' : 'Биржа США работает']
  ];
  const ok = checks.filter(c => c[0]).length;
  return { trend, rsi: r, atr, checks, ok, verdict: ok === 4 ? 'go' : ok >= 3 ? 'wait' : 'no' };
}

/* ---------------- keyboards ---------------- */
const btn = (text, data) => ({ text, callback_data: data });
const url = (text, u) => ({ text, url: u });
export const MAIN_KB = { inline_keyboard: [
  [btn('📊 Рынок', 'mk'), btn('🤖 Автобот', 'b')],
  [btn('📒 Журнал', 'j'), btn('📅 Новости', 'n')],
  [btn('🛡 Риск', 'r'), btn('🔔 Алерты', 'al')],
  [url('🖥 Терминал', SITE + 'terminal.html'), url('📓 Журнал (сайт)', SITE + 'index.html')]
] };
export const REPLY_KB = { keyboard: [[{ text: '📊 Рынок' }, { text: '🤖 Автобот' }], [{ text: '📒 Журнал' }, { text: '📅 Новости' }], [{ text: '🛡 Риск' }, { text: '🏠 Меню' }]], resize_keyboard: true, is_persistent: true };
const home = [btn('🏠 Меню', 'm')];
export const COMMANDS = [
  ['menu', '🏠 Главное меню'], ['market', '📊 Рынок: крипта, металлы, акции'], ['crypto', '🪙 Крипта'], ['metals', '🥇 Металлы'], ['stocks', '🇺🇸 Акции США'],
  ['bot', '🤖 Автобот: статус и управление'], ['botoff', '⛔ Стоп-кран автобота'], ['journal', '📒 Журнал: сегодня и открытые'], ['open', '📂 Открытые сделки'],
  ['weekly', '📈 Отчёт за 7 дней'], ['news', '📅 Новости и календарь'], ['risk', '🛡 Риск'], ['alerts', '🔔 Ценовые алерты'], ['help', 'ℹ️ Как пользоваться']
].map(([command, description]) => ({ command, description }));
const TEXT_ROUTES = { '📊 Рынок': 'mk', '🤖 Автобот': 'b', '📒 Журнал': 'j', '📅 Новости': 'n', '🛡 Риск': 'r', '🏠 Меню': 'm' };
const CMD_ROUTES = { '/start': 'm', '/menu': 'm', '/help': 'h', '/market': 'mk', '/crypto': 'mk:c', '/metals': 'mk:m', '/stocks': 'mk:s', '/bot': 'b', '/botoff': 'b:off', '/stop': 'b:off', '/boton': 'b:on',
  '/journal': 'j', '/today': 'j', '/open': 'j:o', '/weekly': 'j:w', '/review': 'j:r', '/news': 'n', '/risk': 'r', '/status': 'r', '/alerts': 'al' };
export const routeOf = text => {
  const t = String(text || '').trim();
  if (TEXT_ROUTES[t]) return TEXT_ROUTES[t];
  const cmd = t.split(/\s+/)[0].toLowerCase().replace(/@\w+$/, '');
  if (CMD_ROUTES[cmd]) return CMD_ROUTES[cmd];
  const sym = t.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const hit = ALL.find(a => a.s === sym || base(a.s) === sym || a.n.toUpperCase() === t.toUpperCase());
  return hit ? 'a:' + hit.s : null;
};

/* ---------------- the desk ---------------- */
export function createDesk(deps) {
  const { db, fetchJson, now = Date.now } = deps;
  const tickerCache = {};

  async function tickers(market) {
    const c = tickerCache[market];
    if (c && now() - c.at < 20000) return c.map;
    const rows = await fetchJson(market === 'spot' ? SPOT + '/api/v3/ticker/24hr?symbols=' + encodeURIComponent(JSON.stringify(GROUPS.c.list.map(x => x[0]))) : FAPI + '/fapi/v1/ticker/24hr');
    const map = new Map((rows || []).map(r => [r.symbol, { last: +r.lastPrice, chg: +r.priceChangePercent, hi: +r.highPrice, lo: +r.lowPrice, vol: +r.quoteVolume }]));
    tickerCache[market] = { at: now(), map };
    return map;
  }
  async function quote(sym) {
    const a = assetOf(sym);
    if (a.market === 'spot' && !GROUPS.c.list.some(x => x[0] === sym)) {
      const r = await fetchJson(SPOT + '/api/v3/ticker/24hr?symbol=' + sym);
      return { last: +r.lastPrice, chg: +r.priceChangePercent, hi: +r.highPrice, lo: +r.lowPrice, vol: +r.quoteVolume };
    }
    return (await tickers(a.market)).get(sym) || null;
  }
  async function bars(sym, iv, limit) {
    const a = assetOf(sym);
    const rows = await fetchJson((a.market === 'spot' ? SPOT + '/api/v3/klines' : FAPI + '/fapi/v1/klines') + '?symbol=' + sym + '&interval=' + iv + '&limit=' + limit);
    return rows.map(r => ({ t: r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4] }));
  }
  async function news() { try { return await fetchJson(deps.env('NEWS_URL') || 'https://fzaawuwfpewqfkwmobpj.supabase.co/functions/v1/official-news'); } catch (_) { return null; } }
  async function light(sym, nw) {
    try { const N = deps.libs ? (await deps.libs()).N : null; return N && nw ? N.tradeWindow(nw.schedule, nw.items, sym, now()).state : 'green'; } catch (_) { return 'green'; }
  }
  const LIGHT = { green: '🟢 спокойно', yellow: '🟡 осторожно', red: '🔴 не входить' };

  /* ---- screens: each returns { text, kb } ---- */
  async function menu(owner) {
    const [cfg, today] = await Promise.all([
      owner ? db.from('bot_config').select('enabled,mode,state').eq('user_id', owner).maybeSingle() : { data: null },
      owner ? db.from('trades').select('status,realized_pnl,entry,exit,volume,side').eq('user_id', owner).eq('trade_date', pragueDate(now())) : { data: [] }
    ]);
    const c = cfg.data, rows = today.data || [];
    const pnl = rows.filter(t => t.status !== 'open').reduce((s, t) => s + tradePnl(t), 0);
    const nw = await news(), next = nw && (nw.schedule || []).filter(e => Date.parse(e.at) > now() && e.impact === 'high')[0];
    const lines = ['<b>🏦 Trading Desk</b>  <i>' + esc(pragueTime(now())) + '</i>', '',
      '📒 Сегодня: <b>' + money(pnl) + ' USDT</b> · сделок ' + rows.length + ' · открыто ' + rows.filter(t => t.status === 'open').length,
      '🤖 Автобот: ' + (c ? (c.enabled ? '▶️ работает' : '⏸ выключен') + ' · ' + (MODE[c.mode] || c.mode) + (c.state && c.state.equity != null ? ' · баланс ' + (+c.state.equity).toFixed(2) : '') : 'не настроен'),
      '📅 Следующее важное: ' + (next ? '<b>' + esc(next.title) + '</b> · ' + esc(pragueTime(Date.parse(next.at))) + ' (' + countdown(Date.parse(next.at) - now()) + ')' : '—'),
      usSession(now())[1], '', 'Выбери раздел 👇'];
    return { text: lines.join('\n'), kb: MAIN_KB };
  }

  async function market() {
    const [sp, fu] = await Promise.all([tickers('spot').catch(() => new Map()), tickers('futures').catch(() => new Map())]);
    const row = a => { const q = (a.market === 'spot' ? sp : fu).get(a.s); return q ? dot(q.chg) + ' ' + pad(base(a.s), 6) + lpad(price(q.last), 12) + lpad(pct(q.chg), 9) : null; };
    const pick = g => GROUPS[g].list.slice(0, 4).map(([s]) => row(assetOf(s))).filter(Boolean).join('\n');
    const text = ['<b>📊 Рынок</b>  <i>' + esc(pragueTime(now())) + '</i>', '', '<b>🪙 Крипта</b>', '<pre>' + pick('c') + '</pre>', '<b>🥇 Металлы</b>', '<pre>' + pick('m') + '</pre>', '<b>🇺🇸 Акции</b>', '<pre>' + pick('s') + '</pre>', usSession(now())[1]].join('\n');
    return { text, kb: { inline_keyboard: [[btn('🪙 Крипта', 'mk:c'), btn('🥇 Металлы', 'mk:m'), btn('🇺🇸 Акции', 'mk:s')], [btn('🔥 Лидеры дня', 'mk:top'), btn('🔄 Обновить', 'mk')], home] } };
  }

  async function group(g) {
    const G = GROUPS[g], map = await tickers(G.market);
    const lines = G.list.map(([s]) => { const q = map.get(s); return q ? dot(q.chg) + ' ' + pad(base(s), 6) + lpad(price(q.last), 12) + lpad(pct(q.chg), 9) : '⚪ ' + pad(base(s), 6) + lpad('—', 12); });
    const kb = [];
    for (let i = 0; i < G.list.length; i += 4) kb.push(G.list.slice(i, i + 4).map(([s]) => btn(base(s), 'a:' + s)));
    kb.push([btn('⬅️ Рынок', 'mk'), btn('🔄', 'mk:' + g), ...home]);
    return { text: ['<b>' + G.title + '</b>  <i>24ч · ' + esc(pragueTime(now())) + '</i>', '<pre>' + pad('Актив', 8) + lpad('Цена', 12) + lpad('24ч', 9) + '\n' + lines.join('\n') + '</pre>', g === 's' ? usSession(now())[1] : '', 'Нажми на актив — карточка с анализом по системе 👇'].filter(Boolean).join('\n'), kb: { inline_keyboard: kb } };
  }

  async function leaders() {
    const [sp, fu] = await Promise.all([tickers('spot'), tickers('futures')]);
    const rows = ALL.map(a => Object.assign({}, a, (a.market === 'spot' ? sp : fu).get(a.s) || {})).filter(r => Number.isFinite(r.chg)).sort((x, y) => y.chg - x.chg);
    const fmt = r => dot(r.chg) + ' ' + pad(base(r.s), 6) + lpad(pct(r.chg), 9) + '  ' + GROUPS[r.g].title.split(' ')[0];
    return { text: ['<b>🔥 Лидеры дня</b>  <i>все активы системы</i>', '', '<b>Растут</b>', '<pre>' + rows.slice(0, 5).map(fmt).join('\n') + '</pre>', '<b>Падают</b>', '<pre>' + rows.slice(-5).reverse().map(fmt).join('\n') + '</pre>'].join('\n'),
      kb: { inline_keyboard: [rows.slice(0, 3).map(r => btn('📈 ' + base(r.s), 'a:' + r.s)), rows.slice(-3).reverse().map(r => btn('📉 ' + base(r.s), 'a:' + r.s)), [btn('⬅️ Рынок', 'mk'), ...home]] } };
  }

  async function asset(sym) {
    const a = assetOf(sym);
    const [q, h1, h4, nw] = await Promise.all([quote(sym), bars(sym, '1h', 120), bars(sym, '4h', 120), news()]);
    if (!q) return { text: '⚠️ Нет данных по ' + esc(sym), kb: { inline_keyboard: [[btn('⬅️ Рынок', 'mk'), ...home]] } };
    let funding = null;
    if (a.market === 'futures') { try { funding = +(await fetchJson(FAPI + '/fapi/v1/premiumIndex?symbol=' + sym)).lastFundingRate * 100; } catch (_) { /* optional */ } }
    const lt = await light(sym, nw), sess = a.g === 's' ? usSession(now())[0] : 'na';
    const an = analyse(h1, h4, lt, sess);
    const pos = (q.last - q.lo) / ((q.hi - q.lo) || 1);
    const bar = '▁▂▃▄▅▆▇█'[Math.min(7, Math.max(0, Math.floor(pos * 8)))];
    const v = { go: '✅ Все условия системы выполнены — можно искать вход по своему сетапу', wait: '⚠️ Почти: одно условие не выполнено — лучше подождать', no: '⛔ По системе сейчас не входим' }[an.verdict];
    const text = [
      '<b>' + GROUPS[a.g].title.split(' ')[0] + ' ' + esc(base(sym)) + ' · ' + esc(a.n) + '</b>' + (a.market === 'futures' ? '  <i>' + esc(sym) + '.P</i>' : ''),
      '',
      '💵 Цена: <b>' + price(q.last) + '</b>   ' + dot(q.chg) + ' ' + pct(q.chg) + ' за 24ч',
      '📏 Диапазон 24ч: ' + price(q.lo) + ' — ' + price(q.hi) + '  ' + bar,
      '📦 Объём 24ч: ' + compact(q.vol) + ' USDT' + (Number.isFinite(funding) ? '   💸 Funding: ' + (funding >= 0 ? '+' : '') + funding.toFixed(4) + '%' : ''),
      '🌊 Обычный ход за час: ±' + (Number.isFinite(an.atr) ? an.atr.toFixed(2) : '—') + '%',
      '🚦 Новости: ' + LIGHT[lt],
      '',
      '<b>🧭 Проверка по системе (' + an.ok + '/4)</b>',
      ...an.checks.map(([ok, t]) => (ok ? '✅ ' : '❌ ') + esc(t)),
      '',
      '<b>' + v + '</b>',
      '<i>Это проверка правил, а не совет. Стоп и риск ≤1% — всегда.</i>'
    ].join('\n');
    return { text, kb: { inline_keyboard: [
      [btn('🔔 Выше +1%', 'aa:' + sym + ':u1'), btn('🔔 Ниже −1%', 'aa:' + sym + ':d1'), btn('🔔 ±3%', 'aa:' + sym + ':b3')],
      [url('📈 График', SITE + 'terminal.html?symbol=' + sym + (a.market === 'futures' ? '.P' : '')), btn('🔄 Обновить', 'a:' + sym)],
      [btn('⬅️ ' + GROUPS[a.g].title, 'mk:' + a.g), ...home]
    ] } };
  }

  async function addAlert(owner, sym, kind) {
    if (!owner) return { text: '⚠️ Сначала войди в журнал на сайте.', kb: { inline_keyboard: [home] } };
    const q = await quote(sym);
    if (!q) return { text: '⚠️ Нет цены по ' + esc(sym), kb: { inline_keyboard: [home] } };
    const mk = (dir, p) => ({ user_id: owner, symbol: sym, rule_type: 'price', enabled: true, rule: { price: +p.toPrecision(8), direction: dir, market: assetOf(sym).market } });
    const rows = kind === 'u1' ? [mk('above', q.last * 1.01)] : kind === 'd1' ? [mk('below', q.last * 0.99)] : [mk('above', q.last * 1.03), mk('below', q.last * 0.97)];
    const r = await db.from('alerts').insert(rows);
    if (r.error) return { text: '⚠️ ' + esc(r.error.message), kb: { inline_keyboard: [home] } };
    return { text: '🔔 <b>Алерт создан</b>\n' + rows.map(x => esc(base(sym)) + ' ' + (x.rule.direction === 'above' ? '≥ ' : '≤ ') + price(x.rule.price)).join('\n') + '\n\nСервер проверяет цены каждые 5 минут и пришлёт сообщение сюда.', kb: { inline_keyboard: [[btn('🔔 Мои алерты', 'al'), btn('⬅️ ' + base(sym), 'a:' + sym), ...home]] } };
  }

  async function alerts(owner) {
    const { data } = owner ? await db.from('alerts').select('*').eq('user_id', owner).eq('enabled', true).order('created_at', { ascending: false }).limit(20) : { data: [] };
    const rows = data || [];
    return { text: '<b>🔔 Активные алерты</b> (' + rows.length + ')\n\n' + (rows.length ? rows.map(a => '• <b>' + esc(base(a.symbol || '')) + '</b> ' + (a.rule && a.rule.direction === 'below' ? '≤ ' : '≥ ') + price(+(a.rule && a.rule.price))).join('\n') : 'Алертов нет. Создать: 📊 Рынок → актив → 🔔.'),
      kb: { inline_keyboard: [...rows.slice(0, 8).map(a => [btn('🗑 ' + base(a.symbol || '') + ' ' + (a.rule && a.rule.direction === 'below' ? '≤' : '≥') + price(+(a.rule && a.rule.price)), 'ad:' + a.id)]), [btn('📊 Рынок', 'mk'), ...home]] } };
  }

  async function bot(owner) {
    if (!owner) return { text: '⚠️ Войди в журнал на сайте.', kb: { inline_keyboard: [home] } };
    const { data: c } = await db.from('bot_config').select('*').eq('user_id', owner).maybeSingle();
    if (!c) return { text: '<b>🤖 Автобот</b>\n\nЕщё не настроен. Открой терминал → вкладка «🤖 Автобот», выбери активы и стратегию, нажми «Сохранить».', kb: { inline_keyboard: [[url('⚙️ Настроить', SITE + 'terminal.html#autobot')], home] } };
    const { data: open } = await db.from('bot_positions').select('*').eq('user_id', owner).eq('mode', c.mode).eq('status', 'open');
    const st = c.state || {};
    const text = ['<b>🤖 Автобот</b> · ' + (MODE[c.mode] || c.mode), '',
      'Статус: ' + (c.enabled ? '<b>▶️ работает</b> — проверка каждые 5 минут' : '<b>⏸ выключен</b>'),
      '💼 Баланс: <b>' + (st.equity != null ? (+st.equity).toFixed(2) : (+c.paper_balance).toFixed(2)) + ' USDT</b> · сегодня ' + money(+st.dayPnl || 0),
      '🧠 Стратегия: ' + esc(c.strategy_name) + ' · ' + esc(c.timeframe) + ' · ' + esc(c.direction === 'both' ? 'Long+Short' : c.direction),
      '🎯 Активы: ' + esc((c.symbols || []).map(base).join(', ')),
      '🛡 Риск ' + c.risk_pct + '% · SL ' + c.sl_pct + '% · TP ' + c.tp_pct + '% · дневной стоп ' + c.day_loss_pct + '% · макс. ' + c.max_positions + ' поз.',
      '📂 Открыто позиций: <b>' + (open || []).length + '</b>',
      c.last_run_at ? '🕒 Последняя проверка: ' + esc(pragueTime(Date.parse(c.last_run_at))) : '',
      c.last_error ? '⚠️ ' + esc(c.last_error) : ''].filter(Boolean).join('\n');
    return { text, kb: { inline_keyboard: [
      [c.enabled ? btn('⛔ Остановить', 'b:off') : btn('▶️ Запустить', 'b:on'), btn('🔄 Проверить сейчас', 'b:run')],
      [btn('📂 Позиции', 'b:pos'), btn('📜 История', 'b:hist')],
      [url('⚙️ Настройки', SITE + 'terminal.html#autobot'), ...home]
    ] } };
  }

  async function botPositions(owner) {
    const { data: c } = await db.from('bot_config').select('mode').eq('user_id', owner).maybeSingle();
    const { data } = await db.from('bot_positions').select('*').eq('user_id', owner).eq('mode', (c && c.mode) || 'paper').eq('status', 'open');
    const rows = data || [];
    const lines = [];
    for (const p of rows) {
      const q = await quote(p.symbol).catch(() => null), u = q ? (p.side === 'long' ? q.last - p.entry : p.entry - q.last) * p.qty : NaN;
      lines.push((p.side === 'long' ? '🟢 LONG ' : '🔴 SHORT ') + '<b>' + esc(base(p.symbol)) + '</b> @ ' + price(+p.entry) + '\n   SL ' + price(+p.sl) + (p.tp ? ' · TP ' + price(+p.tp) : '') + ' · сейчас ' + (q ? price(q.last) : '—') + ' · <b>' + money(u) + '</b>');
    }
    return { text: '<b>📂 Позиции автобота</b>\n\n' + (lines.length ? lines.join('\n\n') : 'Открытых позиций нет.'), kb: { inline_keyboard: [...rows.map(p => [btn('✕ Закрыть ' + base(p.symbol), 'bc:' + p.id)]), [btn('⬅️ Автобот', 'b'), btn('🔄', 'b:pos'), ...home]] } };
  }

  async function botHistory(owner) {
    const { data } = await db.from('bot_positions').select('*').eq('user_id', owner).eq('status', 'closed').order('closed_at', { ascending: false }).limit(50);
    const rows = data || [], pnl = rows.map(p => +p.pnl || 0), wins = pnl.filter(v => v > 0), loss = pnl.filter(v => v < 0);
    const gw = wins.reduce((s, v) => s + v, 0), gl = -loss.reduce((s, v) => s + v, 0);
    const text = ['<b>📜 История автобота</b> (последние ' + rows.length + ')', '',
      'Итог: <b>' + money(gw - gl) + ' USDT</b> · прибыльных ' + (rows.length ? Math.round(wins.length / rows.length * 100) : 0) + '% · Profit factor ' + (gl > 0 ? (gw / gl).toFixed(2) : gw > 0 ? '∞' : '—'),
      '', rows.length ? '<pre>' + rows.slice(0, 12).map(p => (p.pnl >= 0 ? '✅' : '❌') + ' ' + pad((p.side === 'long' ? 'L ' : 'S ') + base(p.symbol), 9) + lpad(money(+p.pnl), 10) + ' ' + pad(p.reason || '', 6)).join('\n') + '</pre>' : 'Пока нет закрытых сделок.'].join('\n');
    return { text, kb: { inline_keyboard: [[btn('⬅️ Автобот', 'b'), ...home]] } };
  }

  async function journal(owner, view) {
    if (!owner) return { text: '⚠️ Войди в журнал на сайте.', kb: { inline_keyboard: [home] } };
    if (view === 'w') {
      const from = new Date(now() - 6 * 86400000);
      const { data } = await db.from('trades').select('*').eq('user_id', owner).gte('trade_date', pragueDate(+from));
      const rows = (data || []).filter(t => t.status !== 'open'), p = rows.map(tradePnl), total = p.reduce((s, v) => s + v, 0), wins = p.filter(v => v > 0).length;
      const byDay = {};
      rows.forEach(t => { byDay[t.trade_date] = (byDay[t.trade_date] || 0) + tradePnl(t); });
      return { text: ['<b>📈 Отчёт за 7 дней</b>', '', 'Закрыто сделок: ' + rows.length + ' · прибыльных ' + (rows.length ? Math.round(wins / rows.length * 100) : 0) + '%', 'Итог: <b>' + money(total) + ' USD</b>', '',
        Object.keys(byDay).length ? '<pre>' + Object.keys(byDay).sort().map(d => d.slice(5) + '  ' + dot(byDay[d]) + lpad(money(byDay[d]), 10)).join('\n') + '</pre>' : ''].join('\n'), kb: { inline_keyboard: [[btn('⬅️ Журнал', 'j'), ...home]] } };
    }
    if (view === 'r') {
      const { data: t } = await db.from('trades').select('*').eq('user_id', owner).neq('status', 'open').order('closed_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
      if (!t) return { text: 'Нет закрытых сделок для разбора.', kb: { inline_keyboard: [[btn('⬅️ Журнал', 'j'), ...home]] } };
      const w = [];
      if (!t.stop_loss) w.push('❌ Не было стоп-лосса');
      if (!t.entry_reason) w.push('❌ Нет причины входа');
      if (!t.exit_reason) w.push('❌ Нет причины выхода');
      if (/fomo|greed|fear|жад|страх|азарт|нетерп/i.test(t.emotion || '')) w.push('⚠️ Эмоция могла повлиять: ' + esc(t.emotion));
      if (!w.length) w.push('✅ Процесс соблюдён: стоп, причины входа и выхода записаны');
      return { text: ['<b>🧐 Разбор последней сделки</b>', '', sourceBadge(t) + ' <b>' + esc(t.ticker) + '</b> ' + esc(t.side) + ' · ' + price(+t.entry) + ' → ' + price(+t.exit), 'Результат: <b>' + money(tradePnl(t)) + '</b>', '', ...w, '', '<i>Оценивай сетап по выборке 20–30 сделок, а не по одной.</i>'].join('\n'), kb: { inline_keyboard: [[btn('⬅️ Журнал', 'j'), ...home]] } };
    }
    const [{ data: open }, { data: today }] = await Promise.all([
      db.from('trades').select('*').eq('user_id', owner).eq('status', 'open').order('trade_date', { ascending: false }).limit(15),
      db.from('trades').select('*').eq('user_id', owner).eq('trade_date', pragueDate(now()))
    ]);
    const closed = (today || []).filter(t => t.status !== 'open'), total = closed.reduce((s, t) => s + tradePnl(t), 0), wins = closed.filter(t => tradePnl(t) > 0).length;
    const lines = [];
    for (const t of open || []) {
      const sym = String(t.ticker || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/USD$/, 'USDT').replace(/P$/, '');
      const q = await quote(sym).catch(() => null), up = q ? (t.side === 'Short' ? +t.entry - q.last : q.last - +t.entry) * +t.volume : NaN;
      lines.push(sourceBadge(t) + ' ' + (t.side === 'Short' ? '🔴 S ' : '🟢 L ') + '<b>' + esc(t.ticker) + '</b> @ ' + price(+t.entry) + ' · ' + esc(t.volume) + (Number.isFinite(up) ? ' · <b>' + money(up) + '</b>' : ''));
    }
    const text = ['<b>📒 Журнал</b> · сегодня ' + esc(pragueDate(now())), '',
      'Закрыто: ' + closed.length + ' · прибыльных ' + wins + '/' + closed.length + ' · итог <b>' + money(total) + ' USD</b>', '',
      '<b>📂 Открытые сделки (' + (open || []).length + ')</b>', lines.length ? lines.join('\n') : 'Нет открытых сделок.', '',
      '<i>🤖 автобот · 🔗 терминал · ✍️ вручную</i>'].join('\n');
    return { text, kb: { inline_keyboard: [[btn('📈 Неделя', 'j:w'), btn('🧐 Разбор последней', 'j:r')], [url('📓 Открыть журнал', SITE + 'index.html'), btn('🔄', 'j'), ...home]] } };
  }

  async function newsScreen() {
    const nw = await news();
    if (!nw) return { text: '⚠️ Новости сейчас недоступны.', kb: { inline_keyboard: [home] } };
    const events = (nw.schedule || []).filter(e => Date.parse(e.at) > now() - 3600e3 && e.impact === 'high').slice(0, 6);
    const items = (nw.items || []).filter(i => i.impact === 'high').slice(0, 4);
    const lights = await Promise.all(['BTCUSDT', 'XAUUSDT', 'SPYUSDT'].map(s => light(s, nw)));
    const text = ['<b>📅 Новости и календарь</b>  <i>только официальные источники</i>', '',
      '<b>🚦 Светофор сейчас</b>', '🪙 Крипта: ' + LIGHT[lights[0]] + '\n🥇 Металлы: ' + LIGHT[lights[1]] + '\n🇺🇸 Акции: ' + LIGHT[lights[2]], '',
      '<b>🗓 Важные релизы</b>', events.length ? events.map(e => '• <b>' + esc(e.title) + '</b>\n   ' + esc(pragueTime(Date.parse(e.at))) + ' · ' + countdown(Date.parse(e.at) - now())).join('\n') : 'Ближайших важных релизов нет.', '',
      '<b>📰 Свежие важные новости</b>', items.length ? items.map(i => '• <a href="' + esc(i.url) + '">' + esc(String(i.title).slice(0, 110)) + '</a> <i>(' + esc(i.source || '') + ')</i>').join('\n') : 'Нет.', '',
      '<i>За 30 мин до и после CPI / NFP / ФРС сделки не открываем.</i>'].join('\n');
    return { text, kb: { inline_keyboard: [[url('📰 Все новости', SITE + 'terminal.html#official'), btn('🔄', 'n'), ...home]] } };
  }

  async function risk(owner) {
    if (!owner) return { text: '⚠️ Войди в журнал на сайте.', kb: { inline_keyboard: [home] } };
    const [{ data: p }, { data: td }, { data: c }] = await Promise.all([
      db.from('prop_accounts').select('*').eq('user_id', owner).eq('status', 'active').order('created_at', { ascending: false }).limit(1).maybeSingle(),
      db.from('trades').select('*').eq('user_id', owner).eq('trade_date', pragueDate(now())).neq('status', 'open'),
      db.from('bot_config').select('*').eq('user_id', owner).maybeSingle()
    ]);
    const dayPnl = (td || []).reduce((s, t) => s + tradePnl(t), 0), lines = ['<b>🛡 Риск</b>', '', '📒 Результат сегодня (журнал): <b>' + money(dayPnl) + ' USD</b>'];
    if (p) {
      const size = +p.account_size || 0, eq = +(p.current_equity || p.current_balance || size), personal = size * (+p.personal_daily_stop_pct || 1) / 100;
      const firmDaily = size * (+p.max_daily_loss_pct || 0) / 100, maxLoss = size * (+p.max_loss_pct || 0) / 100, target = size * (1 + (+p.profit_target_pct || 0) / 100);
      const used = personal ? Math.min(100, Math.max(0, -dayPnl / personal * 100)) : 0, barN = Math.round(used / 10);
      lines.push('', '<b>🏢 ' + esc(p.firm) + ' ' + esc(p.program || '') + '</b>', 'Счёт ' + size.toFixed(0) + ' · equity ' + eq.toFixed(2),
        'Личный дневной стоп: ' + '█'.repeat(barN) + '░'.repeat(10 - barN) + ' ' + used.toFixed(0) + '%', 'Осталось на сегодня: <b>' + Math.max(0, personal + dayPnl).toFixed(2) + '</b> · лимит фирмы ' + Math.max(0, firmDaily + dayPnl).toFixed(2),
        'До макс. просадки: ' + Math.max(0, maxLoss - Math.max(0, size - eq)).toFixed(2) + ' · до цели: ' + Math.max(0, target - eq).toFixed(2));
      if (used >= 100) lines.push('', '⛔ <b>Дневной стоп достигнут — на сегодня торговля закончена.</b>');
    } else lines.push('', 'Проп-счёт не добавлен (журнал → Prop).');
    if (c) lines.push('', '<b>🤖 Лимиты автобота</b>', 'Риск ' + c.risk_pct + '% на сделку · дневной стоп ' + c.day_loss_pct + '% · макс. ' + c.max_positions + ' позиций · плечо до ' + c.max_leverage + '×');
    lines.push('', '<b>📌 Правила</b>', '• Стоп — до входа, всегда', '• Риск ≤ 1% депозита на сделку', '• 3 стопа подряд — стоп на день', '• Не входить на красный свет новостей');
    return { text: lines.join('\n'), kb: { inline_keyboard: [[btn('🤖 Автобот', 'b'), btn('📒 Журнал', 'j'), ...home]] } };
  }

  const HELP = { text: ['<b>ℹ️ Как пользоваться</b>', '', '🏠 <b>Меню</b> — сводка дня и все разделы.', '📊 <b>Рынок</b> — крипта, металлы, акции США. Нажми на актив — карточка: цена, диапазон, funding, тренд 1ч/4ч, RSI, светофор новостей и проверка по системе (4 условия).',
    '🔔 Из карточки создаются алерты ±1% / ±3% — сервер пришлёт сообщение.', '🤖 <b>Автобот</b> — демо-бот: запуск, стоп-кран, позиции (закрыть кнопкой), история.', '📒 <b>Журнал</b> — сделки сегодня, открытые с текущим P&L, отчёт за неделю, разбор последней.',
    '📅 <b>Новости</b> — светофор и ближайшие ФРС / CPI / NFP.', '🛡 <b>Риск</b> — дневной стоп, проп-счёт, лимиты бота.', '', 'Можно просто написать тикер: <code>XAU</code>, <code>TSLA</code>, <code>BTC</code>.'].join('\n'), kb: { inline_keyboard: [home] } };

  async function botAction(owner, act) {
    if (act === 'on' || act === 'off') {
      const { data: c } = await db.from('bot_config').select('user_id').eq('user_id', owner).maybeSingle();
      if (c) await db.from('bot_config').update({ enabled: act === 'on', updated_at: new Date(now()).toISOString() }).eq('user_id', owner);
      if (act === 'on' && deps.runBot) await deps.runBot();
      return bot(owner);
    }
    if (act === 'run') { if (deps.runBot) await deps.runBot(); return bot(owner); }
    if (act === 'pos') return botPositions(owner);
    if (act === 'hist') return botHistory(owner);
    return bot(owner);
  }

  /** route → screen */
  async function render(route, owner) {
    const [r, a, b] = route.split(':');
    switch (r) {
      case 'm': return menu(owner);
      case 'h': return HELP;
      case 'mk': return !a ? market() : a === 'top' ? leaders() : group(a);
      case 'a': return asset(a);
      case 'aa': return addAlert(owner, a, b);
      case 'al': return alerts(owner);
      case 'ad': { await db.from('alerts').update({ enabled: false }).eq('id', a).eq('user_id', owner); return alerts(owner); }
      case 'b': return a ? botAction(owner, a) : bot(owner);
      case 'bc': {
        const { data: p } = await db.from('bot_positions').select('*').eq('id', a).eq('user_id', owner).maybeSingle();
        if (!p || p.status !== 'open') return botPositions(owner);
        return { text: '❓ Закрыть <b>' + (p.side === 'long' ? 'LONG ' : 'SHORT ') + esc(base(p.symbol)) + '</b> по рынку?', kb: { inline_keyboard: [[btn('✅ Да, закрыть', 'bcy:' + a), btn('↩️ Нет', 'b:pos')]] } };
      }
      case 'bcy': {
        const { data: c } = await db.from('bot_config').select('state').eq('user_id', owner).maybeSingle();
        const state = Object.assign({}, (c && c.state) || {});
        state.closeReq = Array.from(new Set((state.closeReq || []).concat(a)));
        await db.from('bot_config').update({ state }).eq('user_id', owner);
        if (deps.runBot) await deps.runBot();
        return botPositions(owner);
      }
      case 'j': return journal(owner, a);
      case 'n': return newsScreen();
      case 'r': return risk(owner);
      default: return menu(owner);
    }
  }
  return { render };
}

export function tradePnl(t) {
  if (t.realized_pnl != null && t.realized_pnl !== '') return +t.realized_pnl;
  const e = +t.entry || 0, x = +t.exit || 0, v = +t.volume || 0;
  if (!e || !x || !v) return 0;
  return (t.side === 'Short' ? e - x : x - e) * v;
}
export const sourceBadge = t => (t.source === 'tk-bot' || /^bot-/.test(t.external_id || '') ? '🤖' : t.source === 'tk-terminal' || /^tkp-/.test(t.external_id || '') ? '🔗' : '✍️');

/* ---------------- HTTP handler ---------------- */
export function createHandler({ env, admin, fetchImpl = fetch, libs, now = Date.now }) {
  const fetchJson = async u => { const r = await fetchImpl(u); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
  const tg = async (method, body) => { const r = await fetchImpl('https://api.telegram.org/bot' + env('TELEGRAM_BOT_TOKEN') + '/' + method, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return r.json().catch(() => ({})); };
  const ok = () => new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } });

  async function ownerId() {
    for (const [t, col, order] of [['bot_config', 'user_id', 'updated_at'], ['prop_accounts', 'user_id', 'created_at'], ['trades', 'user_id', 'created_at']]) {
      const r = await admin.from(t).select(col).order(order, { ascending: false }).limit(1).maybeSingle();
      if (r.data && r.data[col]) return r.data[col];
    }
    return null;
  }
  async function runBot() {
    try {
      const k = await admin.from('bot_secrets').select('value').eq('name', 'cron').maybeSingle();
      await fetchImpl(env('SUPABASE_URL') + '/functions/v1/autobot', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-monitor-key': k.data ? k.data.value : '' }, body: '{}' });
    } catch (_) { /* the next cron run will catch up */ }
  }
  /** Make sure Telegram sends button presses and shows the command menu (older setup listened to messages only). */
  async function setup() {
    await tg('setWebhook', { url: env('SUPABASE_URL') + '/functions/v1/telegram-bot', secret_token: env('TELEGRAM_WEBHOOK_SECRET'), allowed_updates: ['message', 'callback_query'], drop_pending_updates: false });
    await tg('setMyCommands', { commands: COMMANDS });
    await tg('setChatMenuButton', { menu_button: { type: 'commands' } });
  }

  return async req => {
    try {
      const expected = env('TELEGRAM_WEBHOOK_SECRET');
      if (!expected || req.headers.get('x-telegram-bot-api-secret-token') !== expected) return new Response('Unauthorized', { status: 401 });
      if (!env('TELEGRAM_BOT_TOKEN') || !env('TELEGRAM_ALLOWED_CHAT_ID')) return new Response('Bot secrets are not configured', { status: 500 });
      const update = await req.json();
      const allowed = String(env('TELEGRAM_ALLOWED_CHAT_ID'));
      const desk = createDesk({ db: admin, fetchJson, env, libs, now, runBot });

      if (update.callback_query) {
        const cq = update.callback_query, msg = cq.message || {}, chat = String(msg.chat && msg.chat.id);
        if (chat !== allowed) { await tg('answerCallbackQuery', { callback_query_id: cq.id, text: 'Private bot' }); return ok(); }
        await tg('answerCallbackQuery', { callback_query_id: cq.id, text: cq.data === 'b:run' || String(cq.data).startsWith('bcy:') ? '⏳ Выполняю…' : '' });
        const screen = await desk.render(String(cq.data || 'm'), await ownerId()).catch(e => ({ text: '⚠️ ' + esc(e.message || e), kb: { inline_keyboard: [[{ text: '🏠 Меню', callback_data: 'm' }]] } }));
        const r = await tg('editMessageText', { chat_id: chat, message_id: msg.message_id, text: screen.text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: screen.kb });
        if (!r.ok && !/not modified/i.test(r.description || '')) await tg('sendMessage', { chat_id: chat, text: screen.text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: screen.kb });
        return ok();
      }

      const message = update.message;
      if (!message || !message.chat) return ok();
      const chat = String(message.chat.id);
      if (chat !== allowed) { await tg('sendMessage', { chat_id: chat, text: 'This bot is private.' }); return ok(); }
      const text = String(message.text || '');
      const first = text.trim().split(/\s+/)[0].toLowerCase();
      if (first === '/start' || first === '/menu') {
        await setup();
        await tg('sendMessage', { chat_id: chat, text: '👋 Готово: кнопки внизу и меню команд включены.', reply_markup: REPLY_KB });
      }
      const route = routeOf(text) || 'h';
      const screen = await desk.render(route, await ownerId()).catch(e => ({ text: '⚠️ ' + esc(e.message || e), kb: { inline_keyboard: [[{ text: '🏠 Меню', callback_data: 'm' }]] } }));
      await tg('sendMessage', { chat_id: chat, text: screen.text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: screen.kb });
      return ok();
    } catch (e) {
      console.error(e);
      return new Response(JSON.stringify({ error: String((e && e.message) || e) }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }
  };
}
