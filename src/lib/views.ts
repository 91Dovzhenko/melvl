import type { Area, Project, Settings, Task } from './types';
import type { Data } from './store';
import { doneDay } from './dates.ts';
// Правила списков, общие с функцией `mcp` (30_ТЗ).
import { byOrder, isInbox as isInboxTask, isListed, isToday, projectsInMenuOrder, todayDayTasks as todayDayTasksBy } from '../../supabase/functions/_shared/melvl/views.ts';
import { isSpring } from '../../supabase/functions/_shared/melvl/spring.ts';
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

export type Group = { key: string; kind: 'spring' | 'priority' | 'none' | 'project' | 'area' | 'evening'; project?: Project; area?: Area; tasks: Task[] };

/**
 * «Сегодня»: без проекта (без заголовка) → проекты в порядке меню → задачи областей → «Вечером».
 * springPlace = 'top' — пружина дня отдельной группой наверху, из своей группы уходит (37_ТЗ, 4.1).
 * priorityPlace = 'top' — под ней блок «Приоритет»: простой список в порядке today_order (39_ТЗ, 4.2); пружина из общего списка — первая в нём.
 */
export function todayGroups(d: Pick<Data, 'tasks' | 'projects' | 'areas'>, today: string, flat: boolean, springPlace: Settings['spring_place'] = 'list',
  priorityPlace: Settings['priority_place'] = 'list'): Group[] {
  // Порядок (19_ТЗ): «По проектам» — внутри группы проекта тот же, что в проекте (sort_order);
  // «Списком» и «Вечером» — свой порядок «Сегодня» (today_order).
  const byToday = (a: Task, b: Task) => a.today_order - b.today_order || a.sort_order - b.sort_order;
  const bySort = (a: Task, b: Task) => a.sort_order - b.sort_order || a.today_order - b.today_order;
  const all = d.tasks.filter((t) => isListed(t) && isToday(t, today));
  const spring = springPlace === 'top' ? all.find((t) => isSpring(t, today)) : undefined;
  const block = priorityPlace === 'top'
    ? all.filter((t) => t.is_priority && !t.when_evening && t !== spring).sort((a, b) => Number(isSpring(b, today)) - Number(isSpring(a, today)) || byToday(a, b)) : [];
  const day = all.filter((t) => !t.when_evening && t !== spring && !block.includes(t)).sort(flat ? byToday : bySort);
  const evening = all.filter((t) => t.when_evening).sort(byToday);
  const groups: Group[] = [];
  // Плашка и блок добавляются в конце, первыми: ниже groups[0] — группа «без проекта».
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
  if (block.length) groups.unshift({ key: 'priority', kind: 'priority', tasks: block });
  if (spring) groups.unshift({ key: 'spring', kind: 'spring', tasks: [spring] });
  return groups.filter((g) => g.tasks.length > 0);
}

export function projectTasks(d: Pick<Data, 'tasks'>, projectId: string) {
  return d.tasks.filter((t) => t.project_id === projectId && !t.deleted_at && t.status !== 'canceled').sort(byOrder);
}

/** В проекте в блок «Приоритет» идут все приоритетные, кроме шаблона повтора: он выделен на своём месте (39_ТЗ, раздел 0). */
export const inProjectBlock = (t: Task) => t.is_priority && !t.is_template;

/** Список проекта (уже в своём порядке) → блок «Приоритет» и остальное; порядок в обоих прежний (39_ТЗ, 4.3). */
export function splitProjectPriority(list: Task[], place: Project['priority_place'] | undefined): { block: Task[]; rest: Task[] } {
  if (place !== 'top') return { block: [], rest: list };
  return { block: list.filter(inProjectBlock), rest: list.filter((t) => !inProjectBlock(t)) };
}

export { orderProjectTasks, PROJECT_GROUP_LABEL, projectGroupMaps, projectGroupOf } from '../../supabase/functions/_shared/melvl/views.ts';

/** Доля выполненных задач проекта от всех (без отменённых и удалённых). */
export function projectProgress(d: Pick<Data, 'tasks'>, projectId: string) {
  const own = d.tasks.filter((t) => t.project_id === projectId && !t.deleted_at && t.status !== 'canceled' && !t.is_template);
  if (!own.length) return 0;
  return own.filter((t) => t.status === 'completed').length / own.length;
}

export function projectName(d: Pick<Data, 'projects'>, id: string | null) {
  return id ? d.projects.find((p) => p.id === id)?.name ?? '' : '';
}

export { todaySums } from '../../supabase/functions/_shared/melvl/views.ts';

/**
 * Дни «Планов» (tasks — по дате и sort_order). Пружина — первая в своём дне, sort_order не меняется (37_ТЗ, 4.3).
 * order — тот же день для расчёта порядка новой задачи: пружина считается стоящей перед остальными,
 * чтобы задача, созданная под ней, встала сразу под ней.
 */
export function planDays(tasks: Task[]): { key: string; list: Task[]; order: Task[] }[] {
  return [...new Set(tasks.map((t) => t.when_date!))].map((key) => {
    const day = tasks.filter((t) => t.when_date === key);
    const spring = day.find((t) => isSpring(t, key));
    if (!spring) return { key, list: day, order: day };
    const rest = day.filter((t) => t !== spring);
    const first = rest[0]?.sort_order ?? spring.sort_order + 1;
    return { key, list: [spring, ...rest], order: [{ ...spring, sort_order: Math.min(spring.sort_order, first - 1) }, ...rest] };
  });
}
