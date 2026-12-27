// Пружина дня (37_ТЗ, раздел 7, примеры а–л). Сегодня — пн 28 дек. 2026, завтра — вт 29 дек. Данные выдуманные.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canBeSpring, draftSpring, isSpring, keepSpring, springChanges, springDay, springFields, springOnRestore, springOthers, springTarget } from '../../../../supabase/functions/_shared/melvl/spring.ts';
import { isNewTask } from '../../newTasks.ts';
import { orderAfter, planDays, todayDayTasks, todayGroups, todaySums } from '../../views.ts';
import type { Task } from '../../types.ts';
import { at, project, task } from './fixtures.ts';

const T = '2026-12-28', N = '2026-12-29', Y = '2026-12-27';

/** Назначить так же, как хранилище: у задачи — springChanges, у остальных на этот день пометка снята. */
function assign(tasks: Task[], id: string, day: string): Task[] {
  const off = new Set(springOthers(tasks, id, day).map((t) => t.id));
  return tasks.map((t) => (t.id === id ? { ...t, ...springChanges(t, day) } : off.has(t.id) ? { ...t, spring_date: null } : t));
}
const get = (tasks: Task[], id: string) => tasks.find((t) => t.id === id)!;
const springs = (tasks: Task[], day: string) => tasks.filter((t) => isSpring(t, day)).map((t) => t.id);

test('Пружина · а) дата сегодня или завтра — сразу на этот день', () => {
  assert.equal(springTarget(task('a', { when_date: T }), T), T);
  assert.equal(springTarget(task('a', { when_date: N }), T), N);
  assert.deepEqual(springChanges(task('a', { when_date: T }), T), { spring_date: T });
});

test('Пружина · б) без даты, другая дата, просрочена, «Когда-нибудь» — нужен выбор; «На завтра» ставит дату', () => {
  for (const o of [{}, { when_date: '2027-01-05' }, { when_date: Y }, { someday: true }]) {
    const t = task('b', o);
    assert.equal(springTarget(t, T), null);
    const [after] = assign([t], 'b', N);
    assert.equal(after.when_date, N);
    assert.equal(after.someday, false);
    assert.equal(springDay(after, T), 'tomorrow');
  }
});

test('Пружина · в) «Сегодня вечером» → на сегодня, дневная', () => {
  const t = task('v', { when_date: T, when_evening: true });
  assert.equal(springTarget(t, T), T);
  assert.deepEqual(springChanges(t, T), { when_evening: false, spring_date: T });
});

test('Пружина · г) новая заменяет прежнюю на тот же день; прежняя остаётся обычной с той же датой', () => {
  const start = [task('A', { when_date: T, spring_date: T }), task('B', { when_date: T, when_evening: true }), task('C', { when_date: N, spring_date: N })];
  const after = assign(start, 'B', T);
  assert.deepEqual(springs(after, T), ['B']);
  assert.equal(get(after, 'A').when_date, T);
  assert.deepEqual(springs(after, N), ['C']); // завтрашняя не тронута
});

test('Пружина · д, е) перенос, вечер, «Когда-нибудь», без даты, повтор снимают пометку; правка без даты — нет', () => {
  const t = task('d', { when_date: T, spring_date: T });
  for (const c of [{ when_date: '2026-12-30' }, { when_date: null }, { when_evening: true }, { someday: true }, { is_template: true }] as Partial<Task>[]) {
    assert.deepEqual(keepSpring(t, c), { ...c, spring_date: null });
  }
  assert.equal(keepSpring(task('e', { when_date: N, spring_date: N }), { when_date: T } as Partial<Task>).spring_date, null);
  const title = { title: 'Другое название' };
  assert.equal(keepSpring(t, title), title);
  // Отмена переноса: дата и пометка возвращаются вместе.
  const back = { when_date: T, spring_date: T };
  assert.equal(keepSpring({ ...t, when_date: '2026-12-30', spring_date: null }, back), back);
});

test('Пружина · ж) день прошёл, не сделана — не пружина, просрочена (по той же строке)', () => {
  const t = task('zh', { when_date: T, spring_date: T });
  assert.equal(springDay(t, T), 'today');
  assert.equal(springDay(t, N), null);
  assert.equal(springTarget(t, N), null);
});

test('Пружина · з) назначена накануне — сегодня пружина, без точки «новая»; такая же без пометки — новая', () => {
  const t = task('z', { when_date: N, spring_date: N, when_set_at: at(T) });
  assert.equal(springDay(t, N), 'today');
  assert.equal(isNewTask(t, N, null), false);
  assert.equal(isNewTask({ ...t, spring_date: null }, N, null), true);
});

