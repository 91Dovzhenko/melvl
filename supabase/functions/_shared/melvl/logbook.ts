// Журнал: отметка выполнения, перенос в Журнал и итоги за период (30_ТЗ, 2.2 и 2.3).
// completeFields и logNowTargets — те же правила, что у приложения (src/lib/logbook.ts берёт их отсюда).
import type { LogMode, Project, Snapshot, Task } from './types.ts';
import { addDays, daysBetween, dayLabel, doneDayMoscow, fmtMin, isISODate } from './dates.ts';
import { DEFAULT_LOG_DAYS, MAX_LOG_DAYS } from './constants.ts';
import { skillOf } from './views.ts';

/** Поля при отметке «выполнено»: в режиме «сразу» задача сразу уходит в Журнал. */
export function completeFields(mode: LogMode | string, at: string): Partial<Task> & Partial<Project> {
  return { status: 'completed', completed_at: at, ...(mode === 'immediately' ? { logged_at: at } : {}) };
}

/**
 * Что уходит в Журнал (Shift+⌘Y): выполненные задачи и завершённые проекты (с их задачами).
 * Отменённые задачи сами в Журнал не идут. `before` — только выполненное раньше этой даты (режим «раз в день»).
 */
export function logNowTargets(d: { tasks: Task[]; projects: Project[] }, doneDay: (at: string | null) => string, before?: string) {
  const doneBefore = (x: { completed_at: string | null }) => !before || (x.completed_at !== null && doneDay(x.completed_at) < before);
  const projects = d.projects.filter((p) => p.status === 'completed' && !p.logged_at && !p.deleted_at && doneBefore(p));
  const projectIds = new Set(projects.map((p) => p.id));
  const tasks = d.tasks.filter((t) => !t.logged_at && !t.deleted_at && (
    (t.status === 'completed' && doneBefore(t)) ||
    (t.project_id !== null && projectIds.has(t.project_id) && t.status !== 'open')
  ));
  return { tasks, projects, count: tasks.filter((t) => t.status === 'completed').length + projects.length };
}

// ───────────── Итоги за период (melvl_logbook) ─────────────

export type LogQuery = { from?: string; to?: string; area_id?: string; project_id?: string; long?: boolean };

export type LogTask = { id: string; title: string; project: string | null; area: string | null; estimate: string | null; estimate_min: number; skill: string | null };
export type LogDay = { date: string; label: string; tasks: LogTask[] };
export type LogTotal = { name: string; tasks: number; estimate: string; estimate_min: number };
export type LogReport = {
  from: string; to: string; days: number;
  scope: string;
  by_day: LogDay[];
  completed_projects: { id: string; name: string; area: string | null; date: string; label: string }[];
  totals: { tasks: number; estimate: string; estimate_min: number; by_project: LogTotal[]; by_skill: LogTotal[] };
};

export type LogResult = { ok: true; report: LogReport } | { ok: false; error: string };

const NO_PROJECT = 'Без проекта';
const NO_SKILL = 'Без навыка';

/**
 * Выполненное за период: выполненные задачи (перенесённые в Журнал и ещё нет) по дню выполнения по Москве
 * и завершённые проекты. Отменённые, удалённые и шаблоны не входят.
 * По умолчанию — последние 7 дней, включая сегодня. Длиннее MAX_LOG_DAYS — только с long: true.
 */
