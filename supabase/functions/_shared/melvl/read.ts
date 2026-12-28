// Инструменты чтения MCP без сети (30_ТЗ, 2.2): обзор, списки задач, поиск, повторы.
// На вход — снимок данных и «сегодня» по Москве; на выход — JSON с человекочитаемыми полями.
// Удалённое и шаблоны повторов в обычные списки не попадают.
import type { Area, Project, RepeatRule, Snapshot, Task } from './types.ts';
import { addDays, dayLabel, doneDayMoscow, fmtMin, isISODate, weekdayName } from './dates.ts';
import { NOTES_PREVIEW, PLANS_DEFAULT_DAYS, SEARCH_DONE_DAYS, SEARCH_LIMIT } from './constants.ts';
import {
  byOrder, counts, isInbox, isListed, isToday, orderProjectTasks, planSums, projectsInMenuOrder, skillOf, todayDayTasks, todaySums,
} from './views.ts';
import { describe } from './repeat.ts';
import { notesVersion } from './notes.ts';
import { prioritySum } from './priority.ts';
import { isSpring, springDay } from './spring.ts';

const LOG_MODE_TEXT: Record<string, string> = {
  immediately: 'сразу: выполненное уходит в Журнал при отметке',
  daily: 'раз в день: выполненное уходит в Журнал на следующий день',
  manual: 'вручную: выполненное уходит в Журнал по команде «Перенести в Журнал»',
};

const est = (m: number | null) => (m === null || m === undefined ? null : fmtMin(m));
const ref = (x: { id: string; name: string } | undefined | null) => (x ? { id: x.id, name: x.name } : null);

const statusText = (t: Task) => (t.status === 'open' ? 'в работе' : t.status === 'completed' ? 'выполнена' : 'отменена');

/** Свойства проекта, одинаковые в обзоре и в view: project. */
function projectProps(d: Snapshot, p: Project) {
  const sk = p.default_skill_id ? d.skills.find((x) => x.id === p.default_skill_id) : undefined;
  return {
    area: ref(d.areas.find((a) => a.id === p.area_id && !a.deleted_at)),
    default_skill: ref(sk),
    quest: p.is_quest ? { estimate: est(p.quest_estimate_min) } : null,
    daily_limit: est(p.daily_limit_min ?? null),
  };
}

// ───────────── Обзор ─────────────

export function overview(d: Snapshot, today: string) {
  const tomorrow = addDays(today, 1);
  const areas = [...d.areas].filter((a) => !a.deleted_at).sort(byOrder);
  const live = { areas, projects: d.projects.filter((p) => !p.deleted_at) };
  const projects = projectsInMenuOrder(live).filter((p) => p.status === 'open');
  const c = counts(d, today);
  const springOn = (day: string) => {
    const t = d.tasks.find((x) => isSpring(x, day));
    return t ? { id: t.id, title: t.title, status: statusText(t) } : null;
  };
  return {
    today, weekday: weekdayName(today), today_label: dayLabel(today, today),
    areas: areas.map((a) => ({ id: a.id, name: a.name, daily_limit: est(a.daily_limit_min ?? null) })),
    projects: projects.map((p) => {
      const tasks = d.tasks.filter((t) => t.project_id === p.id);
      const s = planSums(tasks, today, tomorrow);
      return {
        id: p.id, name: p.name,
        // Целиком заметку отдаёт view: project (35_ТЗ, 2.1).
        ...(p.notes.length > NOTES_PREVIEW
          ? { notes: p.notes.slice(0, NOTES_PREVIEW) + '…', notes_truncated: true, notes_length: p.notes.length } : { notes: p.notes }),
        ...projectProps(d, p),
        open_tasks: tasks.filter((t) => isListed(t) && t.status === 'open').length,
        hours: { today: fmtMin(s.today), tomorrow: fmtMin(s.tomorrow), total: fmtMin(s.total) },
      };
    }),
    skills: d.skills.filter((s) => s.active && !s.deleted_at).sort(byOrder)
      .map((s) => ({ id: s.id, name: s.name, branch: s.branch === 'creator' ? 'Творец' : 'Профессия' })),
    logbook_mode: LOG_MODE_TEXT[d.log_mode] ?? d.log_mode,
    inbox_count: c.inbox,
    today_count: c.today,
    spring: { today: springOn(today), tomorrow: springOn(tomorrow) },
  };
}

