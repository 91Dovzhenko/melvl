// Дневной лимит часов у проекта и области (28_ТЗ, 27_ТЗ раздел 1). Перебор не хранится — считается здесь.
import type { Area, Project, Task } from './types';
import type { Data } from './store';
import { planSums } from './views.ts';

/** Плитки окна «Лимит в день», минуты: 2:00 · 3:00 · 4:00 / 5:00 · 6:00 · 8:00. */
export const LIMIT_QUICK = [120, 180, 240, 300, 360, 480];

/** Цвета перебора (раздел 21 спецификации): цифра и прогресс кольца — `--over`, дорожка кольца — `--over-track`. */
export const OVER_COLOR = 'var(--over)';
export const OVER_TRACK = 'var(--over-track)';

/** Перебор — строго больше лимита; лимит не задан — перебора нет никогда. */
export const isOver = (sum: number, limit: number | null | undefined) => limit != null && sum > limit;

export type Load = { today: number; tomorrow: number; overToday: boolean; overTomorrow: boolean };

const load = (tasks: Task[], limit: number | null | undefined, today: string, tomorrow: string): Load => {
  // Те же цифры, что в шапке: невыполненные, без «Когда-нибудь», без оценки = 0.
  const s = planSums(tasks, today, tomorrow);
  return { today: s.today, tomorrow: s.tomorrow, overToday: isOver(s.today, limit), overTomorrow: isOver(s.tomorrow, limit) };
};

/** Проект: его задачи (как в шапке проекта). Завершённый — перебора нет. */
export function projectLoad(d: Pick<Data, 'tasks' | 'projects'>, projectId: string, today: string, tomorrow: string): Load {
  const p = d.projects.find((x) => x.id === projectId);
  const limit = p && p.status !== 'completed' ? p.daily_limit_min : null;
  return load(d.tasks.filter((t) => t.project_id === projectId), limit, today, tomorrow);
}

/** Проекты области — тот же фильтр, что на экране области. */
export const areaProjects = (d: Pick<Data, 'projects'>, areaId: string): Project[] =>
  d.projects.filter((p) => p.area_id === areaId && !p.logged_at && p.status !== 'canceled');

/** Область: свободные задачи области + задачи всех её проектов (как в шапке области). */
export function areaLoad(d: Pick<Data, 'tasks' | 'projects' | 'areas'>, areaId: string, today: string, tomorrow: string): Load {
  const a: Area | undefined = d.areas.find((x) => x.id === areaId);
  const ids = new Set(areaProjects(d, areaId).map((p) => p.id));
  const tasks = d.tasks.filter((t) => (t.project_id && ids.has(t.project_id)) || (!t.project_id && t.area_id === areaId));
  return load(tasks, a?.daily_limit_min, today, tomorrow);
}
