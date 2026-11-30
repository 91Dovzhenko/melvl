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
import { loadSnapshot } from './load.ts';

const VERSION = '0.2.0';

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
    description: 'Сегодняшняя дата по Москве и день недели; области (с дневным лимитом); открытые проекты (область, заметка — первые 300 символов, навык по умолчанию, квест и его оценка, дневной лимит, число открытых задач, часы сегодня / завтра / всего); активные навыки — выбирать навык только из этого списка; режим Журнала; число задач во «Входящих» и в «Сегодня». Вызывай первым в разговоре.',
    inputSchema: z.object({}),
    annotations: READ_ONLY,
  }, () => run('melvl_overview', (s, today) => json(overview(s, today)), countOf('projects')));

  server.registerTool('melvl_list_tasks', {
    title: 'Задачи раздела',
    description: 'Задачи по одному фильтру. view: inbox — «Входящие»; today — «Сегодня» (срок ≤ сегодня, с пометками «вечером» и «просрочено», с суммой часов как в шапке «Сегодня»); plans — будущие даты (from/to, по умолчанию 14 дней с завтра); someday — «Когда-нибудь»; project — задачи проекта (нужен project_id); area — свободные задачи области без проекта (нужен area_id). include_done — добавить выполненные (по умолчанию нет). Шаблоны повторов сюда не попадают — для них melvl_list_repeats.',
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
    description: 'Выполненное за период: задачи по дням (день выполнения по Москве; и перенесённые в Журнал, и ещё нет) и завершённые проекты; итоги — число задач и сумма оценок всего, по проектам и по навыкам. Отменённые не входят. По умолчанию — последние 7 дней, включая сегодня. Фильтр — area_id или project_id. Для итогов сначала уточни у пользователя период и охват (всё, область или проект). Период длиннее 92 дней — только с long: true и только если пользователь прямо попросил.',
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
    description: 'Шаблоны повторов: название, проект или область, правило словами, следующая дата, окончание, «привычка», оценка, навык, есть ли открытая копия. id шаблона нужен для set_repeat / stop_repeat.',
    inputSchema: z.object({}),
    annotations: READ_ONLY,
  }, () => run('melvl_list_repeats', (s, today) => json(listRepeats(s, today)), countOf('count')));

  return server;
}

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
