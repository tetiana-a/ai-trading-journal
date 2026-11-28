# Supabase Edge Functions

Production functions used by the personal Trading OS.

| Function | Purpose | Auth |
|---|---|---|
| `journal-review` | Server-calculated trade/history/weekly analysis, private images, saved reviews | Supabase user JWT + Auth validation |
| `market-ai` | Claude market analysis for Pro Terminal: web-searched news + terminal technicals → scenarios, levels, cited news | Supabase user JWT + Auth validation |
| `market-data` | Normalizes public candles from Binance, Bybit, OKX and Kraken | Public / read-only |
| `market-alerts` | Scheduled price + prop-risk checks | Internal cron key |
| `telegram-bot` | Private Telegram command webhook | Telegram webhook secret |
| `telegram-register` | Registers Telegram webhook + commands | Supabase user JWT |
| `ctrader-connect` | Starts cTrader OAuth with `accounts` read-only scope | Supabase user JWT |
| `ctrader-callback` | Exchanges cTrader OAuth code and stores token server-side | OAuth callback |

## Required secrets

### Telegram

- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_ALLOWED_CHAT_ID`
- `TELEGRAM_WEBHOOK_SECRET`

### cTrader

- `CTRADER_CLIENT_ID`
- `CTRADER_CLIENT_SECRET`

The cTrader redirect URL is:

```text
https://fzaawuwfpewqfkwmobpj.supabase.co/functions/v1/ctrader-callback
```

Register that exact URL in the approved cTrader Open API application.

## Security model

- Browser code never receives broker private secrets.
- cTrader uses OAuth `accounts` scope (view-only).
- Dynamic OAuth access/refresh tokens are stored in the non-public `private` schema.
- Exchange public-market adapters require no private key.
- Trading execution is intentionally outside this repository's automation layer.

### Journal AI review

- `OPENAI_API_KEY`: required, server-only.
- `JOURNAL_REVIEW_MODEL`: optional; default `gpt-4.1-mini` (vision + JSON).

The implementation and tests are committed under `journal-review/`. Deploy with JWT verification enabled. Each request is scoped by the authenticated user and RLS. Settings status checks key presence, not provider billing or model availability.

### Pro Terminal AI analysis (`market-ai`)

- `ANTHROPIC_API_KEY`: required, server-only (Claude Console → API keys). Web search must be enabled for the organization in Claude Console.
- `CLAUDE_MODEL`: optional; default `claude-sonnet-5-5` (`claude-opus-5-5` for deeper, `claude-haiku-5-5` for cheapest).
- `CLAUDE_SEARCHES`: optional web searches per analysis, default 5 (max 10).
- `CLAUDE_PER_HOUR`: optional per-user hourly cap, default 20.

Typical cost per analysis with Sonnet 5.5: ~20–30K input tokens + ~1.5K output + 3–5 searches ≈ $0.10–0.15.

## market-events

Read-only proxy for Polymarket prediction markets (the Gamma API has no browser CORS).
Sends only fixed queries upstream (tags and searches about the Fed, inflation, the economy,
gold and Bitcoin), keeps open priced markets on those topics, caches for 5 minutes.
No secrets; deployed with `verify_jwt = false` because it serves public data only.

The terminal shows these probabilities in the Forecast and Metals tabs and passes the top
ones to `market-ai` as context. Futures positioning (funding, open interest, long/short,
taker flow) is read directly from Binance public endpoints in the browser.
