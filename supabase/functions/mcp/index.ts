// MCP-сервер ME:LVL (30_ТЗ). Streamable HTTP, вход — OAuth 2.1 Supabase Auth.
// Каждый вызов идёт клиентом с токеном пользователя: работает RLS «только свои строки». service_role не используется.
// Логика без сети — в ../_shared/melvl/ (те же правила, что у приложения); здесь — только чтение из базы и ответы.
import 'jsr:@supabase/functions-js@2/edge-runtime.d.ts';
import { createMcpHandler, McpServer } from 'npm:@modelcontextprotocol/server@2.4.0';
import { z } from 'npm:zod@4.6.7';
import { pipeline } from 'npm:@supabase/middleware@1.0.0';
import { withOAuthProtectedResource, withSupabase } from 'npm:@supabase/server@1.9.2';

import { SERVER_INSTRUCTIONS } from '../_shared/melvl/constants.ts';
import { todayMoscow } from '../_shared/melvl/dates.ts';
import { logbookReport } from '../_shared/melvl/logbook.ts';
import { listRepeats, listTasks, overview, searchTasks } from '../_shared/melvl/read.ts';
import type { Snapshot } from '../_shared/melvl/types.ts';
import { loadSnapshot, withReferencedDeleted } from './load.ts';
import { applyBatch } from '../_shared/melvl/execute.ts';
import { supabaseDb } from './db.ts';

const VERSION = '0.7.0';

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };
const json = (data: unknown): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 1) }] });
const fail = (message: string): ToolResult => ({ content: [{ type: 'text', text: message }], isError: true });

/** Лог без содержимого: имя инструмента, время, число строк ответа или текст ошибки базы. */
function log(tool: string, started: number, extra: Record<string, unknown>) {
  console.log(JSON.stringify({ tool, ms: Date.now() - started, ...extra }));
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'дата YYYY-MM-DD');

