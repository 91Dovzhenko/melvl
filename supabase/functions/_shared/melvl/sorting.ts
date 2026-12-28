// Списки, в которых Claude меняет порядок (40_ТЗ): группы для расчёта и группы, как на экране. Чистые функции, без сети.
// Сами правила порядка — order.ts, состав списков и группы — views.ts (те же, что у приложения).
import { dayLabel, fmtMin } from './dates.ts';
import { hasTies, permute, placeAt, slotUnderSpring, type OrderChange } from './order.ts';
import { isSpring } from './spring.ts';
import type { Project, Snapshot, Task } from './types.ts';
import {
  byOrder, isInbox, isListed, orderProjectTasks, planDays, PROJECT_GROUP_LABEL, projectGroupMaps, projectGroupOf, splitProjectPriority, todayGroups,
} from './views.ts';

export type SortView = 'inbox' | 'today' | 'plans' | 'project';
export const SORT_VIEWS: SortView[] = ['inbox', 'today', 'plans', 'project'];
/** Список: project — для view = project, date — один день «Планов». */
export type ListOf = { view: SortView; project?: Project; date?: string };
type OrderKey = 'sort_order' | 'today_order';
/** pinned — первой стоит пружина: это правило показа, выше неё не поставить. */
export type SortGroup = { label: string; kind: 'plain' | 'priority'; key: OrderKey; tasks: Task[]; pinned: boolean };
type State = Pick<Snapshot, 'tasks' | 'projects' | 'areas' | 'rules' | 'today_view' | 'priority_place' | 'spring_place'>;

const live = <T extends { deleted_at: string | null }>(list: T[]) => list.filter((x) => !x.deleted_at);
const group = (label: string, key: OrderKey, tasks: Task[], extra: Partial<SortGroup> = {}): SortGroup => ({ label, key, tasks, kind: 'plain', pinned: false, ...extra });
const by = <K>(list: Task[], key: (t: Task) => K) => {
  const m = new Map<K, Task[]>();
  for (const t of list) m.set(key(t), [...(m.get(key(t)) ?? []), t]);
  return [...m.values()];
};
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** «По проектам» ли сейчас «Сегодня». */
export const byProjects = (st: State, q: ListOf) => q.view === 'today' && st.today_view !== 'list';

/**
 * Группы списка. screen: true — как на экране: с блоком «Приоритет» и пружиной наверху.
 * screen: false — вся группа целиком в порядке своего поля: так она сортируется (40_ТЗ, раздел 2).
 */
function groupsOf(st: State, q: ListOf, today: string, screen: boolean): SortGroup[] {
  const spring = screen ? st.spring_place : 'list', priority = screen ? st.priority_place : 'list';
  switch (q.view) {
    case 'inbox':
      return [group('', 'sort_order', st.tasks.filter((t) => isListed(t) && isInbox(t)).sort(byOrder))];
    case 'plans': {
      const list = st.tasks.filter((t) => isListed(t) && !t.someday && t.when_date !== null && t.when_date > today && (!q.date || t.when_date === q.date))
        .sort((a, b) => (a.when_date! < b.when_date! ? -1 : a.when_date! > b.when_date! ? 1 : a.sort_order - b.sort_order));
      const label = (day: string) => upper(dayLabel(day, today));
      if (!screen) return by(list, (t) => t.when_date!).map((d) => group(label(d[0].when_date!), 'sort_order', d));
      return planDays(list).map((d) => group(label(d.key), 'sort_order', d.list, { pinned: isSpring(d.list[0], d.key) }));
    }
    case 'project': {
      const { next, openCopy } = projectGroupMaps(st.tasks, st.rules);
      const own = st.tasks.filter((t) => t.project_id === q.project!.id && !t.deleted_at && !t.logged_at && t.status !== 'canceled');
      const list = orderProjectTasks(own, st.tasks, st.rules, today);
      const term = (t: Task) => projectGroupOf(t, next, openCopy, today);
      const label = (t: Task) => {
        const g = term(t);
        if (g.key.startsWith('date:')) return upper(dayLabel(g.date, today));
        return PROJECT_GROUP_LABEL[g.key] + (g.key === 'wait' && g.date < '9999' ? `, ${dayLabel(g.date, today)}` : '');
      };
      // Внутри группы — одна дата: у «Ожидания» дата идёт раньше ручного порядка.
      const terms = (part: Task[]) => by(part, (t) => `${term(t).key}|${term(t).date}`);
      const { block, rest } = splitProjectPriority(list, screen ? q.project!.priority_place : 'list');
      return [
        ...terms(block).map((ts) => group(`Приоритет, ${label(ts[0]).toLowerCase()}`, 'sort_order', ts, { kind: 'priority' })),
        ...terms(rest).map((ts) => group(label(ts[0]), 'sort_order', ts)),
      ];
    }
    case 'today': {
      const flat = !byProjects(st, q);
      const d = { tasks: st.tasks, projects: live(st.projects), areas: live(st.areas) };
      const out = todayGroups(d, today, flat, spring, priority).flatMap((g): SortGroup[] => {
        if (g.kind === 'spring') return [group('Пружина', 'today_order', g.tasks, { pinned: true })];
        if (g.kind === 'priority') return [group('Приоритет', 'today_order', g.tasks, { kind: 'priority', pinned: isSpring(g.tasks[0], today) })];
        if (g.kind === 'evening') return [group('Вечером', 'today_order', g.tasks)];
        if (flat) return [group('Дневные', 'today_order', g.tasks)];
        if (g.kind !== 'none') return [group((g.project ?? g.area)!.name, 'sort_order', g.tasks)];
        // Под «без проекта» стоят и задачи проектов, которых нет в меню: у каждого проекта порядок свой.
        return by(g.tasks, (t) => t.project_id).map((ts) => group(d.projects.find((p) => p.id === ts[0].project_id)?.name ?? 'Без проекта', 'sort_order', ts));
      });
      // Общий порядок дня: на экране «По проектам» его не видно, но он тоже сортируется.
      if (!screen && !flat) out.push(...todayGroups(d, today, true).filter((g) => g.kind !== 'evening').map((g) => group('', 'today_order', g.tasks)));
      return out;
    }
  }
}

