// Правила списков приложения, которые нужны и функции `mcp` (30_ТЗ). Приложение берёт их отсюда (src/lib/views.ts).
import type { Area, Project, Skill, Task } from './types.ts';

export const byOrder = (a: { sort_order: number }, b: { sort_order: number }) => a.sort_order - b.sort_order;

/** Видна в списках: не удалена и не перенесена в Журнал; отменённые не показываем. */
export const isListed = (t: Task) => !t.logged_at && !t.deleted_at && t.status !== 'canceled' && !t.is_template;

export const isInbox = (t: Task) => !t.project_id && !t.area_id && !t.when_date && !t.someday;
export const isToday = (t: Task, today: string) => !t.someday && t.when_date !== null && t.when_date <= today;

/**
 * Набор «день» для сумм «Сегодня» (26): задачи списка «Сегодня» + выполненные сегодня,
 * уже перенесённые в Журнал, если их дата ≤ сегодня. Выполненные без даты или с будущей датой не входят.
 * doneDay — день выполнения: у приложения по устройству, у сервера по Москве.
 */
export function todayDayTasks(tasks: Task[], today: string, doneDay: (at: string | null) => string) {
  return tasks.filter((t) => isToday(t, today) && (isListed(t)
    || (t.status === 'completed' && !!t.logged_at && !t.deleted_at && !t.is_template && doneDay(t.completed_at) === today)));
}

/** Проекты в порядке меню: сначала без области, затем по областям. */
export function projectsInMenuOrder(d: { areas: Area[]; projects: Project[] }) {
  const listed = d.projects.filter((p) => !p.logged_at && p.status !== 'canceled');
  const loose = listed.filter((p) => !p.area_id).sort(byOrder);
  const areas = [...d.areas].sort(byOrder);
  return [...loose, ...areas.flatMap((a) => listed.filter((p) => p.area_id === a.id).sort(byOrder))];
}

export function counts(d: { tasks: Task[] }, today: string) {
  const open = d.tasks.filter((t) => isListed(t) && t.status === 'open');
  return {
    inbox: open.filter(isInbox).length,
    today: open.filter((t) => isToday(t, today)).length,
  };
}

/** Порядок для вставки после задачи `after` в списке `list` (или в конец) по полю `key`. */
export function orderAfter(list: Task[], after: Task | undefined, key: 'sort_order' | 'today_order' = 'sort_order') {
  const sorted = [...list].sort((a, b) => a[key] - b[key]);
  if (!after) return (sorted.at(-1)?.[key] ?? 0) + 1;
  const i = sorted.findIndex((x) => x.id === after.id);
  const next = sorted[i + 1];
  return next ? (after[key] + next[key]) / 2 : after[key] + 1;
}

/** Навык задачи: свой или «из проекта» (если у задачи не задан, а у проекта есть навык по умолчанию). */
export function skillOf(d: { skills: Skill[]; projects: Project[] }, t: Pick<Task, 'skill_id' | 'project_id'> & { no_skill?: boolean }) {
  if (t.skill_id) return { skill: d.skills.find((s) => s.id === t.skill_id), inherited: false };
  // «Без навыка» явно (п. 7, 17_ТЗ): навык проекта не берётся.
  if (t.no_skill) return { skill: undefined, inherited: false };
  const p = t.project_id ? d.projects.find((x) => x.id === t.project_id) : undefined;
  const skill = p?.default_skill_id ? d.skills.find((s) => s.id === p.default_skill_id) : undefined;
  return { skill, inherited: !!skill };
}

const est = (t: Task) => t.estimate_min ?? 0;

/**
 * Проект и область: сегодня (включая просроченные), завтра, позже (после завтра и без даты), всего.
 * Выполненные, «Когда-нибудь» и задачи без оценки не считаются.
 */
export function planSums(tasks: Task[], today: string, tomorrow: string) {
  const open = tasks.filter((t) => isListed(t) && t.status === 'open' && !t.someday);
  const sum = (f: (t: Task) => boolean) => open.filter(f).reduce((m, t) => m + est(t), 0);
  const tToday = sum((t) => t.when_date !== null && t.when_date <= today);
  const tTomorrow = sum((t) => t.when_date === tomorrow);
  const tLater = sum((t) => t.when_date === null || t.when_date > tomorrow);
  return { today: tToday, tomorrow: tTomorrow, later: tLater, total: tToday + tTomorrow + tLater,
    noEstimate: open.filter((t) => t.estimate_min === null).length };
}

/** Сумма оценок открытых задач на день: на сегодня — с просроченными (как planSums), иначе — ровно эта дата. */
export function daySum(tasks: Task[], day: string, today: string) {
  return tasks
    .filter((t) => isListed(t) && t.status === 'open' && !t.someday && t.when_date !== null
      && (day === today ? t.when_date <= today : t.when_date === day))
    .reduce((m, t) => m + est(t), 0);
}
