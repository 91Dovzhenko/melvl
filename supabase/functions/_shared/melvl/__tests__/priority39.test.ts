// 39_ТЗ, раздел 7, пример о: приоритетные задачи в MCP. Выдуманные данные, сегодня — пн 28 дек. 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planBatch, type Plan, type Write } from '../apply.ts';
import { SERVER_INSTRUCTIONS } from '../constants.ts';
import { listRepeats, listTasks, taskView } from '../read.ts';
import type { RepeatRule, Snapshot, Task } from '../types.ts';
import { at, ids, project, snapshot, task } from './fixtures.ts';

const NOW = new Date('2026-12-28T09:00:00Z');
const T = '2026-12-28', N = '2026-12-29';
const plan = (snap: Snapshot, ...ops: unknown[]) => planBatch(snap, ops, { now: NOW, newId: ids() });
const okPlan = (p: Plan) => { assert.ok(p.ok, p.ok ? '' : JSON.stringify(p.errors, null, 1)); return p as Extract<Plan, { ok: true }>; };
const errText = (p: Plan) => { assert.equal(p.ok, false, 'ожидалась ошибка'); return (p as Extract<Plan, { ok: false }>).errors.map((e) => e.message).join(' | '); };
const changes = (w: Write) => (w.kind === 'update' ? w.changes : w.kind === 'insert' ? w.row : {});
const P = { is_priority: true }, E = { when_evening: true };

/** Таблица из раздела 7. */
const day = () => snapshot({
  projects: [project('course', 'Курс'), project('site', 'Сайт', { sort_order: 2 })],
  tasks: [
    task('reviews', 'Собрать отзывы', { project_id: 'site', when_date: T, estimate_min: 30, sort_order: 1, today_order: 1 }),
    task('hosting', 'Оплатить хостинг', { project_id: 'site', when_date: T, estimate_min: 15, sort_order: 2, today_order: 4, ...P }),
    task('plan', 'Написать план урока', { project_id: 'course', when_date: T, estimate_min: 45, sort_order: 2, today_order: 3, ...P }),
    task('video', 'Снять ролик', { project_id: 'course', when_date: T, spring_date: T, estimate_min: 90, sort_order: 1, today_order: 2, ...P }),
    task('photo', 'Разобрать фото', { when_date: T, estimate_min: 60, today_order: 5, ...E }),
  ],
});
type Today = { count: number; tasks: { id: string; priority: boolean }[]; sums: { left: string; planned: string; priority_left: string | null } };
const today = (s: Snapshot, include_done = false) => { const r = listTasks(s, { view: 'today', include_done }, T); assert.ok(r.ok); return r.data as Today; };

test('о) «Сегодня»: пружина → приоритетные → остальное → вечер; сумма приоритетных 2:30, сумма дня 4:00', () => {
  const r = today(day());
  assert.deepEqual(r.tasks.map((t) => t.id), ['video', 'plan', 'hosting', 'reviews', 'photo']);
  assert.deepEqual(r.tasks.map((t) => t.priority), [true, true, true, false, false]);
  assert.equal(r.count, 5);
  assert.deepEqual([r.sums.priority_left, r.sums.left], ['2:30', '4:00']);
});

test('сумма приоритетных: выполненная не входит, просроченная входит, без оценок — null', () => {
  const s = day();
  Object.assign(s.tasks.find((t) => t.id === 'hosting')!, { status: 'completed', completed_at: at(T) });
  assert.equal(today(s).sums.priority_left, '2:15');
  assert.deepEqual([today(s, true).sums.priority_left, today(s, true).tasks.map((t) => t.id)], ['2:15', ['video', 'plan', 'hosting', 'reviews', 'photo']]);
  s.tasks.push(task('old', 'Просроченная', { when_date: '2026-12-20', estimate_min: 5, ...P }), task('next', 'Завтрашняя', { when_date: N, estimate_min: 50, ...P }));
  assert.equal(today(s).sums.priority_left, '2:20');
  for (const t of s.tasks) if (t.is_priority) t.estimate_min = null;
  assert.equal(today(s).sums.priority_left, null);
});

test('порядок проекта и «Планов» от приоритета не меняется', () => {
  const list = (p: boolean) => {
    const s = snapshot({ projects: [project('pr', 'Курс')], tasks: ['a', 'b', 'c'].map((id, i) => task(id, id, { project_id: 'pr', when_date: N, sort_order: i, today_order: i, is_priority: p && id === 'c' })) });
    const pr = listTasks(s, { view: 'project', project_id: 'pr' }, T), pl = listTasks(s, { view: 'plans' }, T);
    assert.ok(pr.ok && pl.ok);
    return [(pr.data.tasks as Task[]).map((t) => t.id), (pl.data.days as { tasks: Task[] }[])[0].tasks.map((t) => t.id)];
  };
  assert.deepEqual(list(true), list(false));
});