/** Копии повтора, которые создаст этот же пакет, в списках не участвуют: настоящего id у них ещё нет. */
const real = (gs: SortGroup[], skip: (t: Task) => boolean) =>
  gs.map((g) => ({ ...g, pinned: g.pinned && !skip(g.tasks[0]), tasks: g.tasks.filter((t) => !skip(t)) })).filter((g) => g.tasks.length);

export const sortGroups = (st: State, q: ListOf, today: string, skip: (t: Task) => boolean) => real(groupsOf(st, q, today, false), skip);
export const screenGroups = (st: State, q: ListOf, today: string, skip: (t: Task) => boolean) => real(groupsOf(st, q, today, true), skip);

const ordered = (g: SortGroup, tasks = g.tasks) => tasks.map((t) => ({ id: t.id, order: t[g.key], fixed: t.status !== 'open' }));

/** Изменения порядка: по одной записи на задачу, в ней — оба поля, если меняются оба. */
export type OrderFields = Map<string, Partial<Pick<Task, OrderKey>>>;
const collect = (m: OrderFields, key: OrderKey, list: OrderChange[]) => { for (const c of list) m.set(c.id, { ...m.get(c.id), [key]: c.order }); };

/** Отсортировать каждую группу: arrange получает её открытые задачи в текущем порядке. */
export function sortAll(groups: SortGroup[], arrange: (open: Task[]) => Task[]): OrderFields {
  const out: OrderFields = new Map();
  for (const g of groups) collect(out, g.key, permute(ordered(g), arrange(g.tasks.filter((t) => t.status === 'open')).map((t) => t.id)));
  return out;
}

/** Поставить задачу на место index среди остальных задач её группы на экране — как перетаскиванием. Уже там — ничего не меняется. */
export function moveIn(g: SortGroup, t: Task, index: number): OrderFields {
  const out: OrderFields = new Map();
  const others = g.tasks.filter((x) => x !== t);
  const at = slotUnderSpring(index, false, g.pinned);
  const top = g.pinned ? 1 : 0;
  if (g.tasks.indexOf(t) === at && !hasTies(ordered(g, g.tasks.slice(top)))) return out;
  collect(out, g.key, placeAt(ordered(g, others.slice(top)), at - top, t.id, t[g.key]).filter((c) => c.id !== t.id || c.order !== t[g.key]));
  return out;
}

const taskLine = (t: Task) => t.title + (t.estimate_min === null ? ' — без оценки' : ` ${fmtMin(t.estimate_min)}`) + (t.status === 'open' ? '' : ' (выполнена)');

/** Новый порядок строками: только группы, где он поменялся. */
export function changedGroups(before: SortGroup[], after: SortGroup[]): string[] {
  const seq = (g: SortGroup) => g.tasks.map((t) => t.id).join();
  const was = new Set(before.map(seq));
  return after.filter((g) => !was.has(seq(g))).map((g) => (g.label ? `${g.label}: ` : '') + g.tasks.map((t, i) => `${i + 1}) ${taskLine(t)}`).join(' · '));
}

/**
 * Порядок до сортировки — списками id для обратных sort_tasks (40_ТЗ, 3.5): первый — для самого списка,
 * дальше — проекты, где порядок внутри проекта и в блоке «Приоритет» был разный: одним списком его не вернуть.
 */
export function undoOrders(st: State, q: ListOf, today: string, skip: (t: Task) => boolean): { list: ListOf; order: string[] }[] {
  const openIds = (ts: Task[]) => ts.filter((t) => t.status === 'open').map((t) => t.id);
  const groups = sortGroups(st, q, today, skip);
  if (!byProjects(st, q)) return [{ list: q, order: groups.flatMap((g) => openIds(g.tasks)) }];
  const block = openIds(screenGroups(st, q, today, skip).filter((g) => g.kind === 'priority').flatMap((g) =>
    // Пружина первой в блоке — правило показа; здесь — её настоящее место.
    [...g.tasks].sort((a, b) => a.today_order - b.today_order || a.sort_order - b.sort_order)));
  const inBlock = new Set(block);
  const extra: { list: ListOf; order: string[] }[] = [];
  const chains = groups.filter((g) => g.label).map((g) => {
    const own = openIds(g.tasks);
    const mine = block.filter((id) => own.includes(id));
    let k = 0;
    const chain = own.map((id) => (inBlock.has(id) ? mine[k++] : id));
    const project = st.projects.find((p) => p.id === g.tasks[0].project_id);
    if (project && g.key === 'sort_order' && chain.join() !== own.join()) {
      const list: ListOf = { view: 'project', project };
      extra.push({ list, order: sortGroups(st, list, today, skip).flatMap((x) => openIds(x.tasks)) });
    }
    return chain;
  });
  // Слить: порядок блока главный, внутри группы — порядок группы.
  const order: string[] = [];
  for (const id of block) {
    const chain = chains.find((c) => c.includes(id))!;
    order.push(...chain.splice(0, chain.indexOf(id) + 1));
  }
  order.push(...chains.flat());
  return [{ list: q, order }, ...extra];
}

