// Проверка функции `mcp` локально, без Supabase и без реальных данных (30_ТЗ, п. 8).
// Поднимает заглушку PostgREST с выдуманными строками, подписывает тестовый токен ES256 своим ключом,
// запускает функцию и вызывает OAuth-discovery и инструменты по протоколу MCP.
// Запуск (из supabase/functions/mcp): deno run -A --config deno.json dev/smoke.ts
import { DELETED, DELETED_ID, FRESH, MOCK_ROWS, SAVED, WRITES } from './mock-data.ts';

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
const mock = Deno.serve({ port: MOCK_PORT, hostname: '127.0.0.1', onListen() {} }, async (req) => {
  const url = new URL(req.url);
  const table = url.pathname.replace('/rest/v1/', '');
  seen.push(`${req.method} ${table} auth=${req.headers.get('authorization') ? 'bearer' : 'none'} apikey=${req.headers.get('apikey') ?? '-'}`);
  if (req.method === 'POST' && table.startsWith('rpc/')) { WRITES.push(`rpc ${table.slice(4)}`); return new Response(null, { status: 204 }); }
  if (req.method === 'POST') {
    const body = await req.json();
    const rows = Array.isArray(body) ? body : [body];
    WRITES.push(`insert ${table} ${rows.map((r: { id: string }) => r.id).join(',')}`);
    return Response.json(rows.map((r: { id: string }) => ({ id: r.id })), { status: 201 });
  }
  if (req.method === 'PATCH') {
    const key = table === 'repeat_rules' ? 'task_id' : 'id';
    // Как в базе: у repeat_rules нет колонки id.
    if (key === 'task_id' && (url.searchParams.has('id') || !url.searchParams.has(key))) return Response.json({ message: 'column repeat_rules.id does not exist', code: '42703' }, { status: 400 });
    const id = url.searchParams.get(key)?.replace(/^eq\./, '') ?? '';
    const body = await req.json();
    if (id) SAVED[id] = body;
    WRITES.push(`update ${table} ${id || 'copies'} ${Object.keys(body).join(',')}`);
    // 't-rls' — как будто RLS не пустил: 0 строк.
    return Response.json(id && !id.endsWith('-rls') ? [{ [key]: id }] : []);
  }
  const one = url.searchParams.get('id');
  if (one?.startsWith('eq.')) { // чтение одной строки перед записью: свежая версия, фильтр по удалению, RLS
    const id = one.slice(3);
    const row = FRESH[id] ?? ((MOCK_ROWS as unknown as Record<string, { id: string }[]>)[table] ?? []).find((r) => r.id === id);
    const hidden = !row || id === 't-rls' || (url.searchParams.get('deleted_at') === 'is.null' && (row as { deleted_at?: unknown }).deleted_at);
    return Response.json(hidden ? [] : [row]);
  }
  if (one?.startsWith('in.')) return Response.json(table === 'tasks' ? DELETED.filter((r) => one.includes(r.id)) : []); // удалённые, на которые ссылается пакет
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
  check('версия сервера 0.7.0', init.body?.result?.serverInfo?.version === '0.7.0', JSON.stringify(init.body?.result?.serverInfo));
  const names = (list.body?.result?.tools ?? []).map((t: { name: string }) => t.name).sort();
  check('шесть инструментов: пять чтения + melvl_apply', JSON.stringify(names) === JSON.stringify(['melvl_apply', 'melvl_list_repeats', 'melvl_list_tasks', 'melvl_logbook', 'melvl_overview', 'melvl_search_tasks']), JSON.stringify(names));
  check('чтение помечено «только чтение», melvl_apply — нет', (list.body?.result?.tools ?? []).every((t: any) => (t.name === 'melvl_apply') !== (t.annotations?.readOnlyHint === true)));
  const applyTool = (list.body?.result?.tools ?? []).find((t: any) => t.name === 'melvl_apply');
  check('в описании melvl_apply — правило dry_run прямым текстом', /только после явного согласия пользователя на предпросмотр этого же пакета/.test(applyTool?.description ?? ''));
  check('dry_run обязателен в схеме', (applyTool?.inputSchema?.required ?? []).includes('dry_run'), JSON.stringify(applyTool?.inputSchema?.required));

  const call = async (name: string, args: unknown = {}) => {
    const r = await rpc(tok, 'tools/call', { name, arguments: args });
    const res = r.body?.result;
    let data: any = null;
    try { data = JSON.parse(res?.content?.[0]?.text); } catch { data = res?.content?.[0]?.text; }
    return { status: r.status, isError: !!res?.isError, data, raw: r.body };
  };
  const ov = await call('melvl_overview');
  check('overview: сегодня по Москве и проекты', !ov.isError && /^\d{4}-\d{2}-\d{2}$/.test(ov.data?.today) && ov.data?.projects?.length === 3, JSON.stringify(ov.raw).slice(0, 400));
  const td = await call('melvl_list_tasks', { view: 'today' });
  check('list_tasks today: задачи и суммы', !td.isError && td.data?.tasks?.length === 5 && typeof td.data?.sums?.left === 'string', JSON.stringify(td.raw).slice(0, 400));
  const bad = await call('melvl_list_tasks', { view: 'project' });
  check('list_tasks project без id → ошибка инструмента', bad.isError, JSON.stringify(bad.raw).slice(0, 300));
  const full = await call('melvl_list_tasks', { view: 'project', project_id: 'p3' });
  const cut = ov.data?.projects?.find((p: any) => p.id === 'p3');
  check('заметка проекта: view: project — целиком, обзор — обрезана с пометкой', full.data?.project?.notes?.endsWith('КОНЕЦ_ТЕКСТ') && !!full.data.project.notes_version
    && cut?.notes_truncated === true && cut.notes_length === full.data.project.notes.length, JSON.stringify(cut).slice(0, 200));
  const sr = await call('melvl_search_tasks', { query: 'ЁЖИК' });
  check('search: ё/е и регистр', !sr.isError && sr.data?.shown === 1, JSON.stringify(sr.raw).slice(0, 300));
  const lb = await call('melvl_logbook', { from: '2026-01-01', to: '2026-11-30' });
  check('logbook > 92 дней без long → ошибка', lb.isError && /long: true/.test(String(lb.data)), JSON.stringify(lb.raw).slice(0, 300));
  const lb2 = await call('melvl_logbook', {});
  check('logbook за 7 дней', !lb2.isError && typeof lb2.data?.totals?.tasks === 'number', JSON.stringify(lb2.raw).slice(0, 300));
  const rp = await call('melvl_list_repeats');
  check('list_repeats', !rp.isError && rp.data?.count === 3 && rp.data.repeats[0].rule === 'Каждый день' && rp.data.repeats[0].kind === 'daily' && !!rp.data.repeats[0].notes_version, JSON.stringify(rp.raw).slice(0, 300));
  const v = await call('melvl_list_tasks', { view: 'plans', from: '31.12' });
  check('неверный формат даты → ошибка валидации', v.isError || !!v.raw?.error, JSON.stringify(v.raw).slice(0, 300));

  // 4б. Запись: dry_run: true — ничего не пишется (обязательный тест), dry_run: false — по порядку.
  check('чтение ничего не пишет в базу', WRITES.length === 0, WRITES.join('; '));
  const pack = [
    { op: 'make_project', task: 't1', name: 'Скворечник 2.0', ref: 'p' },
    { op: 'create_task', title: 'Купить гвозди', project: 'p', when: 'tomorrow', estimate: '0:30' },
    { op: 'set_repeat', task: 't3', kind: 'daily', habit: true },
    { op: 'complete_task', task: 't2' },
  ];
  const dry = await call('melvl_apply', { operations: pack, dry_run: true });
  check('dry_run: true → предпросмотр 4 строки', !dry.isError && dry.data?.preview?.length === 4 && dry.data?.written === false, JSON.stringify(dry.raw).slice(0, 400));
  check('dry_run: true → в базу НЕ записано ничего', WRITES.length === 0, WRITES.join('; '));
  const noFlag = await call('melvl_apply', { operations: pack });
  check('без dry_run → ошибка схемы, ничего не записано', (noFlag.isError || !!noFlag.raw?.error) && WRITES.length === 0, JSON.stringify(noFlag.raw).slice(0, 300));
  const badPack = [...pack, { op: 'create_task', title: 'В никуда', project: '00000000-0000-0000-0000-000000000000' }];
  const inv = await call('melvl_apply', { operations: badPack, dry_run: false });
  check('ошибочный пакет при dry_run: false → ошибка с номером, ничего не записано (критерий 15)', inv.isError && inv.data?.errors?.[0]?.op === 5 && WRITES.length === 0, JSON.stringify(inv.raw).slice(0, 400));
  const real = await call('melvl_apply', { operations: pack, dry_run: false });
  check('dry_run: false → всё выполнено', !real.isError && real.data?.ok === true && real.data?.done?.length === 4, JSON.stringify(real.raw).slice(0, 400));
  const kinds = WRITES.map((w) => w.split(' ').slice(0, 2).join(' '));
  check('записи по порядку: проект, удаление задачи, задача, RPC повтора, отметка копий, отметка выполнения',
    JSON.stringify(kinds) === JSON.stringify(['insert projects', 'update tasks', 'insert tasks', 'rpc set_repeat', 'update tasks', 'update tasks']), WRITES.join('; '));
  WRITES.length = 0;
  const rls = await call('melvl_apply', { operations: [{ op: 'update_task', task: 't4', title: 'Х' }, { op: 'update_task', task: 't-rls', title: 'Y' }, { op: 'delete_task', task: 't4' }], dry_run: false });
  check('запись упала на середине → стоп: выполнено 1, упала №2, не выполнено 1', rls.isError && rls.data?.done?.length === 1 && rls.data?.failed?.op === 2 && rls.data?.not_done?.length === 1, JSON.stringify(rls.raw).slice(0, 400));
  WRITES.length = 0;

  // 4в. Заметки (35_ТЗ): правка от свежего текста; строка исчезла после снимка — ошибка, а не пустая заметка.
  const note = await call('melvl_apply', { operations: [{ op: 'update_project', project: 'p2', notes_append: 'Маска' }], dry_run: false });
  check('notes_append: правка, внесённая после снимка, не потеряна', !note.isError && SAVED.p2?.notes === 'Билеты\nПравка руками\nМаска', JSON.stringify(SAVED.p2 ?? note.raw));
  WRITES.length = 0;
  for (const [id, why] of [['t-rls', 'нет доступа'], ['t-late', 'удалена после снимка']]) {
    const gone = await call('melvl_apply', { operations: [{ op: 'update_task', task: id, notes_append: 'Х' }], dry_run: false });
    check(`заметка: ${why} → ошибка и стоп, записи нет`, gone.isError && /не найдена, удалена или нет доступа/.test(gone.data?.failed?.error ?? '') && WRITES.length === 0, JSON.stringify(gone.raw).slice(0, 300) + WRITES.join('; '));
  }

  // 4г. Новые операции 35_ТЗ: повтор, завершение и возврат проекта.
  const pack35 = [
    { op: 'update_repeat', task: 'tpl', title: 'Полить фикус', end: '2099-12-31' },
    { op: 'update_repeat', task: 'tpl', kind: 'weekly', weekdays: [1] },
    { op: 'complete_project', project: 'p3', open_tasks: 'canceled' },
    { op: 'reopen_project', project: 'p4' },
    { op: 'update_project', project: 'p2', notes_prepend: 'Важно' },
  ];
  const dry35 = await call('melvl_apply', { operations: pack35, dry_run: true });
  check('35, dry_run: true → 5 строк предпросмотра, в базу НЕ записано ничего', !dry35.isError && dry35.data?.preview?.length === 5 && WRITES.length === 0, JSON.stringify(dry35.raw).slice(0, 400) + WRITES.join('; '));
  const real35 = await call('melvl_apply', { operations: pack35, dry_run: false });
  check('35, dry_run: false → записи по порядку, правило — по task_id, проект последним', !real35.isError && JSON.stringify(WRITES) === JSON.stringify([
    'update tasks tpl title', 'update repeat_rules tpl end_date', 'rpc set_repeat', 'update tasks copies new_seen_at',
    'update tasks tpl2 status,completed_at', 'rpc stop_repeat', 'update tasks k1 status,completed_at', 'update projects p3 status,completed_at',
    'update projects p4 status,completed_at,logged_at', 'update projects p2 notes']), JSON.stringify(real35.raw).slice(0, 300) + WRITES.join('; '));
  WRITES.length = 0;
  const rule0 = await call('melvl_apply', { operations: [{ op: 'update_repeat', task: 'tpl-rls', end: '2099-12-31' }, { op: 'reopen_project', project: 'p4' }], dry_run: false });
  check('правило повтора: 0 строк → ошибка и стоп', rule0.isError && rule0.data?.failed?.op === 1 && rule0.data?.not_done?.length === 1 && WRITES.length === 1, JSON.stringify(rule0.raw).slice(0, 300) + WRITES.join('; '));
  const ask = await call('melvl_apply', { operations: [{ op: 'complete_project', project: 'p3' }], dry_run: true });
  check('complete_project без open_tasks → ошибка со списком задач', ask.isError && /Слепить кружку/.test(ask.data?.errors?.[0]?.message ?? ''), JSON.stringify(ask.raw).slice(0, 300));
  WRITES.length = 0;

  // 4д. Пружина дня (37_ТЗ).
  check('пружина: overview, spring у задачи, первая в «Сегодня»', ov.data?.spring?.today?.id === 't2b' && ov.data.spring.tomorrow === null
    && td.data?.tasks?.[0]?.id === 't2b' && td.data.tasks[0].spring === 'today' && td.data.tasks[1].spring === null, JSON.stringify(ov.data?.spring) + JSON.stringify(td.data?.tasks?.map((t: any) => [t.id, t.spring])));
  check('пружина: в инструкции и в описании melvl_apply', /Пружина дня/.test(init.body?.result?.instructions ?? '') && /set_spring/.test(applyTool?.description ?? '') && /clear_spring/.test(applyTool?.description ?? ''));
  const noDay = await call('melvl_apply', { operations: [{ op: 'set_spring', task: 'k1' }], dry_run: true });
  check('set_spring без даты и day → ошибка', noDay.isError && /укажите day: today или tomorrow/.test(noDay.data?.errors?.[0]?.message ?? ''), JSON.stringify(noDay.raw).slice(0, 300));
  const pack37 = [{ op: 'set_spring', task: 't1' }, { op: 'create_task', title: 'Разметить доски', ref: 'n' }, { op: 'set_spring', task: 'n', day: 'tomorrow' }, { op: 'clear_spring', task: 't1' }];
  const dry37 = await call('melvl_apply', { operations: pack37, dry_run: true });
  check('пружина, dry_run: true → предпросмотр с заменой, в базу НЕ записано ничего', !dry37.isError && dry37.data?.preview?.length === 4 && /вместо „Повесить полку“/.test(dry37.data.preview[0]) && WRITES.length === 0, JSON.stringify(dry37.raw).slice(0, 400) + WRITES.join('; '));
  const real37 = await call('melvl_apply', { operations: pack37, dry_run: false });
  const newId = real37.data?.refs?.n;
  check('пружина, dry_run: false → записи по порядку', !real37.isError && JSON.stringify(WRITES) === JSON.stringify([
    'update tasks t1 when_date,when_evening,someday,spring_date', `insert tasks ${newId}`, `update tasks ${newId} when_date,when_evening,someday,spring_date,when_set_at`, 'update tasks t1 spring_date']), JSON.stringify(real37.raw).slice(0, 300) + WRITES.join('; '));
  WRITES.length = 0;

  // 4е. Приоритетные (39_ТЗ).
  check('приоритет: пружина → приоритетные → остальное, поле priority, сумма вместе с пружиной', JSON.stringify(td.data?.tasks?.map((t: any) => [t.id, t.priority])) === JSON.stringify([['t2b', true], ['t1', true], ['t2', false], ['t5', false], ['t3', false]])
    && td.data.sums.priority_left === '0:50', JSON.stringify(td.data?.sums) + JSON.stringify(td.data?.tasks?.map((t: any) => [t.id, t.priority])));
  check('приоритет: в повторах, в инструкции и в описании melvl_apply', rp.data?.repeats?.every((r: any) => r.priority === false) && /без которой день не закрыт/.test(init.body?.result?.instructions ?? '') && /priority: true \| false/.test(applyTool?.description ?? ''));
  const both = await call('melvl_apply', { operations: [{ op: 'create_task', title: 'Х', when: 'evening', priority: true }, { op: 'update_task', task: 't4', priority: true }], dry_run: false });
  check('приоритет вместе с вечером и у выполненной → ошибки, ничего не записано', both.isError && both.data?.errors?.length === 2 && /либо приоритетная, либо вечерняя/.test(both.data.errors[0].message) && /уже выполнена/.test(both.data.errors[1].message) && WRITES.length === 0, JSON.stringify(both.raw).slice(0, 400));
  const pack39 = [{ op: 'create_task', title: 'Выбрать краску', priority: true, ref: 'c' }, { op: 'update_task', task: 't3', priority: true }, { op: 'update_task', task: 't1', when: 'evening' }, { op: 'update_task', task: 't2b', priority: true }, { op: 'update_repeat', task: 'tpl', priority: true }];
  const dry39 = await call('melvl_apply', { operations: pack39, dry_run: true });
  check('приоритет, dry_run: true → предпросмотр, в базу НЕ записано ничего', !dry39.isError && [/приоритетная/, /станет дневной/, /приоритет снимается/, /без изменений/, /новые копии — тоже/].every((re, i) => re.test(dry39.data?.preview?.[i] ?? '')) && WRITES.length === 0, JSON.stringify(dry39.raw).slice(0, 600) + WRITES.join('; '));
  const real39 = await call('melvl_apply', { operations: pack39, dry_run: false });
  check('приоритет, dry_run: false → записи по порядку, без изменений — без записи', !real39.isError && JSON.stringify(WRITES) === JSON.stringify([
    `insert tasks ${real39.data?.refs?.c}`, 'update tasks t3 is_priority,when_evening', 'update tasks t1 when_date,when_evening,someday,is_priority', 'update tasks tpl is_priority']), JSON.stringify(real39.raw).slice(0, 300) + WRITES.join('; '));
  WRITES.length = 0;

  // 4ж. Порядок (40_ТЗ).
  check('порядок: настройки вида из базы, created_at у задачи', td.data?.today_view === 'list' && td.data.priority_place === 'top' && td.data.spring_place === 'top' && !!td.data.tasks[0].created_at, JSON.stringify(td.raw).slice(0, 300));
  check('порядок: операции и undo — в инструкции и в описании melvl_apply', [init.body?.result?.instructions ?? '', applyTool?.description ?? ''].every((s) => /sort_tasks/.test(s) && /move_task/.test(s) && /«Верни как было».*undo/.test(s)));
  const sort40 = [{ op: 'sort_tasks', view: 'today', by: 'estimate' }];
  const move40 = { op: 'move_task', task: 'k1', view: 'inbox', to: 'first' };
  const badMove = await call('melvl_apply', { operations: [...sort40, move40], dry_run: false });
  check('порядок: задачи нет в списке → ошибка, ничего не записано', badMove.isError && /нет в списке «Входящие»/.test(badMove.data?.errors?.[0]?.message ?? '') && WRITES.length === 0, JSON.stringify(badMove.raw).slice(0, 300));
  const gone40 = await call('melvl_apply', { operations: [{ op: 'sort_tasks', view: 'inbox', order: [DELETED_ID] }], dry_run: true });
  check('порядок: удалённая задача в order → «удалена», а не «не найдена»', gone40.isError && /„Старый список“ удалена/.test(gone40.data?.errors?.[0]?.message ?? ''), JSON.stringify(gone40.raw).slice(0, 300));
  const pack40 = [...sort40, { op: 'move_task', task: 't-late', view: 'inbox', before: 't-rls' }];
  const dry40 = await call('melvl_apply', { operations: pack40, dry_run: true });
  check('порядок, dry_run: true → предпросмотр по группам, в базу НЕ записано ничего', !dry40.isError && dry40.data?.preview?.length === 2 && /Дневные: 1\) Полистать каталог 0:10 · 2\) Нарисовать ёжика на крыше 0:45/.test(dry40.data.preview[0]) && WRITES.length === 0, JSON.stringify(dry40.raw).slice(0, 500) + WRITES.join('; '));
  const real40 = await call('melvl_apply', { operations: pack40, dry_run: false });
  check('порядок, dry_run: false → только поля порядка, по записи на задачу; в ответе undo', !real40.isError && WRITES.length > 1 && WRITES.slice(0, -1).every((w) => w.endsWith(' today_order')) && WRITES.at(-1) === 'update tasks t-late sort_order'
    && new Set(WRITES).size === WRITES.length && real40.data?.undo?.[0]?.op === 'sort_tasks' && Array.isArray(real40.data.undo[0].order), JSON.stringify(real40.raw).slice(0, 500) + WRITES.join('; '));
  WRITES.length = 0;
  const back40 = await call('melvl_apply', { operations: real40.data?.undo, dry_run: true });
  check('порядок: undo принимается как обычный пакет', !back40.isError && back40.data?.preview?.length === 1 && WRITES.length === 0, JSON.stringify(back40.raw).slice(0, 300));

  // 5. Запросы к базе — с токеном пользователя и publishable-ключом.
  check('к базе ходит клиент пользователя (Bearer + publishable)', seen.length > 0 && seen.every((s) => s.includes('auth=bearer') && s.includes('apikey=sb_publishable_test')), seen.slice(0, 3).join('; '));
  // 6. В логах функции нет содержимого задач.
  await new Promise((r) => setTimeout(r, 200));
  const all = logs.join('');
  const leaked = (MOCK_ROWS.tasks as unknown as { title: string }[]).filter((t) => all.includes(t.title)).map((t) => t.title);
  check('логи без названий задач', leaked.length === 0, leaked.join(', '));
  const texts = ['КОНЕЦ_ТЕКСТ', 'Правка руками', 'Маска', 'Важно', 'Билеты', 'Полить фикус', 'Выбрать краску', ...MOCK_ROWS.projects.map((p) => p.name)].filter((t) => all.includes(t));
  check('логи без заметок и названий проектов', texts.length === 0, texts.join(', '));
  check('в логах есть строки вызовов', /"tool":"melvl_overview"/.test(all), all.slice(0, 300));
} finally {
  fn.kill();
  await mock.shutdown();
}
console.log(failed ? `\n${failed} проверок не прошли` : '\nВсе проверки прошли');
Deno.exit(failed ? 1 : 0);
