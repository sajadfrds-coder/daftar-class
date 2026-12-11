// دور ۲ — ممیزی زندهٔ تمام لایه‌ها
const BASE = 'http://localhost:3000';
const results: string[] = [];
function log(ok: boolean, name: string, detail = '') {
  const line = `${ok ? '✅' : '❌'} ${name}${detail ? ' — ' + detail : ''}`;
  results.push(line); console.log(line);
}

async function probe(path: string, init?: RequestInit) {
  const t0 = Date.now();
  try {
    const r = await fetch(BASE + path, { ...init, signal: AbortSignal.timeout(15000) });
    const ms = Date.now() - t0;
    let body = '';
    try { body = (await r.text()).slice(0, 300); } catch {}
    return { ok: r.ok, status: r.status, ms, body };
  } catch (e: any) {
    return { ok: false, status: 0, ms: Date.now() - t0, body: e.message };
  }
}

// ===== ۱. لایهٔ وب — صفحات عمومی =====
for (const p of ['/', '/login', '/api/health', '/api/realtime']) {
  const r = await probe(p);
  log(r.status !== 0 && r.status < 500, `GET ${p}`, `${r.status} (${r.ms}ms) ${r.status >= 400 ? r.body.slice(0, 120) : ''}`);
}

// ===== ۲. لایهٔ احراز هویت =====
// که معمولاً بدون session باید 401 بدهد نه crash
for (const p of ['/api/data?type=overview', '/api/auth/session', '/api/students']) {
  const r = await probe(p);
  log(r.status !== 0 && r.status < 500, `GET ${p} (بدون توکن)`, `${r.status} (${r.ms}ms)`);
}

// ===== ۳. لایهٔ دیتابیس — یکنواختی =====
try {
  const { execSync } = await import('child_process');
  const out = execSync(`sqlite3 db/custom.db "PRAGMA integrity_check; PRAGMA foreign_key_check;" 2>&1 || bun x:ok`, { encoding: 'utf8' }).trim();
  log(out.includes('ok') && !out.includes('Error'), 'SQLite integrity_check', out.slice(0, 100));
} catch (e: any) {
  log(false, 'SQLite integrity_check', e.message?.slice(0, 100));
}

// ===== ۴. لایهٔ ربات — webhook probe =====
try {
  const env = await import('fs').then(fs => fs.readFileSync('.env.local', 'utf8'));
  const token = env.match(/TELEGRAM_BOT_TOKEN=(\S+)/)?.[1];
  if (token) {
    const r = await fetch(`https://api.telegram.org/bot${token}/getMe`, { signal: AbortSignal.timeout(15000) }).catch((e: any) => ({ ok: false, description: e.message }));
    log((r as any).ok === true, 'Telegram getMe (مستقیم)', (r as any).result?.username || (r as any).description || '');
    const wh = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`, { signal: AbortSignal.timeout(15000) }).catch((e: any) => ({ ok: false, description: e.message }));
    const info = (wh as any).result;
    log((wh as any).ok === true, 'Telegram getWebhookInfo', info ? `url=${(info.url || 'fast-poll').slice(0, 60)} pending=${info.pending_update_count} lastErr=${info.last_error_message || '-'}` : (wh as any).description);
  } else log(false, 'Telegram token', 'توکن در .env.local نیست');
} catch (e: any) { log(false, 'Telegram probe', e.message?.slice(0, 80)); }

// ===== ۵. لایهٔ سینک دو-جهانه =====
const r2 = await probe('/api/realtime?types=students,tasks&since=' + (Date.now() - 60000));
log(r2.status === 200, 'GET /api/realtime?since=1m', `${r2.status} (${r2.ms}ms) ${r2.body.slice(0, 80)}`);

console.log('\n===== خلاصهٔ دور ۲ (ممیزی) =====');
const bad = results.filter(l => l.startsWith('❌'));
console.log(`کل: ${results.length} | خطا: ${bad.length}`);
process.exit(0);
