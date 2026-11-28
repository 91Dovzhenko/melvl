import type { Area, Project, Task } from './types';
import type { Data } from './store';
import { doneDay } from './dates.ts';

const byOrder = (a: { sort_order: number }, b: { sort_order: number }) => a.sort_order - b.sort_order;

/** Видна в списках: не удалена и не перенесена в Журнал; отменённые не показываем. */
export const isListed = (t: Task) => !t.logged_at && !t.deleted_at && t.status !== 'canceled' && !t.is_template;

export const isInbox = (t: Task) => !t.project_id && !t.area_id && !t.when_date && !t.someday;
export const isToday = (t: Task, today: string) => !t.someday && t.when_date !== null && t.when_date <= today;

/**
 * Набор «день» для сумм «Сегодня» (26): задачи списка «Сегодня» + выполненные сегодня (по локальной дате),
 * уже перенесённые в Журнал, если их дата ≤ сегодня. Выполненные без даты или с будущей датой не входят.
 */
export function todayDayTasks(tasks: Task[], today: string) {
  return tasks.filter((t) => isToday(t, today) && (isListed(t)
    || (t.status === 'completed' && !!t.logged_at && !t.deleted_at && !t.is_template && doneDay(t.completed_at) === today)));
}

/** Проекты в порядке меню: сначала без области, затем по областям. */
export function projectsInMenuOrder(d: Pick<Data, 'areas' | 'projects'>) {
  const listed = d.projects.filter((p) => !p.logged_at && p.status !== 'canceled');
  const loose = listed.filter((p) => !p.area_id).sort(byOrder);
  const areas = [...d.areas].sort(byOrder);
  return [...loose, ...areas.flatMap((a) => listed.filter((p) => p.area_id === a.id).sort(byOrder))];
}

export function sortedAreas(d: Pick<Data, 'areas'>) { return [...d.areas].sort(byOrder); }

export function inboxTasks(d: Pick<Data, 'tasks'>) {
  return d.tasks.filter((t) => isListed(t) && isInbox(t)).sort(byOrder);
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

export function counts(d: Pick<Data, 'tasks'>, today: string) {
  const open = d.tasks.filter((t) => isListed(t) && t.status === 'open');
  return {
    inbox: open.filter(isInbox).length,
    today: open.filter((t) => isToday(t, today)).length,
  };
}

export function projectName(d: Pick<Data, 'projects'>, id: string | null) {
  return id ? d.projects.find((p) => p.id === id)?.name ?? '' : '';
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
export function skillOf(d: Pick<Data, 'skills' | 'projects'>, t: Pick<Task, 'skill_id' | 'project_id'> & { no_skill?: boolean }) {
  if (t.skill_id) return { skill: d.skills.find((s) => s.id === t.skill_id), inherited: false };
  // «Без навыка» явно (п. 7, 17_ТЗ): навык проекта не берётся.
  if (t.no_skill) return { skill: undefined, inherited: false };
  const p = t.project_id ? d.projects.find((x) => x.id === t.project_id) : undefined;
  const skill = p?.default_skill_id ? d.skills.find((s) => s.id === p.default_skill_id) : undefined;
  return { skill, inherited: !!skill };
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
