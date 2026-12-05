import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const MONITOR_KEY = "trading-cron-v1";
const SITE = "https://tetiana-a.github.io/ai-trading-journal/";

function adminClient() {
  const url = Deno.env.get("SUPABASE_URL")!;
  let key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    key = keys.default || key;
  } catch (_) {}
  return createClient(url, key, { auth:{ persistSession:false, autoRefreshToken:false } });
}

async function send(token:string, chatId:string, text:string, reply_markup?:unknown) {
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method:"POST",
    headers:{ "Content-Type":"application/json" },
    body:JSON.stringify({ chat_id:chatId, text, parse_mode:"HTML", disable_web_page_preview:true, reply_markup })
  });
  return r.ok;
}

function tradePnl(t:any) {
  if (t.realized_pnl != null) return Number(t.realized_pnl);
  const e=Number(t.entry||0), x=Number(t.exit||0), v=Number(t.volume||0);
  if (!e || !x || !v) return 0;
  return (t.side==="Short" ? e-x : x-e) * v;
}

function pragueDate() {
  return new Intl.DateTimeFormat("en-CA",{ timeZone:"Europe/Prague", year:"numeric", month:"2-digit", day:"2-digit" }).format(new Date());
}

/** Spot first, then USDⓈ-M futures: metals (XAU…) and US stocks (TSLA…) exist only as perpetuals. */
async function livePrice(symbol:string, market?:string) {
  const urls = market === "futures"
    ? [`https://fapi.binance.com/fapi/v1/ticker/price?symbol=${symbol}`]
    : [`https://api.binance.com/api/v3/ticker/price?symbol=${symbol}`, `https://fapi.binance.com/fapi/v1/ticker/price?symbol=${symbol}`];
  for (const u of urls) {
    try { const r = await fetch(u); if (!r.ok) continue; const p = Number((await r.json()).price); if (p > 0) return p; } catch (_) {}
  }
  return NaN;
}

Deno.serve(async (req) => {
  if (req.headers.get("x-monitor-key") !== MONITOR_KEY) return new Response("Unauthorized",{status:401});
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN") || "";
  const chatId = Deno.env.get("TELEGRAM_ALLOWED_CHAT_ID") || "";
  if (!token || !chatId) return new Response(JSON.stringify({ok:false,reason:"telegram secrets missing"}),{status:503,headers:{"Content-Type":"application/json"}});

  const admin = adminClient();
  let triggered = 0;

  const { data:alerts } = await admin.from("alerts").select("*").eq("enabled",true).eq("rule_type","price").limit(100);
  const prices = new Map<string,number>();

  for (const a of alerts || []) {
    const symbol = String(a.symbol || "").toUpperCase();
    if (!symbol) continue;
    let price = prices.get(symbol);
    if (price == null) { price = await livePrice(symbol, a.rule?.market); prices.set(symbol, price); }
    if (!Number.isFinite(price)) continue;
    const target = Number(a.rule?.price || 0);
    const direction = a.rule?.direction || "above";
    const hit = target > 0 && (direction === "below" ? price <= target : price >= target);
    if (!hit) continue;
    const base = symbol.replace(/USDT$/, "");
    const futures = a.rule?.market === "futures" || /^(XAU|XAG|XPT|XPD|COPPER)/.test(symbol);
    const ok = await send(token, chatId,
      `🔔 <b>Алерт сработал: ${base}</b>\n\nЦена: <b>${price}</b>\nУсловие: ${direction === "below" ? "≤" : "≥"} ${target}\n\n<i>Перед входом: тренд, светофор новостей, стоп и риск ≤1%.</i>`,
      { inline_keyboard: [[{ text: "🧭 Карточка " + base, callback_data: "a:" + symbol }, { text: "📈 График", url: SITE + "terminal.html?symbol=" + symbol + (futures ? ".P" : "") }], [{ text: "🔔 Мои алерты", callback_data: "al" }, { text: "🏠 Меню", callback_data: "m" }]] });
    if (ok) {
      triggered++;
      await admin.from("alerts").update({enabled:false,last_triggered_at:new Date().toISOString()}).eq("id",a.id);
    }
  }

  const today = pragueDate();
  const { data:props } = await admin.from("prop_accounts").select("*").eq("status","active").limit(20);
  for (const p of props || []) {
    const { data:trades } = await admin.from("trades").select("*").eq("user_id",p.user_id).eq("trade_date",today).neq("status","open");
    const dayPnl = (trades || []).reduce((s:number,t:any)=>s+tradePnl(t),0);
    const size = Number(p.account_size || 0);
    const personalLimit = size * Number(p.personal_daily_stop_pct || 1)/100;
    if (!personalLimit || dayPnl >= 0) continue;
    const ratio = (-dayPnl)/personalLimit;
    const band = ratio >= 1 ? 100 : ratio >= .8 ? 80 : ratio >= .5 ? 50 : 0;
    if (!band) continue;

    const meta = p.metadata || {};
    const key = "risk_alert_" + today;
    const prev = Number(meta[key] || 0);
    if (band <= prev) continue;

    const ok = await send(token,chatId,
      `🛡 <b>Риск: использовано ${band}% дневного стопа</b>\n${p.firm} ${p.program || ""}\nСегодня: ${dayPnl.toFixed(2)} USD · ${(ratio*100).toFixed(1)}% личного лимита` +
      (band >= 100 ? "\n\n⛔ <b>Стоп на день: новые сделки не открываем.</b>" : ""),
      { inline_keyboard: [[{ text: "🛡 Риск", callback_data: "r" }, { text: "🏠 Меню", callback_data: "m" }]] }
    );
    if (ok) {
      meta[key] = band;
      await admin.from("prop_accounts").update({metadata:meta,updated_at:new Date().toISOString()}).eq("id",p.id);
    }
  }

  return new Response(JSON.stringify({ok:true,triggered}),{headers:{"Content-Type":"application/json"}});
});
