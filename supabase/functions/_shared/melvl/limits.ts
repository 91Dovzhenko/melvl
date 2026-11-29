// Дневной лимит часов у проекта и области (28_ТЗ, 27_ТЗ раздел 1). Перебор не хранится — считается здесь.
// Приложение берёт эти функции через src/lib/limits.ts.
import type { Area, Project, Task } from './types.ts';
import { daySum, planSums } from './views.ts';

/** Перебор — строго больше лимита; лимит не задан — перебора нет никогда. */
export const isOver = (sum: number, limit: number | null | undefined) => limit != null && sum > limit;

export type Load = { today: number; tomorrow: number; overToday: boolean; overTomorrow: boolean };

const load = (tasks: Task[], limit: number | null | undefined, today: string, tomorrow: string): Load => {
  // Те же цифры, что в шапке: невыполненные, без «Когда-нибудь», без оценки = 0.
  const s = planSums(tasks, today, tomorrow);
  return { today: s.today, tomorrow: s.tomorrow, overToday: isOver(s.today, limit), overTomorrow: isOver(s.tomorrow, limit) };
};

/** Лимит проекта: у завершённого перебора нет. */
export const projectLimit = (p: Project | undefined) => (p && p.status !== 'completed' ? p.daily_limit_min ?? null : null);

/** Задачи проекта (как в шапке проекта). */
export const projectTasksOf = (d: { tasks: Task[] }, projectId: string) => d.tasks.filter((t) => t.project_id === projectId);

/** Проект: его задачи (как в шапке проекта). Завершённый — перебора нет. */
export function projectLoad(d: { tasks: Task[]; projects: Project[] }, projectId: string, today: string, tomorrow: string): Load {
  const p = d.projects.find((x) => x.id === projectId);
  return load(projectTasksOf(d, projectId), projectLimit(p), today, tomorrow);
}

/** Проекты области — тот же фильтр, что на экране области. */
export const areaProjects = (d: { projects: Project[] }, areaId: string): Project[] =>
  d.projects.filter((p) => p.area_id === areaId && !p.logged_at && p.status !== 'canceled' && !p.deleted_at);

/** Свободные задачи области + задачи всех её проектов (как в шапке области). */
export function areaTasksOf(d: { tasks: Task[]; projects: Project[] }, areaId: string) {
  const ids = new Set(areaProjects(d, areaId).map((p) => p.id));
  return d.tasks.filter((t) => (t.project_id && ids.has(t.project_id)) || (!t.project_id && t.area_id === areaId));
}

/** Область: свободные задачи области + задачи всех её проектов (как в шапке области). */
export function areaLoad(d: { tasks: Task[]; projects: Project[]; areas: Area[] }, areaId: string, today: string, tomorrow: string): Load {
  const a: Area | undefined = d.areas.find((x) => x.id === areaId);
  return load(areaTasksOf(d, areaId), a?.daily_limit_min, today, tomorrow);
}

/** Сумма на любой день (для предупреждений MCP о днях после «завтра»). */
export const loadOn = (tasks: Task[], day: string, today: string) => daySum(tasks, day, today);