// deno-lint-ignore no-explicit-any
function buildServer(supabase: any) {
  const server = new McpServer({ name: 'melvl', title: 'ME:LVL', version: VERSION }, { instructions: SERVER_INSTRUCTIONS });

  /** Загрузить снимок и выполнить чистую функцию; ошибки базы — коротко, без данных. */
  const run = async (tool: string, fn: (snap: Snapshot, today: string) => ToolResult | Promise<ToolResult>, count?: (r: ToolResult) => number) => {
    const started = Date.now();
    try {
      const snap = await loadSnapshot(supabase);
      const r = await fn(snap, todayMoscow());
      log(tool, started, { ok: !r.isError, ...(count && !r.isError ? { items: count(r) } : {}) });
      return r;
    } catch (e) {
      log(tool, started, { ok: false, error: e instanceof Error ? e.message : String(e) });
      return fail('Не удалось прочитать данные ME:LVL. Попробуйте ещё раз; если повторится — проверьте подключение в Настройках → «Claude».');
    }
  };
  const countOf = (key: string) => (r: ToolResult) => {
    try { const v = JSON.parse(r.content[0].text)[key]; return typeof v === 'number' ? v : Array.isArray(v) ? v.length : 0; } catch { return 0; }
  };

  server.registerTool('melvl_overview', {
    title: 'Обзор ME:LVL',
    description: 'Сегодняшняя дата по Москве и день недели; области (с дневным лимитом); открытые проекты (область, заметка — первые 300 символов; если обрезана — notes_truncated и notes_length; полная заметка — melvl_list_tasks, view: project; навык по умолчанию, квест и его оценка, дневной лимит, число открытых задач, часы сегодня / завтра / всего); активные навыки — выбирать навык только из этого списка; режим Журнала; число задач во «Входящих» и в «Сегодня»; spring — пружина дня на сегодня и на завтра (id, название, статус) или null. Вызывай первым в разговоре.',
    inputSchema: z.object({}),
    annotations: READ_ONLY,
  }, () => run('melvl_overview', (s, today) => json(overview(s, today)), countOf('projects')));

  server.registerTool('melvl_list_tasks', {
    title: 'Задачи раздела',
    description: 'Задачи по одному фильтру. view: inbox — «Входящие»; today — «Сегодня» (срок ≤ сегодня, с пометками «вечером» и «просрочено», с суммой часов как в шапке «Сегодня»; порядок: пружина, приоритетные, остальное, «вечером»; остальное — как на экране: today_view: "projects" — по проектам, "list" — общим списком; priority_place и spring_place: "top" — блок «Приоритет» и пружина отдельно наверху, "list" — в общем списке; sums.priority_left — часы всех невыполненных приоритетных на сегодня вместе с пружиной, null — оценок нет); plans — будущие даты (from/to, по умолчанию 14 дней с завтра); someday — «Когда-нибудь»; project — проект целиком (нужен project_id): полная заметка и notes_version, область, навык по умолчанию, квест, лимит, статус и его задачи; работает и для завершённых проектов; area — свободные задачи области без проекта (нужен area_id). include_done — добавить выполненные (по умолчанию нет). У каждой задачи — полная заметка и notes_version (нужен, чтобы заменить заметку целиком) и spring: "today" | "tomorrow" | null — пружина дня; в today и plans пружина стоит первой в своём дне; priority: true | false — приоритетная (без неё день не закрыт); created_at — когда создана. Шаблоны повторов сюда не попадают — для них melvl_list_repeats.',
    inputSchema: z.object({
      view: z.enum(['inbox', 'today', 'plans', 'someday', 'project', 'area']),
      project_id: z.string().optional().describe('id проекта для view = project'),
      area_id: z.string().optional().describe('id области для view = area'),
      from: date.optional().describe('для plans: с какой даты'),
      to: date.optional().describe('для plans: по какую дату'),
      include_done: z.boolean().optional().describe('добавить выполненные'),
    }),
    annotations: READ_ONLY,
  }, (q) => run('melvl_list_tasks', (s, today) => {
    const r = listTasks(s, q, today);
    return r.ok ? json(r.data) : fail(r.error);
  }, countOf('count')));

  server.registerTool('melvl_search_tasks', {
    title: 'Поиск задач',
    description: 'Поиск по подстроке в названии и заметке, без учёта регистра и ё/е. Ищет открытые задачи и выполненные за последние 92 дня; до 30 результатов, сначала открытые.',
    inputSchema: z.object({ query: z.string().min(1).describe('что искать') }),
    annotations: READ_ONLY,
  }, ({ query }) => run('melvl_search_tasks', (s, today) => {
    const r = searchTasks(s, query, today);
    return r.ok ? json(r.data) : fail(r.error);
  }, countOf('shown')));

  server.registerTool('melvl_logbook', {
    title: 'Журнал за период',
    description: 'Выполненное за период: задачи по дням (день выполнения по Москве; и перенесённые в Журнал, и ещё нет) и завершённые проекты (их id нужен для reopen_project); итоги — число задач и сумма оценок всего, по проектам и по навыкам. Отменённые не входят. По умолчанию — последние 7 дней, включая сегодня. Фильтр — area_id или project_id. Для итогов сначала уточни у пользователя период и охват (всё, область или проект). Период длиннее 92 дней — только с long: true и только если пользователь прямо попросил.',
    inputSchema: z.object({
      from: date.optional(), to: date.optional(),
      area_id: z.string().optional(), project_id: z.string().optional(),
      long: z.boolean().optional().describe('разрешить период длиннее 92 дней'),
    }),
    annotations: READ_ONLY,
  }, (q) => run('melvl_logbook', (s, today) => {
    const r = logbookReport(s, q, today);
    return r.ok ? json(r.report) : fail(r.error);
  }, (r) => { try { return JSON.parse(r.content[0].text).totals.tasks; } catch { return 0; } }));

  server.registerTool('melvl_list_repeats', {
    title: 'Повторы',
    description: 'Шаблоны повторов: название, проект или область, полная заметка и notes_version, правило словами и по полям (kind, every, unit, weekdays, month_day), следующая дата, окончание, «привычка», «Вечером», priority (новые копии приоритетные), оценка, навык, id открытых копий. id шаблона нужен для update_repeat / stop_repeat.',
    inputSchema: z.object({}),
    annotations: READ_ONLY,
  }, () => run('melvl_list_repeats', (s, today) => json(listRepeats(s, today)), countOf('count')));

  server.registerTool('melvl_apply', {
    title: 'Изменить задачи (пакетом, после подтверждения)',
    description: APPLY_DESCRIPTION,
    inputSchema: z.object({
      operations: z.array(z.looseObject({ op: z.string().describe('имя операции') })).min(1)
        .describe('операции по порядку; поля каждой — в описании инструмента'),
      dry_run: z.boolean().describe('true — только проверить и показать предпросмотр; false — записать (только после «да» пользователя)'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async ({ operations, dry_run }) => {
    const started = Date.now();
    try {
      const snap = await withReferencedDeleted(supabase, await loadSnapshot(supabase), operations);
      const r = await applyBatch(snap, operations, dry_run, { now: new Date() }, supabaseDb(supabase));
      if (r.kind === 'invalid') {
        log('melvl_apply', started, { dry_run, ops: operations.length, result: 'invalid', errors: r.errors.length });
        return { ...json({ ok: false, written: false, errors: r.errors, next: 'Ничего не записано. Исправь пакет и снова вызови с dry_run: true.' }), isError: true };
      }
      if (r.kind === 'preview') {
        log('melvl_apply', started, { dry_run, ops: operations.length, result: 'preview', warnings: r.warnings.length });
        return json({
          ok: true, dry_run: true, written: false, preview: r.preview, warnings: r.warnings,
          next: 'Покажи пользователю список preview (и warnings) как есть. Вызывай с dry_run: false с этим же пакетом только после его явного «да». Если он что-то поправит — снова dry_run: true.',
        });
      }
      log('melvl_apply', started, { dry_run, ops: operations.length, result: r.status, writes: r.writes, ...(r.failed ? { failed_op: r.failed.op, error: r.failed.error } : {}) });
      const body = {
        ok: r.status === 'completed', written: r.writes > 0, done: r.done,
        ...(r.failed ? { failed: r.failed, not_done: r.not_done } : {}),
        warnings: r.warnings, refs: r.refs,
        ...(r.undo.length ? { undo: r.undo } : {}),
        ...(r.failed ? { next: 'Запись остановилась на ошибке. Скажи пользователю, что выполнено, что нет, и спроси, что делать дальше. Не повторяй выполненное.' } : {}),
      };
      return r.failed ? { ...json(body), isError: true } : json(body);
    } catch (e) {
      log('melvl_apply', started, { dry_run, ok: false, error: e instanceof Error ? e.message : String(e) });
      return fail('Не удалось прочитать данные ME:LVL — ничего не записано. Попробуйте ещё раз.');
    }
  });

  return server;
}

const APPLY_DESCRIPTION = `Все изменения в ME:LVL — одним пакетом операций.
ПРАВИЛО: сначала всегда dry_run: true и показать пользователю список preview. Вызывать с dry_run: false только после явного согласия пользователя на предпросмотр этого же пакета. Если пользователь что-то поправил — снова dry_run: true.
dry_run: false сначала проверяет весь пакет: при любой ошибке не пишет ничего. Иначе выполняет по порядку; если запись упадёт посередине — остановится и вернёт, что выполнено, а что нет.

Ссылки: у create_task, create_project, make_project, create_area есть необязательное поле ref ("p1"); дальше в пакете вместо id можно писать этот ref. ref нельзя использовать до объявления.

Если в вопросе пользователю был выбор, а ответ неоднозначный («да», «давай») — уточни, какой вариант.

Заметка существующей задачи, проекта или повтора (update_task, update_project, update_repeat). По умолчанию дописывай или меняй кусок; целиком — только если пользователь попросил переписать. Перед правкой прочитай заметку полностью (в обзоре она обрезана).
- notes_append — дописать в конец с новой строки; notes_prepend — в начало;
- notes_replace: [{find, replace}] — заменить кусок; find должен встретиться ровно один раз; replace: "" — удалить кусок;
- notes — заменить целиком; если старая не пустая, обязателен notes_version из последнего чтения. Вместе с тремя полями выше нельзя.

Общие поля задачи (create_task, update_task):
- title — название; notes — заметка новой задачи (у существующей — см. выше);
- when: "today" | "evening" (сегодня вечером) | "tomorrow" | "YYYY-MM-DD" | "someday" | null (убрать срок);
- estimate: "ч:мм" или минуты, 0–24:00; null — убрать;
- skill: id навыка из melvl_overview | "project" (как у проекта) | "none" (без навыка);
- priority: true | false — приоритетная: задача, без которой день не закрыт. Да или нет, без лимита; не то же, что пружина. Вечерней быть не может: priority: true вместе с вечером — ошибка; priority: true у вечерней делает её дневной; перенос приоритетной на вечер приоритет снимает. Только у открытой задачи. Можно предложить, какие сделать приоритетными, выбирает пользователь;
- место — одно из: project (id или ref) | area (id или ref) | inbox: true. inbox: true не снимает дату — во «Входящие» по-настоящему: inbox: true и when: null.

Операции (поле op):
- create_task {title, notes?, when?, estimate?, skill?, project?|area?|inbox?, ref?} — без места во «Входящие»; встаёт в конец списка в порядке операций.
- update_task {task, …общие поля} — шаблон повтора так не меняется (для него update_repeat); копия повтора — меняется только она.
- complete_task {task} — отметить выполненной (как в приложении, с режимом Журнала).
- cancel_task {task} · reopen_task {task} — вернуть выполненную или отменённую в работу · delete_task {task} — удалить (мягко).
- move_to_logbook {} — перенести всё выполненное в Журнал.
- make_project {task, name?, notes?, area?, default_skill?, is_quest?, quest_estimate?, daily_limit?, ref?} — «Сделать проектом»: проект с названием и заметкой задачи в её области, задача удаляется.
- create_project {name, area?, notes?, default_skill? (id|null), is_quest?, quest_estimate? ("ч:мм"), daily_limit? ("ч:мм" 0:01–24:00 | null), ref?}.
- update_project {project, …поля create_project, area: id|null — перенос, поля заметки}.
- complete_project {project, open_tasks?: "completed"|"canceled"} — завершить проект. Есть открытые задачи — спроси пользователя, отметить их выполненными или отменёнными, сам не выбирай. Повторы проекта останавливаются.
- reopen_project {project} — вернуть завершённый проект в работу, в том числе из Журнала; его задачи и повторы остаются как есть.
- create_area {name, daily_limit?, ref?} · update_area {area, name?, daily_limit?}.
- set_repeat — только включить повтор у задачи, у которой его нет: {task (id|ref), kind: "after_completion"|"daily"|"weekly"|"monthly", every? (1–99), unit? ("day"|"week"|"month", только after_completion), weekdays? ([1–7], 1 = пн, только weekly), month_day? (1–31, только monthly), start? ("today"|"tomorrow"|дата), end? (дата|null), habit? (true — «Это привычка»)}.
- update_repeat {task (id шаблона или его копии), …} — изменить повтор. Чего нет в операции, то не меняется (и привычка, и окончание, и следующая дата) — передавай только то, что просили. Содержимое: title, поля заметки, estimate, skill, project|area|inbox, evening (true|false — новые копии «Вечером»), priority (true|false — новые копии приоритетные; вместе с evening: true — ошибка). Правило: kind, every, unit, weekdays, month_day, start («Следующий раз», не раньше сегодня), end (дата|null), habit; when не бывает. Открытая копия меняется вместе с повтором, кроме полей, исправленных в ней руками; open_copy: false — копии не трогать.
- stop_repeat {task}.
- set_spring {task (id|ref), day?: "today"|"tomorrow"} — назначить пружину дня: одна задача на день, с которой он начинается (первые 20–40 минут, двигает к цели, не рутина). Без day — на день самой задачи, если это сегодня или завтра; иначе day обязателен — спроси пользователя. day отличается от даты задачи — дата меняется; вечерняя становится дневной; прежняя пружина этого дня становится обычной задачей. Нельзя: шаблон повтора, выполненная, отменённая. Кандидатов можно предложить, выбирает пользователь; не назначена — это нормально, не напоминай.
- clear_spring {task} — снять пружину, дата задачи остаётся. Перенос пружины на другой день, на вечер или включение повтора снимает её само.
- sort_tasks {view: "inbox"|"today"|"plans"|"project", project? (id|ref, обязателен для view: project), date? (только для plans: один день; без него — каждый день), by? | order?, desc?} — отсортировать список; нужно ровно одно из by и order. by: "estimate" (по оценке; без оценки — всегда в конце) | "created" (по дате создания); по возрастанию, desc: true — наоборот. «От коротких к длинным» — by: "estimate" без desc. order: [id|ref, …] — любой другой критерий: прочитай список, расставь задачи сам; не названные останутся ниже. Сортируется каждая группа отдельно (проект, «Вечером», день, срок): дата, проект и приоритет не меняются. «Сегодня» в виде «По проектам» меняет порядок и в самих проектах. Не назван список — уточни; сказано «сегодня» — view: "today". Без повода сортировать не предлагай. Запись остановилась посередине — ту же сортировку можно безопасно повторить (новый dry_run: true).
- move_task {task, view, project?, to?: "first"|"last" | before?: id | after?: id} — передвинуть одну задачу внутри её группы, как перетаскиванием; ровно одно из to, before, after. Выше закреплённой пружины не поставить. Соседка из другой группы — ошибка: вывести задачу из группы — это update_task, спроси, что поменять.

Вернуть порядок: ответ после записи sort_tasks содержит undo — готовые операции с прежним порядком. «Верни как было» — возьми операции из undo последнего ответа без изменений, вызови с dry_run: true, покажи предпросмотр, запиши после «да». У move_task undo нет.

Ответ dry_run: true — preview (нумерованный список по-русски, по пункту на операцию; пункт может быть в несколько строк) и warnings (перебор дневного лимита, задачи длиннее 0:30). Ничего не записывается.`;

Deno.serve(pipeline(
  [withOAuthProtectedResource(), withSupabase({ auth: 'user' })],
  async (req, { supabase }) => {
    const handler = createMcpHandler(() => buildServer(supabase), {
      // Ошибки фабрики (дубли инструментов и т. п.) иначе уходят голым 500 — пишем в логи функции.
      onerror: (error: unknown) => console.error('MCP request failed', error instanceof Error ? error.message : String(error)),
    });
    return handler.fetch(req);
  },
));
