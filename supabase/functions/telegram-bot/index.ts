import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const jsonHeaders = { "Content-Type": "application/json" };

function adminClient() {
  const url = Deno.env.get("SUPABASE_URL")!;
  let key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    key = keys.default || key;
  } catch (_) {}
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function pnl(t:any) {
  const entry = Number(t.entry || 0), exit = Number(t.exit || 0), volume = Number(t.volume || 0);
  if (!entry || !exit || !volume) return 0;
  return (t.side === "Short" ? entry - exit : exit - entry) * volume;
}

function fmt(n:number) {
  return Number(n || 0).toFixed(2);
}

function pragueDate(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague", year:"numeric", month:"2-digit", day:"2-digit" }).format(d);
}

async function getOwnerId(admin:any) {
  const b = await admin.from("bot_config").select("user_id").order("updated_at",{ascending:false}).limit(1).maybeSingle();
  if (b.data?.user_id) return b.data.user_id;
  const p = await admin.from("prop_accounts").select("user_id").order("created_at",{ascending:false}).limit(1).maybeSingle();
  if (p.data?.user_id) return p.data.user_id;
  const t = await admin.from("trades").select("user_id").order("created_at",{ascending:false}).limit(1).maybeSingle();
  if (t.data?.user_id) return t.data.user_id;
  const users = await admin.auth.admin.listUsers({ page:1, perPage:1 });
  return users.data?.users?.[0]?.id || null;
}

async function send(token:string, chatId:string, text:string) {
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method:"POST",
    headers: jsonHeaders,
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview:true })
  });
  return r.ok;
}

function localReview(t:any) {
  const result = pnl(t);
  const warnings:string[] = [];
  if (!t.entry_reason) warnings.push("• Missing entry reason.");
  if (t.status !== "open" && !t.exit_reason) warnings.push("• Missing exit reason.");
  if (/fomo|greed|fear|жад|страх|азарт|нетерп/i.test(t.emotion || "")) warnings.push("• Emotion may have affected execution.");
  if (!warnings.length) warnings.push("• No obvious process violation in the saved journal fields.");
  return [
    `Review: ${t.ticker || "—"} ${t.side || ""}`,
    `PNL: ${result >= 0 ? "+" : ""}${fmt(result)} USD`,
    "",
    ...warnings,
    "",
    "Next: predefine invalidation, risk and target; judge the setup over a 20–30 trade sample."
  ].join("\n");
}

/** Autobot (demo) status, kill switch and restart. */
async function botCommand(admin:any, ownerId:string, cmd:string) {
  const { data:cfg } = await admin.from("bot_config").select("*").eq("user_id",ownerId).maybeSingle();
  if (!cfg) return "🤖 Автобот ещё не настроен. Открой Pro Terminal → вкладка «Автобот» и сохрани настройки.";
  if (cmd === "/botoff" || cmd === "/stop") {
    await admin.from("bot_config").update({ enabled:false, updated_at:new Date().toISOString() }).eq("user_id",ownerId);
    return "⛔ Автобот остановлен. Новых сделок не будет. Открытые позиции остаются — закрыть можно во вкладке «Автобот».";
  }
  if (cmd === "/boton") {
    await admin.from("bot_config").update({ enabled:true, updated_at:new Date().toISOString() }).eq("user_id",ownerId);
    return `▶️ Автобот включён (${cfg.mode === "testnet" ? "Bybit testnet" : "paper"}). Проверка рынка каждые 5 минут.`;
  }
  const { data:open } = await admin.from("bot_positions").select("*").eq("user_id",ownerId).eq("mode",cfg.mode).eq("status","open");
  const st = cfg.state || {};
  const lines = [
    `🤖 Автобот: ${cfg.enabled ? "▶️ включён" : "⛔ выключен"} · ${cfg.mode === "testnet" ? "🧪 Bybit testnet" : "📄 paper"}`,
    `Стратегия: ${cfg.strategy_name} · ${cfg.timeframe} · ${(cfg.symbols || []).join(", ")}`,
    `Баланс: ${fmt(st.equity ?? cfg.paper_balance)} USDT · сегодня ${Number(st.dayPnl || 0) >= 0 ? "+" : ""}${fmt(st.dayPnl || 0)}`,
    `Риск ${cfg.risk_pct}% · дневной стоп ${cfg.day_loss_pct}% · макс. позиций ${cfg.max_positions}`,
    "",
    (open || []).length ? "Открытые позиции:\n" + (open || []).map((p:any) => `• ${p.side === "long" ? "LONG" : "SHORT"} ${p.symbol} @ ${p.entry} · SL ${p.sl}${p.tp ? " · TP " + p.tp : ""}`).join("\n") : "Открытых позиций нет.",
    cfg.last_run_at ? `\nПоследняя проверка: ${new Date(cfg.last_run_at).toLocaleString("ru-RU", { timeZone:"Europe/Prague" })}` : "",
    cfg.last_error ? `⚠ ${cfg.last_error}` : ""
  ];
  return lines.filter(Boolean).join("\n");
}