test('о) create_task: приоритетная; вместе с вечером — ошибка', () => {
  const p = okPlan(plan(snapshot(), { op: 'create_task', title: 'Снять тизер', when: 'today', estimate: '0:30', priority: true }));
  assert.deepEqual(p.preview, ['1. Задача „Снять тизер“ → Входящие · сегодня · 0:30 · приоритетная']);
  assert.equal(changes(p.writes[0]).is_priority, true);
  assert.match(errText(plan(snapshot(), { op: 'create_task', title: 'Х', when: 'evening', priority: true })), /задача либо приоритетная, либо вечерняя/);
  const off = okPlan(plan(snapshot(), { op: 'create_task', title: 'Х', when: 'evening', priority: false }));
  assert.doesNotMatch(off.preview[0], /приоритет/);
  for (const priority of ['да', 1, null]) assert.match(errText(plan(snapshot(), { op: 'create_task', title: 'Х', priority })), /priority: true или false/);
});

test('о) update_task: поставить, снять, вечерняя, на вечер, без изменений', () => {
  const s = day();
  const one = (o: object) => { const p = okPlan(plan(s, { op: 'update_task', ...o })); return { line: p.preview[0], writes: p.writes.map(changes) }; };
  assert.deepEqual(one({ task: 'reviews', priority: true }), { line: '1. Изменить задачу „Собрать отзывы“: приоритетная', writes: [{ is_priority: true }] });
  assert.deepEqual(one({ task: 'plan', priority: false }), { line: '1. Изменить задачу „Написать план урока“: приоритет снят', writes: [{ is_priority: false }] });
  assert.deepEqual(one({ task: 'photo', priority: true }), { line: '1. Изменить задачу „Разобрать фото“: приоритетная · станет дневной', writes: [{ is_priority: true, when_evening: false }] });
  const eve = one({ task: 'plan', when: 'evening' });
  assert.equal(eve.line, '1. Изменить задачу „Написать план урока“: когда → сегодня вечером · приоритет снимается');
  assert.equal(eve.writes[0].is_priority, false);
  assert.match(one({ task: 'video', when: 'evening' }).line, /приоритет снимается · пружина снимается$/);
  for (const o of [{ task: 'plan', priority: true }, { task: 'reviews', priority: false }]) {
    const r = one(o);
    assert.match(r.line, /: без изменений$/);
    assert.deepEqual(r.writes, []);
  }
  assert.deepEqual(one({ task: 'plan', priority: true, title: 'План' }), { line: '1. Изменить задачу „Написать план урока“: название → „План“', writes: [{ title: 'План' }] });
  // Перенос, «Когда-нибудь» и снятая пружина приоритета не касаются.
  for (const when of ['tomorrow', 'someday', null]) assert.doesNotMatch(one({ task: 'plan', when }).line, /приоритет/);
  const cl = okPlan(plan(s, { op: 'clear_spring', task: 'video' }));
  assert.deepEqual(changes(cl.writes[0]), { spring_date: null });
});

test('о) ошибки: вечер вместе с приоритетом, выполненная, отменённая, шаблон', () => {
  const s = snapshot({ tasks: [
    task('a', 'Обычная', { when_date: T }), task('c', 'Готово', { when_date: T, status: 'completed', completed_at: at(T) }),
    task('x', 'Не нужно', { status: 'canceled', completed_at: at(T) }), task('t', 'Зарядка', { is_template: true }),
  ] });
  assert.match(errText(plan(s, { op: 'update_task', task: 'a', when: 'evening', priority: true })), /задача либо приоритетная, либо вечерняя/);
  assert.match(errText(plan(s, { op: 'update_task', task: 'c', priority: true })), /уже выполнена: приоритет/);
  assert.match(errText(plan(s, { op: 'update_task', task: 'x', priority: true })), /отменена: приоритет/);
  assert.match(errText(plan(s, { op: 'update_task', task: 't', priority: true })), /меняет update_repeat/);
});

