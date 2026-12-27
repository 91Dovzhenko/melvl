// 37_ТЗ, раздел 7, примеры м–н: пружина дня в MCP. Выдуманные данные, сегодня — пн 28 дек. 2026, завтра — вт 29 дек.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planBatch, type Plan, type Write } from '../apply.ts';
import { applyBatch, type Db } from '../execute.ts';
import { SERVER_INSTRUCTIONS } from '../constants.ts';
import { listTasks, overview, taskView } from '../read.ts';
import { isSpring, keepSpring } from '../spring.ts';
import type { RepeatRule, Snapshot, Task } from '../types.ts';
import { at, ids, project, snapshot, task } from './fixtures.ts';

const NOW = new Date('2026-12-28T09:00:00Z');
const T = '2026-12-28', N = '2026-12-29', Y = '2026-12-27';
const plan = (snap: Snapshot, ...ops: unknown[]) => planBatch(snap, ops, { now: NOW, newId: ids() });
const okPlan = (p: Plan) => { assert.ok(p.ok, p.ok ? '' : JSON.stringify(p.errors, null, 1)); return p as Extract<Plan, { ok: true }>; };
const errText = (p: Plan) => { assert.equal(p.ok, false, 'ожидалась ошибка'); return (p as Extract<Plan, { ok: false }>).errors.map((e) => e.message).join(' | '); };
const changes = (w: Write) => (w.kind === 'update' ? w.changes : {});
const spring = (day: string) => ({ when_date: day, spring_date: day });

/** База с триггером tasks_spring: пометка держится за дату, новая снимает прежнюю. */
function fakeDb(tasks: Task[]): Db {
  const trigger = (row: Task) => {
    Object.assign(row, keepSpring(row, {}));
    if (row.spring_date) for (const x of tasks) if (x.id !== row.id && x.spring_date === row.spring_date) x.spring_date = null;
  };
  return {
    insert: async (_t, row) => { const r = { ...row } as Task; tasks.push(r); trigger(r); return {}; },
    update: async (_t, id, ch) => { const r = tasks.find((x) => x.id === id); if (!r) return { error: 'нет строки' }; Object.assign(r, ch); trigger(r); return {}; },
    readNotes: async () => ({ notes: '' }), rpc: async () => ({}), markCopiesSeen: async () => ({}),
  };
}

test('м) без даты и без day — ошибка; day: tomorrow — предпросмотр с датой и заменой', () => {
  const s = snapshot({ tasks: [task('a', 'Снять ролик'), task('b', 'Смонтировать тизер', spring(N))] });
  assert.match(errText(plan(s, { op: 'set_spring', task: 'a' })), /укажите day: today или tomorrow/);
  const p = okPlan(plan(s, { op: 'set_spring', task: 'a', day: 'tomorrow' }));
  assert.deepEqual(p.preview, ['1. Пружина на завтра, вт 29 дек.: „Снять ролик“ · когда → завтра · вместо „Смонтировать тизер“']);
  assert.deepEqual(p.writes, [{ op: 1, kind: 'update', table: 'tasks', id: 'a',
    changes: { when_date: N, when_evening: false, someday: false, spring_date: N, when_set_at: NOW.toISOString() } }]);
  assert.match(errText(plan(s, { op: 'set_spring', task: 'a', day: 'послезавтра' })), /day: today или tomorrow/);
});

test('м) create_task с ref и set_spring на него в одном пакете', async () => {
  const tasks: Task[] = [];
  const r = await applyBatch(snapshot(), [{ op: 'create_task', title: 'Написать план', when: 'today', ref: 'n' }, { op: 'set_spring', task: 'n' }], false, { now: NOW, newId: ids() }, fakeDb(tasks));
  assert.equal(r.kind === 'applied' && r.status, 'completed');
  assert.equal(isSpring(tasks[0], T), true);
});

test('м) выполненная, отменённая и шаблон — ошибка с объяснением', () => {
  const s = snapshot({ tasks: [
    task('c', 'Готово', { when_date: T, status: 'completed', completed_at: at(T) }), task('x', 'Не нужно', { when_date: T, status: 'canceled', completed_at: at(T) }),
    task('t', 'Зарядка', { is_template: true }), task('sc', 'Готовая пружина', { ...spring(T), status: 'completed', completed_at: at(T) }),
  ] });
  for (const op of ['set_spring', 'clear_spring']) {
    assert.match(errText(plan(s, { op, task: 'c' })), /уже выполнена/);
    assert.match(errText(plan(s, { op, task: 'x' })), /отменена/);
    assert.match(errText(plan(s, { op, task: 't' })), /шаблон повтора/);
  }
  assert.match(errText(plan(s, { op: 'clear_spring', task: 'sc' })), /уже выполнена/);
});

test('set_spring: день задачи, просрочена, «Когда-нибудь», вечерняя, перенос с сегодня, повторно', () => {
  const s = snapshot({ tasks: [
    task('n', 'Завтрашняя', { when_date: N }), task('y', 'Просроченная', { when_date: Y }), task('s', 'Когда-нибудь', { someday: true }),
    task('e', 'Вечерняя', { when_date: T, when_evening: true }),
  ] });
  assert.equal(changes(okPlan(plan(s, { op: 'set_spring', task: 'n' })).writes[0]).spring_date, N);
  for (const id of ['y', 's']) {
    assert.match(errText(plan(s, { op: 'set_spring', task: id })), /укажите day/);
    assert.match(okPlan(plan(s, { op: 'set_spring', task: id, day: 'today' })).preview[0], /когда → сегодня/);
  }
  const e = okPlan(plan(s, { op: 'set_spring', task: 'e' }));
  assert.match(e.preview[0], /^1\. Пружина на сегодня, пн 28 дек\.: „Вечерняя“ · станет дневной$/);
  assert.equal('when_set_at' in changes(e.writes[0]), false);
  const s2 = snapshot({ tasks: [task('p', 'Пружина', spring(T))] });
  assert.match(okPlan(plan(s2, { op: 'set_spring', task: 'p', day: 'tomorrow' })).preview[0], /когда → завтра · на сегодня пружины не останется/);
  const same = okPlan(plan(s2, { op: 'set_spring', task: 'p' }));
  assert.match(same.preview[0], /уже назначена, без изменений/);
  assert.equal(same.writes.length, 0);
});