// ───────────── Вид задачи ─────────────

export function taskView(d: Snapshot, t: Task, today: string) {
  const p = t.project_id ? d.projects.find((x) => x.id === t.project_id) : undefined;
  const areaId = p ? p.area_id : t.area_id;
  const area = areaId ? d.areas.find((a) => a.id === areaId) : undefined;
  const sk = skillOf(d, t);
  const when = t.someday ? { kind: 'someday', label: 'когда-нибудь' }
    : t.when_date ? {
      kind: t.when_evening && t.when_date <= today ? 'evening' : 'date', date: t.when_date,
      label: (t.when_evening && t.when_date <= today ? 'вечером' : dayLabel(t.when_date, today)),
      ...(t.when_date < today && t.status === 'open' ? { overdue: true, since: dayLabel(t.when_date, today) } : {}),
    }
      : { kind: 'none', label: 'без срока' };
  const tpl = t.repeat_template_id ? d.tasks.find((x) => x.id === t.repeat_template_id) : undefined;
  return {
    id: t.id, title: t.title, notes: t.notes, notes_version: notesVersion(t.notes),
    when,
    /** Пружина дня (37_ТЗ): на сегодня, на завтра или нет. */
    spring: springDay(t, today),
    /** Приоритетная (39_ТЗ): без неё день не закрыт. У выполненной — пометка, с которой она вернётся в работу. */
    priority: t.is_priority,
    estimate: est(t.estimate_min),
    skill: t.skill_id ? { mode: 'own', name: sk.skill?.name ?? '?', id: t.skill_id }
      : t.no_skill ? { mode: 'none', name: 'без навыка' }
        : sk.skill ? { mode: 'project', name: `из проекта: ${sk.skill.name}`, id: sk.skill.id } : { mode: 'project', name: 'из проекта: у проекта нет навыка' },
    project: ref(p), area: ref(area),
    status: statusText(t),
    created_at: t.created_at,
    completed_at: t.completed_at, ...(t.completed_at ? { completed_label: dayLabel(doneDayMoscow(t.completed_at), today) } : {}),
    in_logbook: !!t.logged_at,
    repeat: t.repeat_template_id ? { template_id: t.repeat_template_id, template_title: tpl?.title ?? null, habit: t.is_habit } : null,
  };
}

// ───────────── Списки ─────────────

export type ListQuery = {
  view: 'inbox' | 'today' | 'plans' | 'someday' | 'project' | 'area';
  project_id?: string; area_id?: string; from?: string; to?: string; include_done?: boolean;
};
export type ReadResult<T> = { ok: true; data: T } | { ok: false; error: string };

const live = (t: Task) => !t.deleted_at && !t.is_template;
/** Видна в списке: открытая — как в приложении; выполненная — только с include_done (и ещё не в Журнале). */
const visible = (t: Task, done: boolean) => isListed(t) && (t.status === 'open' || (done && t.status === 'completed'));

