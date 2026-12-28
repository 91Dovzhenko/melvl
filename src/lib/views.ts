import type { Task } from './types';
import type { Data } from './store';
import { doneDay } from './dates.ts';
// Правила списков, общие с функцией `mcp` (30_ТЗ).
import { byOrder, isInbox as isInboxTask, isListed, todayDayTasks as todayDayTasksBy } from '../../supabase/functions/_shared/melvl/views.ts';
export {
  counts, inProjectBlock, isInbox, isListed, isToday, orderAfter, planDays, planSums, projectsInMenuOrder, skillOf, splitProjectPriority, todayGroups, type Group,
} from '../../supabase/functions/_shared/melvl/views.ts';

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

export function projectTasks(d: Pick<Data, 'tasks'>, projectId: string) {
  return d.tasks.filter((t) => t.project_id === projectId && !t.deleted_at && t.status !== 'canceled').sort(byOrder);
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
