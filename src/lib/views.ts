import type { Area, Project, Task } from './types';
import type { Data } from './store';
import { doneDay } from './dates.ts';
// Правила списков, общие с функцией `mcp` (30_ТЗ).
import { byOrder, isInbox as isInboxTask, isListed, isToday, projectsInMenuOrder, todayDayTasks as todayDayTasksBy } from '../../supabase/functions/_shared/melvl/views.ts';
export { counts, isInbox, isListed, isToday, orderAfter, planSums, projectsInMenuOrder, skillOf } from '../../supabase/functions/_shared/melvl/views.ts';

/**
 * Набор «день» для сумм «Сегодня» (26): задачи списка «Сегодня» + выполненные сегодня (по локальной дате),
 * уже перенесённые в Журнал, если их дата ≤ сегодня. Выполненные без даты или с будущей датой не входят.
 */
export function todayDayTasks(tasks: Task[], today: string) {
  return todayDayTasksBy(tasks, today, doneDay);
}

export function sortedAreas(d: Pick<Data, 'areas'>) { return [...d.areas].sort(byOrder); }

export function inboxTasks(d: Pick<Data, 'tasks'>) {
  return d.tasks.filter((t) => isListed(t) && isInboxTask(t)).sort(byOrder);
}

export type Group = { key: string; kind: 'none' | 'project' | 'area' | 'evening'; project?: Project; area?: Area; tasks: Task[] };

/** «Сегодня»: без проекта (без заголовка) → проекты в порядке меню → задачи областей → «Вечером». */
export function todayGroups(d: Data, today: string, flat: boolean): Group[] {
  // Порядок (19_ТЗ): «По проектам» — внутри группы проекта тот же, что в проекте (sort_order);
  // «Списком» и «Вечером» — свой порядок «Сегодня» (today_order).
  const byToday = (a: Task, b: Task) => a.today_order - b.today_order || a.sort_order - b.sort_order;
  const bySort = (a: Task, b: Task) => a.sort_order - b.sort_order || a.today_order - b.today_order;
  const all = d.tasks.filter((t) => isListed(t) && isToday(t, today));
  const day = all.filter((t) => !t.when_evening).sort(flat ? byToday : bySort);
  const evening = all.filter((t) => t.when_evening).sort(byToday);
  const groups: Group[] = [];
  if (flat) {
    groups.push({ key: 'flat', kind: 'none', tasks: day });
  } else {
    groups.push({ key: 'none', kind: 'none', tasks: day.filter((t) => !t.project_id && !t.area_id) });
    for (const p of projectsInMenuOrder(d)) {
      groups.push({ key: p.id, kind: 'project', project: p, tasks: day.filter((t) => t.project_id === p.id) });
    }
    for (const a of sortedAreas(d)) {
      groups.push({ key: a.id, kind: 'area', area: a, tasks: day.filter((t) => !t.project_id && t.area_id === a.id) });
    }
    // Задачи проектов, которых нет в меню (например, перенесённых в Журнал), — без заголовка.
    const shown = new Set(groups.flatMap((g) => g.tasks.map((t) => t.id)));
    const rest = day.filter((t) => !shown.has(t.id));
    if (rest.length) groups[0].tasks.push(...rest);
  }
  groups.push({ key: 'evening', kind: 'evening', tasks: evening });
  return groups.filter((g) => g.tasks.length > 0);
}

export function projectTasks(d: Pick<Data, 'tasks'>, projectId: string) {
  return d.tasks.filter((t) => t.project_id === projectId && !t.deleted_at && t.status !== 'canceled').sort(byOrder);
}

type RuleLite = { task_id: string; next_date: string | null };

export const PROJECT_GROUP_LABEL: Record<string, string> = {
  today: 'Сегодня', evening: 'Вечером', none: 'Без даты', wait: 'Ожидание', someday: 'Когда-нибудь',
};