export function listTasks(d: Snapshot, q: ListQuery, today: string): ReadResult<Record<string, unknown>> {
  const done = !!q.include_done;
  const view = (list: Task[]) => list.map((t) => taskView(d, t, today));
  switch (q.view) {
    case 'inbox': {
      const list = d.tasks.filter((t) => visible(t, done) && isInbox(t)).sort(byOrder);
      return { ok: true, data: { view: 'Входящие', count: list.length, tasks: view(list) } };
    }
    case 'today': {
      // Пружина → приоритетные → остальное → «Вечером». Остальное — как на экране (40_ТЗ, раздел 4): «По проектам» — без проекта → проекты
      // в порядке меню → области; «Списком» — общий порядок дня.
      const base = done ? todayDayTasks(d.tasks, today, doneDayMoscow).filter((t) => t.status !== 'canceled')
        : d.tasks.filter((t) => isListed(t) && t.status === 'open' && isToday(t, today));
      const bySort = (a: Task, b: Task) => a.sort_order - b.sort_order || a.today_order - b.today_order;
      const byToday = (a: Task, b: Task) => a.today_order - b.today_order || a.sort_order - b.sort_order;
      const day = base.filter((t) => !t.when_evening).sort(bySort);
      const evening = base.filter((t) => t.when_evening).sort(byToday);
      const menu = projectsInMenuOrder({ areas: d.areas.filter((a) => !a.deleted_at), projects: d.projects.filter((p) => !p.deleted_at) });
      const areas = d.areas.filter((a) => !a.deleted_at).sort(byOrder);
      const ordered: Task[] = [
        // Пружина, за ней приоритетные в порядке блока — при любой настройке вида (37_ТЗ и 39_ТЗ, раздел 5).
        ...day.filter((t) => isSpring(t, today)),
        ...day.filter((t) => t.is_priority).sort(byToday),
        ...(d.today_view === 'list' ? [...day].sort(byToday) : []),
        ...day.filter((t) => !t.project_id && !t.area_id),
        ...menu.flatMap((p) => day.filter((t) => t.project_id === p.id)),
        ...areas.flatMap((a) => day.filter((t) => !t.project_id && t.area_id === a.id)),
      ];
      const inGroups = new Set(ordered.map((t) => t.id));
      const tasks = [...new Set([...ordered, ...day.filter((t) => !inGroups.has(t.id)), ...evening])];
      // Суммы — как в шапке «Сегодня»: набор «день» вместе с выполненным сегодня (и перенесённым в Журнал).
      const s = todaySums(todayDayTasks(d.tasks, today, doneDayMoscow));
      // Все невыполненные приоритетные на сегодня, вместе с пружиной: может быть больше суммы в заголовке блока.
      const priorityLeft = prioritySum(day.filter((t) => t.is_priority));
      return {
        ok: true,
        data: {
          view: 'Сегодня', today_view: d.today_view, priority_place: d.priority_place, spring_place: d.spring_place,
          date: today, count: tasks.filter((t) => t.status === 'open').length,
          sums: { left: fmtMin(s.left), planned: fmtMin(s.planned), done_tasks: s.done, total_tasks: s.total, priority_left: est(priorityLeft) },
          overdue: tasks.filter((t) => t.status === 'open' && t.when_date! < today).length,
          evening: evening.length,
          tasks: view(tasks),
        },
      };
    }
    case 'plans': {
      const from = q.from ?? addDays(today, 1);
      const to = q.to ?? addDays(today, PLANS_DEFAULT_DAYS);
      if (!isISODate(from) || !isISODate(to)) return { ok: false, error: 'from / to — даты YYYY-MM-DD' };
      if (from > to) return { ok: false, error: `Начало (${from}) позже конца (${to})` };
      const start = from <= today ? addDays(today, 1) : from;
      const list = d.tasks.filter((t) => visible(t, done) && !t.someday && t.when_date !== null && t.when_date >= start && t.when_date <= to)
        .sort((a, b) => (a.when_date! < b.when_date! ? -1 : a.when_date! > b.when_date! ? 1
          : Number(isSpring(b, b.when_date!)) - Number(isSpring(a, a.when_date!)) || a.sort_order - b.sort_order));
      const days = new Map<string, Task[]>();
      for (const t of list) days.set(t.when_date!, [...(days.get(t.when_date!) ?? []), t]);
      return {
        ok: true,
        data: {
          view: 'Планы', from: start, to, count: list.length,
          days: [...days].map(([date, ts]) => ({
            date, label: dayLabel(date, today),
            planned: fmtMin(ts.filter((t) => t.status === 'open').reduce((m, t) => m + (t.estimate_min ?? 0), 0)),
            tasks: view(ts),
          })),
        },
      };
    }
    case 'someday': {
      const list = d.tasks.filter((t) => visible(t, done) && t.someday).sort(byOrder);
      return { ok: true, data: { view: 'Когда-нибудь', count: list.length, tasks: view(list) } };
    }
    case 'project': {
      const p = d.projects.find((x) => x.id === q.project_id && !x.deleted_at);
      if (!q.project_id) return { ok: false, error: 'Для view = project нужен project_id' };
      if (!p) return { ok: false, error: `Проект не найден: ${q.project_id}` };
      // Как экран проекта: открытые и выполненные, ещё не перенесённые в Журнал (у проекта из Журнала — и перенесённые);
      // порядок групп — приложения.
      const own = d.tasks.filter((t) => t.project_id === p.id && live(t) && (!t.logged_at || !!p.logged_at) && t.status !== 'canceled' && (done || t.status === 'open'));
      const list = orderProjectTasks(own, d.tasks, d.rules, today);
      const s = planSums(d.tasks.filter((t) => t.project_id === p.id), today, addDays(today, 1));
      return {
        ok: true,
        data: {
          view: 'Проект', project: {
            id: p.id, name: p.name, status: p.status === 'open' ? 'в работе' : 'завершён',
            notes: p.notes, notes_version: notesVersion(p.notes), ...projectProps(d, p),
          },
          hours: { today: fmtMin(s.today), tomorrow: fmtMin(s.tomorrow), later: fmtMin(s.later), total: fmtMin(s.total) },
          count: list.length, tasks: view(list),
        },
      };
    }
    case 'area': {
      const a = d.areas.find((x) => x.id === q.area_id && !x.deleted_at);
      if (!q.area_id) return { ok: false, error: 'Для view = area нужен area_id' };
      if (!a) return { ok: false, error: `Область не найдена: ${q.area_id}` };
      const list = d.tasks.filter((t) => visible(t, done) && !t.project_id && t.area_id === a.id).sort(byOrder);
      return { ok: true, data: { view: 'Область — свободные задачи', area: { id: a.id, name: a.name }, count: list.length, tasks: view(list) } };
    }
  }
  return { ok: false, error: `Неизвестный view: ${String((q as { view: unknown }).view)}` };
}