export function logbookReport(d: Snapshot, q: LogQuery, today: string): LogResult {
  const to = q.to ?? today;
  const from = q.from ?? addDays(to, -(DEFAULT_LOG_DAYS - 1));
  if (!isISODate(from)) return { ok: false, error: `Дата «from» не по формату YYYY-MM-DD: ${String(from)}` };
  if (!isISODate(to)) return { ok: false, error: `Дата «to» не по формату YYYY-MM-DD: ${String(to)}` };
  if (from > to) return { ok: false, error: `Начало периода (${from}) позже конца (${to})` };
  const days = daysBetween(from, to) + 1;
  if (days > MAX_LOG_DAYS && !q.long) {
    return { ok: false, error: `Период ${days} дн. длиннее ${MAX_LOG_DAYS}. Уточните у пользователя, нужен ли такой длинный период; если он прямо попросил — повторите с long: true.` };
  }
  if (q.area_id && q.project_id) return { ok: false, error: 'Укажите что-то одно: area_id или project_id' };

  const area = q.area_id ? d.areas.find((a) => a.id === q.area_id && !a.deleted_at) : undefined;
  if (q.area_id && !area) return { ok: false, error: `Область не найдена: ${q.area_id}` };
  const project = q.project_id ? d.projects.find((p) => p.id === q.project_id && !p.deleted_at) : undefined;
  if (q.project_id && !project) return { ok: false, error: `Проект не найден: ${q.project_id}` };

  const projById = new Map(d.projects.map((p) => [p.id, p]));
  const areaName = (id: string | null) => (id ? d.areas.find((a) => a.id === id)?.name ?? null : null);
  const areaOfTask = (t: Task) => (t.project_id ? projById.get(t.project_id)?.area_id ?? null : t.area_id);
  const inRange = (day: string) => day >= from && day <= to;

  const tasks = d.tasks.filter((t) => t.status === 'completed' && !t.deleted_at && !t.is_template
    && inRange(doneDayMoscow(t.completed_at))
    && (!project || t.project_id === project.id)
    && (!area || areaOfTask(t) === area.id));

  const rows = tasks.map((t) => {
    const p = t.project_id ? projById.get(t.project_id) : undefined;
    const sk = skillOf(d, t).skill;
    const min = t.estimate_min ?? 0;
    return {
      day: doneDayMoscow(t.completed_at), at: t.completed_at ?? '',
      view: {
        id: t.id, title: t.title, project: p?.name ?? null, area: areaName(areaOfTask(t)),
        estimate: t.estimate_min === null ? null : fmtMin(t.estimate_min), estimate_min: min, skill: sk?.name ?? null,
      } satisfies LogTask,
    };
  }).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

  const byDay = new Map<string, LogTask[]>();
  for (const r of rows) byDay.set(r.day, [...(byDay.get(r.day) ?? []), r.view]);

  const total = (key: (t: LogTask) => string) => {
    const m = new Map<string, { n: number; min: number }>();
    for (const r of rows) {
      const k = key(r.view);
      const cur = m.get(k) ?? { n: 0, min: 0 };
      m.set(k, { n: cur.n + 1, min: cur.min + r.view.estimate_min });
    }
    return [...m].map(([name, v]) => ({ name, tasks: v.n, estimate: fmtMin(v.min), estimate_min: v.min }))
      .sort((a, b) => b.estimate_min - a.estimate_min || b.tasks - a.tasks || a.name.localeCompare(b.name, 'ru'));
  };
  const sum = rows.reduce((m, r) => m + r.view.estimate_min, 0);

  const doneProjects = d.projects
    .filter((p) => p.status === 'completed' && !p.deleted_at && inRange(doneDayMoscow(p.completed_at))
      && (!project || p.id === project.id) && (!area || p.area_id === area.id))
    .map((p) => ({ id: p.id, name: p.name, area: areaName(p.area_id), date: doneDayMoscow(p.completed_at), label: dayLabel(doneDayMoscow(p.completed_at), today) }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  return {
    ok: true,
    report: {
      from, to, days,
      scope: project ? `проект «${project.name}»` : area ? `область «${area.name}»` : 'всё',
      by_day: [...byDay].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, list]) => ({ date, label: dayLabel(date, today), tasks: list })),
      completed_projects: doneProjects,
      totals: {
        tasks: rows.length, estimate: fmtMin(sum), estimate_min: sum,
        by_project: total((t) => t.project ?? NO_PROJECT),
        by_skill: total((t) => t.skill ?? NO_SKILL),
      },
    },
  };
}