test('clear_spring: снимает только пометку; не пружина и вчерашняя — ошибка', () => {
  const s = snapshot({ tasks: [task('p', 'Пружина', spring(T)), task('a', 'Обычная', { when_date: T }), task('y', 'Вчерашняя', spring(Y))] });
  assert.deepEqual(changes(okPlan(plan(s, { op: 'clear_spring', task: 'p' })).writes[0]), { spring_date: null });
  for (const id of ['a', 'y']) assert.match(errText(plan(s, { op: 'clear_spring', task: id })), /не пружина/);
  assert.match(errText(plan(s, { op: 'clear_spring', task: 'p' }, { op: 'clear_spring', task: 'p' })), /не пружина/);
});

test('н) два set_spring на один день — в базе остаётся последняя', async () => {
  const tasks = [task('a', 'Первая', { when_date: T }), task('b', 'Вторая', { when_date: T }), task('old', 'Прежняя', spring(T))];
  const ops = [{ op: 'set_spring', task: 'a' }, { op: 'set_spring', task: 'b' }];
  const p = okPlan(plan(snapshot({ tasks }), ...ops));
  assert.match(p.preview[0], /вместо „Прежняя“$/);
  assert.match(p.preview[1], /вместо „Первая“$/);
  await applyBatch(snapshot({ tasks: tasks.map((t) => ({ ...t })) }), ops, false, { now: NOW, newId: ids() }, fakeDb(tasks));
  assert.deepEqual(tasks.filter((t) => t.spring_date).map((t) => t.id), ['b']);
});

test('перенос, вечер, повтор и правка копии: «пружина снимается»; прочие правки — нет', () => {
  const s = snapshot({ tasks: [task('p', 'Пружина', spring(T))] });
  for (const when of ['tomorrow', 'evening', 'someday', null]) assert.match(okPlan(plan(s, { op: 'update_task', task: 'p', when })).preview[0], /пружина снимается/);
  for (const f of [{ when: 'today' }, { title: 'Иначе' }]) assert.doesNotMatch(okPlan(plan(s, { op: 'update_task', task: 'p', ...f })).preview[0], /пружина/);
  assert.match(okPlan(plan(s, { op: 'set_repeat', task: 'p', kind: 'daily' })).preview[0], /пружина снимается/);
  assert.match(errText(plan(s, { op: 'update_task', task: 'p', when: 'tomorrow' }, { op: 'clear_spring', task: 'p' })), /не пружина/);
  const rule: RepeatRule = { task_id: 'tpl', kind: 'daily', every: 1, unit: null, weekdays: null, month_day: null, anchor_date: T, next_date: N, end_date: null, is_habit: false };
  const r = snapshot({ rules: [rule], tasks: [task('tpl', 'Зарисовка', { is_template: true }), task('c', 'Зарисовка', { ...spring(T), repeat_template_id: 'tpl', repeat_date: T })] });
  assert.match(okPlan(plan(r, { op: 'update_repeat', task: 'tpl', evening: true })).preview[0], /пружина с неё снимается/);
  assert.equal(okPlan(plan(r, { op: 'set_spring', task: 'c' })).writes.length, 0);
});

test('чтение: spring у задачи, в обзоре; первая в «Сегодня» и в «Планах», без повторов', () => {
  const s = snapshot({ projects: [project('pr', 'Курс')], tasks: [
    task('a', 'Без проекта', { when_date: T }), task('p', 'Пружина', { ...spring(T), project_id: 'pr', sort_order: 9 }), task('e', 'Вечер', { when_date: T, when_evening: true }),
    task('n1', 'Завтра 1', { when_date: N, today_order: 1 }), task('n2', 'Завтрашняя пружина', { ...spring(N), today_order: 5 }), task('y', 'Вчерашняя', spring(Y)),
  ] });
  const list = (view: 'today' | 'plans') => { const r = listTasks(s, { view }, T); assert.ok(r.ok); return r.data as { tasks: { id: string }[]; days: { tasks: { id: string }[] }[]; count: number }; };
  assert.deepEqual(list('today').tasks.map((t) => t.id), ['p', 'a', 'y', 'e']);
  assert.equal(list('today').count, 4);
  assert.deepEqual(list('plans').days[0].tasks.map((t) => t.id), ['n2', 'n1']);
  assert.deepEqual(['p', 'n2', 'y', 'a'].map((id) => taskView(s, s.tasks.find((t) => t.id === id)!, T).spring), ['today', 'tomorrow', null, null]);
  assert.deepEqual(overview(s, T).spring, { today: { id: 'p', title: 'Пружина', status: 'в работе' }, tomorrow: { id: 'n2', title: 'Завтрашняя пружина', status: 'в работе' } });
  assert.deepEqual(overview(snapshot(), T).spring, { today: null, tomorrow: null });
});

test('инструкция: что такое пружина, выбирает пользователь, не напоминать', () => {
  assert.match(SERVER_INSTRUCTIONS, /одна задача на день, с которой он начинается/);
  assert.match(SERVER_INSTRUCTIONS, /выбирает пользователь\. Не назначена — это нормально, не напоминай/);
});
