// Telegram trading desk (private bot). Logic in handler.mjs; the news light (tradeWindow) is loaded
// from the published terminal code, like the autobot does, so both use the same rules.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createHandler } from './handler.mjs';

const url = Deno.env.get('SUPABASE_URL')!;
let key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
try { key = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default || key; } catch (_) { /* old-style key */ }
const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const BASE = Deno.env.get('TK_LIB_BASE') || 'https://tetiana-a.github.io/ai-trading-journal/src/terminal/';
let cached: Record<string, unknown> | null = null, cachedAt = 0;
async function libs() {
  if (cached && Date.now() - cachedAt < 3600e3) return cached;
  const r = await fetch(BASE + 'news.js?t=' + Math.floor(Date.now() / 3600e3));
  if (!r.ok) throw new Error('news.js HTTP ' + r.status);
  const mod = { exports: {} as Record<string, unknown> };
  new Function('module', 'exports', await r.text())(mod, mod.exports);
  cached = { N: mod.exports }; cachedAt = Date.now();
  return cached;
}

Deno.serve(createHandler({ env: (k: string) => Deno.env.get(k) || '', admin, libs }));
