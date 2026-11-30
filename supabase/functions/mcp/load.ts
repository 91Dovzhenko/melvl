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
  constructor(public table: string, detail: string) { super(`Не удалось прочитать ${table}: ${detail}`); }
}

/**
 * Всё неудалённое: области, проекты, задачи (включая Журнал — для итогов), навыки (и скрытые — для названий),
 * правила повторов, режим Журнала.
 */
export async function loadSnapshot(sb: Client): Promise<Snapshot> {
  const [areas, projects, tasks, skills, rules, settings] = await Promise.all([
    all(() => sb.from('areas').select('*').is('deleted_at', null).order('sort_order').order('id'), 'areas'),
    all(() => sb.from('projects').select('*').is('deleted_at', null).order('sort_order').order('id'), 'projects'),
    all(() => sb.from('tasks').select('*').is('deleted_at', null).order('sort_order').order('id'), 'tasks'),
    all(() => sb.from('skills').select('*').is('deleted_at', null).order('sort_order').order('id'), 'skills'),
    all(() => sb.from('repeat_rules').select('task_id,kind,every,unit,weekdays,month_day,anchor_date,next_date,end_date,is_habit').order('task_id'), 'repeat_rules'),
    sb.from('settings').select('log_mode').maybeSingle(),
  ]);
  if (settings.error) throw new LoadError('settings', settings.error.message);
  return {
    areas, projects, tasks, skills, rules,
    log_mode: (settings.data?.log_mode ?? 'manual') as Snapshot['log_mode'],
  } as Snapshot;
}