// ───────────── Поиск ─────────────

/** Без учёта регистра и ё/е. */
export const normalize = (s: string) => s.toLocaleLowerCase('ru').replaceAll('ё', 'е');

export function searchTasks(d: Snapshot, query: string, today: string): ReadResult<Record<string, unknown>> {
  const needle = normalize(query.trim());
  if (!needle) return { ok: false, error: 'Пустой запрос' };
  const since = addDays(today, -(SEARCH_DONE_DAYS - 1));
  const hits = d.tasks.filter((t) => live(t) && t.status !== 'canceled'
    && (t.status === 'open' || doneDayMoscow(t.completed_at) >= since)
    && (normalize(t.title).includes(needle) || normalize(t.notes).includes(needle)));
  // Сначала открытые, потом выполненные — свежие выше.
  hits.sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1)
    || (a.status === 'open' ? a.sort_order - b.sort_order : (b.completed_at ?? '').localeCompare(a.completed_at ?? '')));
  const list = hits.slice(0, SEARCH_LIMIT);
  return { ok: true, data: { query, found: hits.length, shown: list.length, truncated: hits.length > list.length, tasks: list.map((t) => taskView(d, t, today)) } };
}

// ───────────── Повторы ─────────────

export function listRepeats(d: Snapshot, today: string) {
  const byTask = new Map<string, RepeatRule>(d.rules.map((r) => [r.task_id, r]));
  const templates = d.tasks.filter((t) => t.is_template && !t.deleted_at && byTask.has(t.id)).sort(byOrder);
  return {
    count: templates.length,
    repeats: templates.map((t) => {
      const r = byTask.get(t.id)!;
      const p: Project | undefined = t.project_id ? d.projects.find((x) => x.id === t.project_id) : undefined;
      const a: Area | undefined = !p && t.area_id ? d.areas.find((x) => x.id === t.area_id) : undefined;
      const sk = skillOf(d, t);
      const open = d.tasks.filter((c) => c.repeat_template_id === t.id && c.status === 'open' && !c.deleted_at && !c.logged_at);
      return {
        id: t.id, title: t.title, notes: t.notes, notes_version: notesVersion(t.notes), project: ref(p), area: ref(a), evening: t.when_evening, priority: t.is_priority,
        rule: describe(r), kind: r.kind, every: r.every, unit: r.unit, weekdays: r.weekdays, month_day: r.month_day,
        next_date: r.next_date, next_label: r.next_date ? dayLabel(r.next_date, today) : (r.kind === 'after_completion' ? 'после выполнения текущей копии' : 'нет'),
        end_date: r.end_date, habit: r.is_habit, estimate: est(t.estimate_min),
        skill: t.no_skill ? 'без навыка' : sk.skill ? (sk.inherited ? `из проекта: ${sk.skill.name}` : sk.skill.name) : null,
        open_copy: open.length > 0, open_copy_ids: open.map((c) => c.id),
      };
    }),
  };
}