/**
 * Группа задачи в проекте: 'today' | 'evening' | 'none' | 'date:YYYY-MM-DD' | 'wait' | 'someday'.
 * Перетаскивание в проекте не выводит задачу из её группы (19_ТЗ).
 */
export function projectGroupOf(t: Task, next: Map<string, string | null>, openCopy: Set<string>, today: string): { rank: number; date: string; key: string } {
  if (t.is_template) {
    const nd = next.get(t.id) ?? null;
    if (openCopy.has(t.id) || !nd) return { rank: 5, date: nd ?? '9999-12-31', key: 'wait' };
    return { rank: 3, date: nd, key: 'date:' + nd };
  }
  if (t.someday) return { rank: 6, date: '', key: 'someday' };
  if (!t.when_date) return { rank: 2, date: '', key: 'none' };
  if (t.when_date <= today) return t.when_evening ? { rank: 1.5, date: '', key: 'evening' } : { rank: 1, date: '', key: 'today' };
  return { rank: 3, date: t.when_date, key: 'date:' + t.when_date };
}

export function projectGroupMaps(all: Task[], rules: RuleLite[]) {
  const next = new Map(rules.map((r) => [r.task_id, r.next_date]));
  const openCopy = new Set(all.filter((c) => c.repeat_template_id && c.status === 'open' && !c.deleted_at && !c.logged_at).map((c) => c.repeat_template_id!));
  return { next, openCopy };
}

/**
 * Порядок задач в проекте (п. 3, 17_ТЗ), сверху вниз:
 * 1) «Сегодня» (и просроченные) — сначала дневные, потом «Вечером»;
 * 2) без даты;
 * 3) будущее по дате, ближайшие выше, вместе с шаблонами повторов по дате следующей копии;
 * 4) «Ожидание» — шаблоны, у которых открыта копия (или нет следующей даты), по дате следующей копии;
 * 5) «Когда-нибудь» — в самом низу, как в Things (в ТЗ не названо — решение при сборке).
 * Внутри группы и одной даты — ручной порядок (sort_order, перетаскивание — 19_ТЗ); при равенстве — по созданию.
 */
export function orderProjectTasks(list: Task[], all: Task[], rules: RuleLite[], today: string): Task[] {
  const { next, openCopy } = projectGroupMaps(all, rules);
  const g = new Map(list.map((t) => [t.id, projectGroupOf(t, next, openCopy, today)]));
  return [...list].sort((a, b) => {
    const A = g.get(a.id)!, B = g.get(b.id)!;
    return A.rank - B.rank || (A.date < B.date ? -1 : A.date > B.date ? 1 : 0) || a.sort_order - b.sort_order
      || (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0);
  });
}

/** Доля выполненных задач проекта от всех (без отменённых и удалённых). */
export function projectProgress(d: Pick<Data, 'tasks'>, projectId: string) {
  const own = d.tasks.filter((t) => t.project_id === projectId && !t.deleted_at && t.status !== 'canceled' && !t.is_template);
  if (!own.length) return 0;
  return own.filter((t) => t.status === 'completed').length / own.length;
}

export function projectName(d: Pick<Data, 'projects'>, id: string | null) {
  return id ? d.projects.find((p) => p.id === id)?.name ?? '' : '';
}

const est = (t: Task) => t.estimate_min ?? 0;

/**
 * Блок «Сегодня» (спецификация, «Суммы часов»). Принимает набор «день» (`todayDayTasks`): выполненные сегодня
 * считаются и после переноса в Журнал. Осталось — оценки невыполненных (с «Вечером»); запланировано — все задачи
 * дня, включая выполненные; задачи N из M; полоса — доля выполненных часов.
 */
export function todaySums(list: Task[]) {
  const planned = list.reduce((m, t) => m + est(t), 0);
  const left = list.filter((t) => t.status === 'open').reduce((m, t) => m + est(t), 0);
  const done = list.filter((t) => t.status === 'completed').length;
  return { left, planned, done, total: list.length, pct: planned ? (planned - left) / planned : 0 };
}
