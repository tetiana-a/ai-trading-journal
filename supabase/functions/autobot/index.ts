// Autobot demo trading (paper / Bybit testnet).
// The strategy engine, news light and risk gate are loaded from the published terminal
// (src/terminal/{indicators,news,riskgate}.js on GitHub Pages), so the server bot always runs
// exactly the same code as the terminal and its strategy tester.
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
  const out: Record<string, unknown> = {};
  for (const [k, file] of [['I', 'indicators.js'], ['N', 'news.js'], ['R', 'riskgate.js']]) {
    const r = await fetch(BASE + file + '?t=' + Math.floor(Date.now() / 3600e3));
    if (!r.ok) throw new Error(file + ' HTTP ' + r.status);
    const mod = { exports: {} as Record<string, unknown> };
    new Function('module', 'exports', await r.text())(mod, mod.exports); // UMD files: they fill module.exports
    out[k] = mod.exports;
  }
  cached = out; cachedAt = Date.now();
  return out;
}

Deno.serve(createHandler({ env: (k: string) => Deno.env.get(k) || '', admin, libs }));
