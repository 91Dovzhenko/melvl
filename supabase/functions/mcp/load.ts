// Снимок данных пользователя для инструментов MCP. Клиент — с токеном пользователя, RLS отдаёт только свои строки.
// В логи — только количество строк и ошибки, без содержимого задач (30_ТЗ, «Приватность»).
import type { Snapshot } from '../_shared/melvl/types.ts';

/** Минимум того, что нужно от supabase-js: from(...).select(...) с фильтрами и диапазоном. */
// deno-lint-ignore no-explicit-any
type Client = { from: (table: string) => any };

const PAGE = 1000; // предел строк Data API на один запрос

async function all<T>(build: () => any, label: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw new LoadError(label, error.message);
    out.push(...(data as T[]));
    if (!data || data.length < PAGE) return out;
  }
}

export class LoadError extends Error {
  table: string;
  constructor(table: string, detail: string) { super(`Не удалось прочитать ${table}: ${detail}`); this.table = table; }
}

/**
 * Всё неудалённое: области, проекты, задачи (включая Журнал — для итогов), навыки (и скрытые — для названий),
 * правила повторов, из настроек — режим Журнала и вид «Сегодня» (40_ТЗ).
 */
export async function loadSnapshot(sb: Client): Promise<Snapshot> {
  const [areas, projects, tasks, skills, rules, settings] = await Promise.all([
    all(() => sb.from('areas').select('*').is('deleted_at', null).order('sort_order').order('id'), 'areas'),
    all(() => sb.from('projects').select('*').is('deleted_at', null).order('sort_order').order('id'), 'projects'),
    all(() => sb.from('tasks').select('*').is('deleted_at', null).order('sort_order').order('id'), 'tasks'),
    all(() => sb.from('skills').select('*').is('deleted_at', null).order('sort_order').order('id'), 'skills'),
    all(() => sb.from('repeat_rules').select('task_id,kind,every,unit,weekdays,month_day,anchor_date,next_date,end_date,is_habit').order('task_id'), 'repeat_rules'),
    sb.from('settings').select('log_mode,today_view,priority_place,spring_place').maybeSingle(),
  ]);
  if (settings.error) throw new LoadError('settings', settings.error.message);
  return {
    areas, projects, tasks, skills, rules,
    // Строки настроек нет — умолчания приложения (DEFAULT_SETTINGS в store.tsx).
    log_mode: settings.data?.log_mode ?? 'manual',
    today_view: settings.data?.today_view ?? 'projects',
    priority_place: settings.data?.priority_place ?? 'top',
    spring_place: settings.data?.spring_place ?? 'top',
  } as Snapshot;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIELDS: Record<string, 'tasks' | 'projects' | 'areas'> = { task: 'tasks', before: 'tasks', after: 'tasks', order: 'tasks', project: 'projects', area: 'areas' };

/**
 * Удалённые строки, на которые ссылается пакет по id, — чтобы проверка сказала «удалена», а не «не найдена».
 * Берём только строки похожие на uuid (иначе Postgres ответит ошибкой приведения типа).
 */
export async function withReferencedDeleted(sb: Client, snap: Snapshot, operations: unknown): Promise<Snapshot> {
  if (!Array.isArray(operations)) return snap;
  const want: Record<'tasks' | 'projects' | 'areas', Set<string>> = { tasks: new Set(), projects: new Set(), areas: new Set() };
  const known = new Set([...snap.tasks, ...snap.projects, ...snap.areas].map((r) => r.id));
  for (const o of operations) {
    if (!o || typeof o !== 'object') continue;
    for (const [field, table] of Object.entries(FIELDS)) {
      const v = (o as Record<string, unknown>)[field]; // order — список id (sort_tasks)
      for (const id of Array.isArray(v) ? v : [v]) if (typeof id === 'string' && UUID.test(id) && !known.has(id)) want[table].add(id);
    }
  }
  const out = { ...snap, tasks: [...snap.tasks], projects: [...snap.projects], areas: [...snap.areas] };
  for (const table of ['tasks', 'projects', 'areas'] as const) {
    if (!want[table].size) continue;
    const { data, error } = await sb.from(table).select('*').in('id', [...want[table]]).not('deleted_at', 'is', null);
    if (error) throw new LoadError(table, error.message);
    (out[table] as unknown[]).push(...(data ?? []));
  }
  return out;
}
