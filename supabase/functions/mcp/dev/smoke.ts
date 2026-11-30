// Проверка функции `mcp` локально, без Supabase и без реальных данных (30_ТЗ, п. 8).
// Поднимает заглушку PostgREST с выдуманными строками, подписывает тестовый токен ES256 своим ключом,
// запускает функцию и вызывает OAuth-discovery и инструменты по протоколу MCP.
// Запуск (из supabase/functions/mcp): deno run -A --config deno.json dev/smoke.ts
import { MOCK_ROWS, WRITES } from './mock-data.ts';

const MOCK_PORT = 54399, FN_PORT = 54398;
const SUPABASE_URL = `http://127.0.0.1:${MOCK_PORT}`;
const enc = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const b64url = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

// ── Ключ и токен ──
const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
const jwk = { ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'test-key', alg: 'ES256', use: 'sig' };
async function token(claims: Record<string, unknown>, kid = 'test-key') {
  const head = enc({ alg: 'ES256', typ: 'JWT', kid });
  const now = Math.floor(Date.now() / 1000);
  const body = enc({ iss: `${SUPABASE_URL}/auth/v1`, aud: 'authenticated', role: 'authenticated', sub: '00000000-0000-4000-8000-000000000001', iat: now, exp: now + 600, client_id: 'test-client', ...claims });
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(sig)}`;
}

// ── Заглушка PostgREST ──
const seen: string[] = [];
const mock = Deno.serve({ port: MOCK_PORT, hostname: '127.0.0.1', onListen() {} }, (req) => {
  const url = new URL(req.url);
  const table = url.pathname.replace('/rest/v1/', '');
  seen.push(`${req.method} ${table} auth=${req.headers.get('authorization') ? 'bearer' : 'none'} apikey=${req.headers.get('apikey') ?? '-'}`);
  if (req.method !== 'GET') { WRITES.push(`${req.method} ${table}`); return new Response('[]', { status: 201 }); }
  const rows = (MOCK_ROWS as Record<string, unknown[]>)[table] ?? [];
  if ((req.headers.get('accept') ?? '').includes('vnd.pgrst.object')) return Response.json(rows[0] ?? null);
  const [a, b] = (req.headers.get('range') ?? '0-999').split('-').map(Number);
  return Response.json(rows.slice(a, b + 1), { headers: { 'content-range': `${a}-${Math.min(b, rows.length - 1)}/${rows.length}` } });
});

// ── Функция ──
const fn = new Deno.Command(Deno.execPath(), {
  args: ['run', '-A', '--config', 'deno.json', 'index.ts'],
  env: {
    DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${FN_PORT}`,
    SUPABASE_URL, SUPABASE_FUNCTION_SLUG: 'mcp', SB_EXECUTION_ID: crypto.randomUUID(),
    SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'sb_publishable_test' }),
    SUPABASE_JWKS: JSON.stringify({ keys: [jwk] }),
  },
  stdout: 'piped', stderr: 'piped',
}).spawn();
const logs: string[] = [];
for (const s of [fn.stdout, fn.stderr]) {
  (async () => { for await (const c of s.pipeThrough(new TextDecoderStream())) logs.push(c); })();
}
const base = `http://127.0.0.1:${FN_PORT}`;
for (let i = 0; i < 100; i++) {
  try { await fetch(base, { method: 'OPTIONS' }).then((r) => r.body?.cancel()); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
}

let failed = 0;
const check = (name: string, cond: boolean, info = '') => { console.log(`${cond ? '✔' : '✖'} ${name}${cond ? '' : ' — ' + info}`); if (!cond) failed++; };
const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' };
let rpcId = 0;
async function rpc(auth: string | null, method: string, params: unknown = {}) {
  const r = await fetch(`${base}/mcp`, {
    method: 'POST', headers: { ...headers, ...(auth ? { authorization: `Bearer ${auth}` } : {}), 'x-forwarded-host': '127.0.0.1:' + FN_PORT, 'x-forwarded-proto': 'http' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  });
  const text = await r.text();
  const line = text.split('\n').find((l) => l.startsWith('data: '));
  let body: any = null;
  try { body = JSON.parse(line ? line.slice(6) : text); } catch { body = text; }
  return { status: r.status, headers: r.headers, body };
}

try {
  // 1. Без токена — 401 и ссылка на метаданные.
  const anon = await rpc(null, 'tools/list');
  check('без токена → 401', anon.status === 401, String(anon.status));
  const www = anon.headers.get('www-authenticate') ?? '';
  check('401 несёт WWW-Authenticate с resource_metadata', /resource_metadata="/.test(www), www);
  const metaUrl = /resource_metadata="([^"]+)"/.exec(www)?.[1] ?? '';
  // 2. Метаданные защищённого ресурса (RFC 9728) — без токена.
  const meta = await fetch(metaUrl.replace(/^https?:\/\/[^/]+/, base)).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  check('метаданные ресурса отдаются без токена', meta.status === 200, JSON.stringify(meta));
  // На Edge адреса берутся из публичного origin запроса: на проде это https://<ref>.supabase.co, локально — порт функции.
  check('ресурс — /functions/v1/mcp, сервер авторизации — {origin}/auth/v1', meta.body?.resource === `${base}/functions/v1/mcp`
    && meta.body?.authorization_servers?.[0] === `${base}/auth/v1`, JSON.stringify(meta.body));
  // 3. Токен без kid (как старый HS256) — отказ.
  const legacy = await rpc(await token({}, ''), 'tools/list');
  check('токен без kid → 401', legacy.status === 401, String(legacy.status));

  // 4. С токеном: initialize, список инструментов, инструкция.
  const tok = await token({});
  const init = await rpc(tok, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
  check('initialize → 200', init.status === 200, JSON.stringify(init.body).slice(0, 300));
  check('инструкция сервера на месте', /dry_run: true/.test(init.body?.result?.instructions ?? ''), JSON.stringify(init.body).slice(0, 300));
  const list = await rpc(tok, 'tools/list');
  const names = (list.body?.result?.tools ?? []).map((t: { name: string }) => t.name).sort();
  check('пять инструментов чтения', JSON.stringify(names) === JSON.stringify(['melvl_list_repeats', 'melvl_list_tasks', 'melvl_logbook', 'melvl_overview', 'melvl_search_tasks']), JSON.stringify(names));
  check('все помечены «только чтение»', (list.body?.result?.tools ?? []).every((t: any) => t.annotations?.readOnlyHint === true));

  const call = async (name: string, args: unknown = {}) => {
    const r = await rpc(tok, 'tools/call', { name, arguments: args });
    const res = r.body?.result;
    let data: any = null;
    try { data = JSON.parse(res?.content?.[0]?.text); } catch { data = res?.content?.[0]?.text; }
    return { status: r.status, isError: !!res?.isError, data, raw: r.body };
  };
  const ov = await call('melvl_overview');
  check('overview: сегодня по Москве и проекты', !ov.isError && /^\d{4}-\d{2}-\d{2}$/.test(ov.data?.today) && ov.data?.projects?.length === 2, JSON.stringify(ov.raw).slice(0, 400));
  const td = await call('melvl_list_tasks', { view: 'today' });
  check('list_tasks today: задачи и суммы', !td.isError && td.data?.tasks?.length === 3 && typeof td.data?.sums?.left === 'string', JSON.stringify(td.raw).slice(0, 400));
  const bad = await call('melvl_list_tasks', { view: 'project' });
  check('list_tasks project без id → ошибка инструмента', bad.isError, JSON.stringify(bad.raw).slice(0, 300));
  const sr = await call('melvl_search_tasks', { query: 'ЁЖИК' });
  check('search: ё/е и регистр', !sr.isError && sr.data?.shown === 1, JSON.stringify(sr.raw).slice(0, 300));
  const lb = await call('melvl_logbook', { from: '2026-01-01', to: '2026-11-30' });
  check('logbook > 92 дней без long → ошибка', lb.isError && /long: true/.test(String(lb.data)), JSON.stringify(lb.raw).slice(0, 300));
  const lb2 = await call('melvl_logbook', {});
  check('logbook за 7 дней', !lb2.isError && typeof lb2.data?.totals?.tasks === 'number', JSON.stringify(lb2.raw).slice(0, 300));
  const rp = await call('melvl_list_repeats');
  check('list_repeats', !rp.isError && rp.data?.count === 1 && rp.data.repeats[0].rule === 'Каждый день', JSON.stringify(rp.raw).slice(0, 300));
  const v = await call('melvl_list_tasks', { view: 'plans', from: '31.12' });
  check('неверный формат даты → ошибка валидации', v.isError || !!v.raw?.error, JSON.stringify(v.raw).slice(0, 300));

  // 5. Запросы к базе — с токеном пользователя и publishable-ключом, ни одной записи.
  check('к базе ходит клиент пользователя (Bearer + publishable)', seen.length > 0 && seen.every((s) => s.includes('auth=bearer') && s.includes('apikey=sb_publishable_test')), seen.slice(0, 3).join('; '));
  check('чтение ничего не пишет в базу', WRITES.length === 0, WRITES.join('; '));
  // 6. В логах функции нет содержимого задач.
  await new Promise((r) => setTimeout(r, 200));
  const all = logs.join('');
  const leaked = (MOCK_ROWS.tasks as { title: string }[]).filter((t) => all.includes(t.title)).map((t) => t.title);
  check('логи без названий задач', leaked.length === 0, leaked.join(', '));
  check('в логах есть строки вызовов', /"tool":"melvl_overview"/.test(all), all.slice(0, 300));
} finally {
  fn.kill();
  await mock.shutdown();
}
console.log(failed ? `\n${failed} проверок не прошли` : '\nВсе проверки прошли');
Deno.exit(failed ? 1 : 0);