test('Пружина · и) наверху: своей группы нет, суммы и «1 из 5» те же', () => {
  const day = (id: string, o: Partial<Task> = {}) => task(id, { when_date: T, estimate_min: 30, ...o });
  const plain = [day('1', { status: 'completed', completed_at: at(T) }), day('2'), day('3', { project_id: 'dom' }), day('4', { when_evening: true }), day('5', { project_id: 'kurs' })];
  const tasks = assign(plain, '5', T);
  const d = { tasks, areas: [], projects: [project('kurs'), project('dom')] };
  const keys = (flat: boolean, place?: 'top' | 'list') => todayGroups(d, T, flat, place).map((g) => g.key);
  assert.deepEqual(keys(false, 'top'), ['spring', 'none', 'dom', 'evening']);
  assert.deepEqual(keys(true, 'top'), ['spring', 'flat', 'evening']);
  assert.deepEqual(keys(false, 'list'), ['none', 'kurs', 'dom', 'evening']);
  assert.deepEqual(todayGroups(d, T, false, 'top')[0].tasks.map((t) => t.id), ['5']);
  const sums = todaySums(todayDayTasks(tasks, T));
  assert.deepEqual(sums, todaySums(todayDayTasks(plain, T)));
  assert.deepEqual([sums.left, sums.planned, sums.done, sums.total], [120, 150, 1, 5]);
});

test('Пружина · к) вернули удалённую: на день есть другая — без пометки, нет — снова пружина', () => {
  const A = task('A', { when_date: T, spring_date: T });
  const B = task('B', { when_date: T, spring_date: T });
  assert.equal(springOnRestore([B], A), null);
  assert.equal(springOnRestore([], A), T);
  assert.equal(springOnRestore([{ ...B, status: 'canceled' }], A), T);
});

test('Пружина · л) черновик: сменили дату — пометка снята; сохранение отдельным шагом заменяет прежнюю', () => {
  const draft: Partial<Task> = { when_date: T, spring_date: T };
  assert.equal(keepSpring(draft, { when_date: '2026-12-30' } as Partial<Task>).spring_date, null);
  // Шаг 1 — задача без пометки, шаг 2 — назначение: отмена второго шага оставляет новую задачу.
  const inserted = [task('A', { when_date: T, spring_date: T }), task('new', { when_date: T })];
  assert.deepEqual(springs(inserted, T), ['A']);
  assert.deepEqual(springs(assign(inserted, 'new', T), T), ['new']);
});

test('Пружина · кого можно назначить: открытую и копию повтора; шаблон, выполненную, отменённую, удалённую — нет', () => {
  assert.equal(canBeSpring(task('o')), true);
  assert.equal(canBeSpring(task('c', { repeat_template_id: 'tpl' })), true);
  for (const o of [{ is_template: true }, { status: 'completed' }, { status: 'canceled' }, { deleted_at: at(T) }] as Partial<Task>[]) {
    assert.equal(canBeSpring(task('x', o)), false);
  }
});

test('Пружина · «Планы»: первая в своём дне, порядок остальных и sort_order прежние; новая под ней — сразу под ней', () => {
  const list = [task('p1', { when_date: N, sort_order: 1 }), task('p2', { when_date: N, sort_order: 2 }), task('s', { when_date: N, sort_order: 9, spring_date: N }), task('d', { when_date: '2026-12-30', sort_order: 0.5 })];
  const [day, next] = planDays(list);
  assert.deepEqual(day.list.map((t) => t.id), ['s', 'p1', 'p2']);
  assert.equal(day.list[0].sort_order, 9);
  assert.deepEqual(next.list.map((t) => t.id), ['d']);
  const all = [...day.order, ...next.order];
  const o = orderAfter(all, all[0]);
  assert.ok(o < 1, 'новая встаёт раньше первой обычной');
});

test('Пружина · черновик новой задачи: назначить, снять, сменить дату', () => {
  assert.equal(draftSpring({}, T), null);
  assert.equal(draftSpring({ when_date: T }, T), null);
  assert.equal(draftSpring(springFields(T), T), 'today');
  assert.equal(draftSpring({ someday: true, when_evening: true, ...springFields(N) }, T), 'tomorrow');
  assert.equal(draftSpring({ ...springFields(T), spring_date: null }, T), null);
  assert.equal(draftSpring({ ...springFields(T), when_date: N }, T), null);
  assert.equal(draftSpring({ ...springFields(T), when_evening: true }, T), null);
});