test('операции пакета видят правило «либо — либо», как после триггера', () => {
  const s = day();
  const p = okPlan(plan(s, { op: 'update_task', task: 'photo', priority: true }, { op: 'update_task', task: 'photo', when: 'evening' }, { op: 'update_task', task: 'photo', priority: false }));
  assert.match(p.preview[0], /станет дневной/);
  assert.match(p.preview[1], /приоритет снимается/);
  assert.match(p.preview[2], /без изменений/);
  const n = okPlan(plan(s, { op: 'create_task', title: 'Новая', when: 'today', ref: 'n' }, { op: 'update_task', task: 'n', priority: true }, { op: 'set_spring', task: 'n' }));
  assert.match(n.preview[2], /вместо „Снять ролик“/);
  assert.doesNotMatch(n.preview[2], /приоритет/);
});

const rule: RepeatRule = { task_id: 'tpl', kind: 'daily', every: 1, unit: null, weekdays: null, month_day: null, anchor_date: T, next_date: N, end_date: null, is_habit: false };
const rep = (tpl: Partial<Task>, copy: Partial<Task> = tpl) => snapshot({ rules: [rule], tasks: [
  task('tpl', 'Зарисовка', { is_template: true, ...tpl }), task('c', 'Зарисовка', { when_date: T, repeat_template_id: 'tpl', repeat_date: T, ...copy }),
] });
const upd = (s: Snapshot, o: object) => { const p = okPlan(plan(s, { op: 'update_repeat', task: 'tpl', ...o })); return { line: p.preview[0].replace('1. Изменить повтор „Зарисовка“: ', ''), writes: p.writes.map((w) => [w.kind === 'update' && w.id, changes(w)]) }; };

test('update_repeat: шаблон и открытая копия; open_copy: false; без изменений', () => {
  assert.deepEqual(upd(rep({}), { priority: true }), { line: 'приоритетная, новые копии — тоже · открытая копия на 28 дек. тоже меняется', writes: [['tpl', P], ['c', P]] });
  assert.deepEqual(upd(rep(P), { priority: false }), { line: 'приоритет снят, новые копии — обычные · открытая копия на 28 дек. тоже меняется', writes: [['tpl', { is_priority: false }], ['c', { is_priority: false }]] });
  assert.deepEqual(upd(rep({}), { priority: true, open_copy: false }).writes, [['tpl', P]]);
  assert.deepEqual(upd(rep(P), { priority: true }), { line: 'без изменений', writes: [] });
  // В копии приоритет сняли руками — остаётся снятым и после правок шаблона.
  assert.deepEqual(upd(rep(P, {}), { title: 'Скетч' }).writes, [['tpl', { title: 'Скетч' }], ['c', { title: 'Скетч' }]]);
  assert.equal(listRepeats(rep(P), T).repeats[0].priority, true);
});

test('update_repeat и «Вечером»: либо — либо у шаблона; выбор, сделанный в копии руками, не трогаем', () => {
  assert.match(errText(plan(rep({}), { op: 'update_repeat', task: 'tpl', evening: true, priority: true })), /либо приоритетная, либо вечерняя/);
  const day2 = { is_priority: true, when_evening: false }, eve = { when_evening: true, is_priority: false };
  const a = upd(rep(E), { priority: true });
  assert.match(a.line, /^приоритетная, новые копии — тоже · станет дневной · открытая копия/);
  assert.deepEqual(a.writes, [['tpl', day2], ['c', day2]]);
  const b = upd(rep(P), { evening: true });
  assert.match(b.line, /^приоритет снимается · новые копии — «Вечером» · открытая копия/);
  assert.deepEqual(b.writes, [['tpl', eve], ['c', eve]]);
  assert.deepEqual(upd(rep({}, E), { priority: true }), { line: 'приоритетная, новые копии — тоже · открытую копию на 28 дек. не трогаю: там вечер', writes: [['tpl', P]] });
  assert.deepEqual(upd(rep({}, P), { evening: true, title: 'Скетч' }), {
    line: 'название → „Скетч“ · новые копии — «Вечером» · открытая копия на 28 дек. тоже меняется, кроме «Вечером»: там приоритет',
    writes: [['tpl', { title: 'Скетч', when_evening: true }], ['c', { title: 'Скетч' }]],
  });
});

test('чтение: priority у задачи; инструкция — что такое приоритетная и кто выбирает', () => {
  const s = day();
  assert.equal(taskView(s, s.tasks[0], T).priority, false);
  assert.match(SERVER_INSTRUCTIONS, /без которой день не закрыт/);
  assert.match(SERVER_INSTRUCTIONS, /Не то же, что пружина/);
  assert.match(SERVER_INSTRUCTIONS, /какие сделать приоритетными, но выбирает пользователь/);
});