Deno.serve(async (req) => {
  try {
    const expected = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") || "";
    const received = req.headers.get("x-telegram-bot-api-secret-token") || "";
    if (!expected || received !== expected) return new Response("Unauthorized", { status:401 });

    const token = Deno.env.get("TELEGRAM_BOT_TOKEN") || "";
    const allowed = Deno.env.get("TELEGRAM_ALLOWED_CHAT_ID") || "";
    if (!token || !allowed) return new Response("Bot secrets are not configured", { status:500 });

    const update = await req.json();
    const message = update?.message;
    if (!message?.chat?.id) return new Response(JSON.stringify({ ok:true }), { headers:jsonHeaders });

    const chatId = String(message.chat.id);
    if (chatId !== String(allowed)) {
      await send(token, chatId, "This bot is private.");
      return new Response(JSON.stringify({ ok:true }), { headers:jsonHeaders });
    }

    const cmd = String(message.text || "").trim().split(/\s+/)[0].toLowerCase().replace(/@\w+$/, "");
    const admin = adminClient();
    const ownerId = await getOwnerId(admin);

    if (cmd === "/start" || cmd === "/help" || !cmd.startsWith("/")) {
      await send(token, chatId,
        "Trading Journal Bot\n\n🤖 Автобот (демо):\n/bot — статус, баланс, открытые позиции\n/botoff — остановить (стоп-кран)\n/boton — включить\n\n/status — prop status\n/today — today's PNL\n/risk — remaining risk\n/open — open trades\n/review — last closed trade\n/weekly — 7-day report\n/help — commands"
      );
      return new Response(JSON.stringify({ ok:true }), { headers:jsonHeaders });
    }

    if (!ownerId) {
      await send(token, chatId, "Cloud account is not linked yet. Sign in to Supabase from the Trading System Hub first.");
      return new Response(JSON.stringify({ ok:true }), { headers:jsonHeaders });
    }

    if (cmd === "/bot" || cmd === "/botoff" || cmd === "/boton" || cmd === "/stop") {
      await send(token, chatId, await botCommand(admin, ownerId, cmd));
    } else if (cmd === "/open") {
      const { data } = await admin.from("trades").select("*").eq("user_id",ownerId).eq("status","open").order("trade_date",{ascending:false}).limit(20);
      const rows = data || [];
      const text = rows.length ? rows.map((t:any)=>`• ${t.ticker} ${t.side} @ ${t.entry} · vol ${t.volume}`).join("\n") : "No open trades.";
      await send(token, chatId, "Open trades\n" + text);
    } else if (cmd === "/today") {
      const today = pragueDate();
      const { data } = await admin.from("trades").select("*").eq("user_id",ownerId).eq("trade_date",today);
      const rows = data || [];
      const closed = rows.filter((x:any)=>x.status !== "open");
      const total = closed.reduce((s:number,x:any)=>s+pnl(x),0);
      const wins = closed.filter((x:any)=>pnl(x)>0).length;
      await send(token, chatId, `Today ${today}\nTrades: ${rows.length} · Closed: ${closed.length}\nPNL: ${total>=0?"+":""}${fmt(total)} USD\nWins: ${wins}/${closed.length}`);
    } else if (cmd === "/weekly") {
      const from = new Date(); from.setDate(from.getDate()-6);
      const fromDate = pragueDate(from);
      const { data } = await admin.from("trades").select("*").eq("user_id",ownerId).gte("trade_date",fromDate);
      const rows = (data || []).filter((x:any)=>x.status !== "open");
      const total = rows.reduce((s:number,x:any)=>s+pnl(x),0);
      const wins = rows.filter((x:any)=>pnl(x)>0).length;
      const wr = rows.length ? wins/rows.length*100 : 0;
      await send(token, chatId, `7-day report\nClosed trades: ${rows.length}\nPNL: ${total>=0?"+":""}${fmt(total)} USD\nWin rate: ${wr.toFixed(1)}%`);
    } else if (cmd === "/review") {
      const { data:t } = await admin.from("trades").select("*").eq("user_id",ownerId).neq("status","open").order("trade_date",{ascending:false}).limit(1).maybeSingle();
      await send(token, chatId, t ? localReview(t) : "No closed trade to review.");
    } else if (cmd === "/status" || cmd === "/risk") {
      const { data:p } = await admin.from("prop_accounts").select("*").eq("user_id",ownerId).eq("status","active").order("created_at",{ascending:false}).limit(1).maybeSingle();
      if (!p) {
        await send(token, chatId, "No active prop account configured. Save one in Trading System Hub → Prop Dashboard.");
      } else {
        const today = pragueDate();
        const { data:td } = await admin.from("trades").select("*").eq("user_id",ownerId).eq("trade_date",today).neq("status","open");
        const dayPnl = (td || []).reduce((s:number,x:any)=>s+pnl(x),0);
        const size = Number(p.account_size || 0);
        const equity = Number(p.current_equity || p.current_balance || size);
        const personalLimit = size * Number(p.personal_daily_stop_pct || 1)/100;
        const firmDaily = size * Number(p.max_daily_loss_pct || 0)/100;
        const maxLoss = size * Number(p.max_loss_pct || 0)/100;
        const personalRemaining = Math.max(0, personalLimit + dayPnl);
        const firmDailyRemaining = Math.max(0, firmDaily + dayPnl);
        const drawdown = Math.max(0, size-equity);
        const maxRemaining = Math.max(0,maxLoss-drawdown);
        const target = size*(1+Number(p.profit_target_pct||0)/100);
        const targetLeft = Math.max(0,target-equity);
        const text = [
          `${p.firm} ${p.program || ""}`,
          `Size: ${fmt(size)} · Equity: ${fmt(equity)}`,
          `Today PNL: ${dayPnl>=0?"+":""}${fmt(dayPnl)} USD`,
          `Personal daily risk left: ${fmt(personalRemaining)}`,
          `Firm daily room: ${fmt(firmDailyRemaining)}`,
          `Max-loss room: ${fmt(maxRemaining)}`,
          `Target left: ${fmt(targetLeft)}`
        ].join("\n");
        await send(token, chatId, text);
      }
    } else {
      await send(token, chatId, "Unknown command. Use /help.");
    }

    return new Response(JSON.stringify({ ok:true }), { headers:jsonHeaders });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ error:String(e?.message || e) }), { status:500, headers:jsonHeaders });
  }
});
