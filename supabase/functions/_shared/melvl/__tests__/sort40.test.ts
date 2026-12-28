// 40_ТЗ, раздел 7: сортировка и перестановка задач через Claude, примеры а–с. Выдуманные данные, сегодня — пн 28 дек. 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planBatch, type Plan } from '../apply.ts';
import { SERVER_INSTRUCTIONS } from '../constants.ts';
import { applyBatch, type ApplyResult, type Db } from '../execute.ts';
import { permute } from '../order.ts';
import { listTasks } from '../read.ts';
import type { Snapshot, Task } from '../types.ts';
import { at, ids, project, snapshot, task } from './fixtures.ts';

const NOW = new Date('2026-12-28T09:00:00Z');
const T = '2026-12-28', D29 = '2026-12-29', D30 = '2026-12-30';
const ctx = () => ({ now: NOW, newId: ids() });
type Ok = Extract<Plan, { ok: true }>;
const plan = (s: Snapshot, ...ops: unknown[]): Ok => {
  const p = planBatch(s, ops, ctx());
  assert.ok(p.ok, p.ok ? '' : JSON.stringify(p.errors, null, 1));
  return p;
};
const errText = (s: Snapshot, ...ops: unknown[]) => {
  const p = planBatch(s, ops, ctx());
  assert.equal(p.ok, false, 'ожидалась ошибка');
  return (p as Extract<Plan, { ok: false }>).errors.map((e) => e.message).join(' | ');
};
/** Снимок после записи пакета. */
const after = (s: Snapshot, p: Ok): Snapshot => {
  const tasks = s.tasks.map((t) => ({ ...t }));
  for (const w of p.writes) if (w.kind === 'update' && w.table === 'tasks') Object.assign(tasks.find((t) => t.id === w.id)!, w.changes);
  return { ...s, tasks };
};
const apply = (s: Snapshot, ...ops: unknown[]) => after(s, plan(s, ...ops));
const seq = (s: Snapshot, key: 'sort_order' | 'today_order', f: (t: Task) => boolean = () => true) =>
  s.tasks.filter(f).sort((a, b) => a[key] - b[key]).map((t) => t.id).join(' ');
const of = (p: string) => (t: Task) => t.project_id === p;
const patch = (s: Snapshot, id: string, c: Partial<Task>): Snapshot => ({ ...s, tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...c } : t)) });

/** Таблица из раздела 7. */
const base = (o: Partial<Snapshot> = {}) => {
  const row = (id: string, title: string, project_id: string, estimate_min: number | null, today_order: number, sort_order: number) =>
    task(id, title, { project_id, estimate_min, today_order, sort_order, when_date: T });
  return snapshot({
    projects: [project('course', 'Курс'), project('site', 'Сайт', { sort_order: 2 })],
    tasks: [
      row('A', 'Написать план урока', 'course', 45, 1, 1), row('B', 'Снять ролик', 'course', 90, 2, 2), row('C', 'Проверить звук', 'course', 10, 3, 3),
      row('D', 'Оплатить хостинг', 'site', 15, 4, 1), row('E', 'Собрать отзывы', 'site', null, 5, 2), row('F', 'Обновить обложку', 'site', 5, 6, 3),
    ],
    ...o,
  });
};
const flat = () => base({ today_view: 'list' });
const EST = { op: 'sort_tasks', view: 'today', by: 'estimate' };
const order = (...o: string[]) => ({ op: 'sort_tasks', view: 'today', order: o });

test('а) «Списком» по оценке: F C D A B E, sort_order не тронут', () => {
  const p = plan(flat(), EST), s = after(flat(), p);
  assert.equal(seq(s, 'today_order'), 'F C D A B E');
  for (const w of p.writes) assert.ok(w.kind === 'update' && !('sort_order' in w.changes));
  assert.match(p.preview[0], /^1\. Сортировка «Сегодня»: по оценке, от коротких к длинным\n {3}Дневные: 1\) Обновить обложку 0:05 · 2\) Проверить звук 0:10 .* · 6\) Собрать отзывы — без оценки$/);
});

test('б) desc: B A D C F E — без оценки всё равно последняя', () => {
  assert.equal(seq(apply(flat(), { ...EST, desc: true }), 'today_order'), 'B A D C F E');
});

test('в) «По проектам»: оба проекта и общий порядок; одна запись на задачу', () => {
  const p = plan(base(), EST), s = after(base(), p);
  assert.equal(seq(s, 'sort_order', of('course')), 'C A B');
  assert.equal(seq(s, 'sort_order', of('site')), 'F D E');
  assert.equal(seq(s, 'today_order'), 'F C D A B E');
  const w = p.writes.map((x) => (x.kind === 'update' ? x.id : ''));
  assert.equal(new Set(w).size, w.length);
  assert.match(p.preview[0], /Порядок меняется и в самих проектах\. Общий порядок на день виден в «Списком»\.$/);
});

test('г) приоритетные A и D, блок наверху: D A · C B · F E', () => {
  const s = patch(patch(base(), 'A', { is_priority: true }), 'D', { is_priority: true });
  const p = plan(s, EST);
  assert.equal(p.preview[0], `1. Сортировка «Сегодня»: по оценке, от коротких к длинным
   Приоритет: 1) Оплатить хостинг 0:15 · 2) Написать план урока 0:45
   Курс: 1) Проверить звук 0:10 · 2) Снять ролик 1:30
   Сайт: 1) Обновить обложку 0:05 · 2) Собрать отзывы — без оценки
   Порядок меняется и в самих проектах. Общий порядок на день виден в «Списком».`);
});

test('д) выполненная D остаётся четвёртой: F C A D B E', () => {
  const p = plan(patch(flat(), 'D', { status: 'completed', completed_at: at(T) }), EST);
  assert.equal(seq(after(flat(), p), 'today_order'), 'F C A D B E');
  assert.match(p.preview[0], /4\) Оплатить хостинг 0:15 \(выполнена\)/);
});

test('е) order [F, A]: F A B C D E, остальные названы в предпросмотре', () => {
  const p = plan(flat(), order('F', 'A'));
  assert.equal(seq(after(flat(), p), 'today_order'), 'F A B C D E');
  assert.match(p.preview[0], /Не названы, остаются ниже: „Снять ролик“, „Проверить звук“, „Оплатить хостинг“, „Собрать отзывы“/);
});

test('ж) совпадения 5, 5, 7 → Y Z X со значениями 5, 6, 7; у Y записи нет', () => {
  const s = snapshot({ tasks: [task('X', 'Икс', { sort_order: 5, estimate_min: 30 }), task('Y', 'Игрек', { sort_order: 5, estimate_min: 10 }), task('Z', 'Зет', { sort_order: 7, estimate_min: 20 })] });
  const p = plan(s, { op: 'sort_tasks', view: 'inbox', by: 'estimate' });
  assert.deepEqual(after(s, p).tasks.map((t) => [t.id, t.sort_order]), [['X', 7], ['Y', 5], ['Z', 6]]);
  assert.ok(!p.writes.some((w) => w.kind === 'update' && w.id === 'Y'));
});

test('ж2) порядок уже такой, но номера совпадают: номера закрепляются, об этом сказано; второй раз — без записей', () => {
  const s = snapshot({ tasks: [task('X', 'Икс', { sort_order: 5, estimate_min: 10 }), task('Y', 'Игрек', { sort_order: 5, estimate_min: 20 })] });
  const op = { op: 'sort_tasks', view: 'inbox', by: 'estimate' };
  const p = plan(s, op);
  assert.equal(p.writes.length, 1);
  assert.match(p.preview[0], /порядок тот же, но у части задач совпадают номера/);
  assert.deepEqual(p.undo, []);
  assert.equal(plan(after(s, p), op).writes.length, 0);
});

test('з) повтор «а» — порядок не меняется, 0 записей', () => {
  for (const s of [flat(), base()]) {
    const p = plan(apply(s, EST), EST);
    assert.equal(p.writes.length, 0);
    assert.equal(p.preview[0], '1. Сортировка «Сегодня»: по оценке, от коротких к длинным · порядок не меняется');
  }
});

test('ж3) правка 1: «По проектам», поменялись только номера — в предпросмотре одна строка, без фразы о проектах', () => {
  const s = snapshot({ projects: [project('site', 'Сайт')], tasks: [
    task('X', 'Обновить обложку', { project_id: 'site', when_date: T, sort_order: 5, today_order: 1, estimate_min: 5 }),
    task('Y', 'Проверить звук', { project_id: 'site', when_date: T, sort_order: 5, today_order: 2, estimate_min: 9 })] });
  const p = plan(s, EST);
  assert.equal(p.writes.length, 1);
  assert.equal(p.preview[0], '1. Сортировка «Сегодня»: по оценке, от коротких к длинным · порядок тот же, но у части задач совпадают номера — закрепляю его');
  // Общий порядок поменялся, в проекте — только номера: о проектах — ни слова.
  s.tasks.push(task('G', 'Полить цветы', { when_date: T, today_order: 9, estimate_min: 1 }));
  const g = plan(s, EST);
  assert.equal(g.preview[0], '1. Сортировка «Сегодня»: по оценке, от коротких к длинным\n   На экране ничего не меняется, общий порядок виден в «Списком».');
});

/** Проект: две на сегодня, две без даты, шаблон на 5 янв. и задача на тот же день. */
const mixed = () => {
  const t = (id: string, estimate_min: number, sort_order: number, extra: Partial<Task> = {}) => task(id, `Дело ${id}`, { project_id: 'site', estimate_min, sort_order, ...extra });
  return snapshot({
    projects: [project('site', 'Сайт')],
    tasks: [t('t1', 60, 1, { when_date: T }), t('n1', 40, 2), t('t2', 10, 3, { when_date: T }), t('n2', 5, 4), t('d1', 50, 5, { when_date: '2027-01-05' }), t('tpl', 20, 6, { is_template: true })],
    rules: [{ task_id: 'tpl', kind: 'weekly', every: 1, unit: null, weekdays: [2], month_day: null, anchor_date: T, next_date: '2027-01-05', end_date: null, is_habit: false }],
  });
};

test('и) проект: каждая группа срока отдельно, шаблон — вместе со своим днём', () => {
  const p = plan(mixed(), { op: 'sort_tasks', view: 'project', project: 'site', by: 'estimate' }), s = after(mixed(), p);
  assert.equal(seq(s, 'sort_order'), 't2 n2 t1 n1 tpl d1');
  assert.equal(p.preview[0], `1. Сортировка проекта „Сайт“: по оценке, от коротких к длинным
   Сегодня: 1) Дело t2 0:10 · 2) Дело t1 1:00
   Без даты: 1) Дело n2 0:05 · 2) Дело n1 0:40
   Вт 5 янв.: 1) Дело tpl 0:20 · 2) Дело d1 0:50`);
  for (const w of p.writes) assert.ok(w.kind === 'update' && Object.keys(w.changes).join() === 'sort_order');
});

const plans = () => snapshot({
  tasks: [
    task('a', 'Анкета', { when_date: D29, estimate_min: 30, sort_order: 1, today_order: 9 }), task('b', 'Билеты', { when_date: D29, estimate_min: 20, sort_order: 2, today_order: 8 }),
    task('s', 'Сценарий', { when_date: D29, spring_date: D29, estimate_min: 90, sort_order: 3, today_order: 7 }),
    task('c', 'Счёт', { when_date: D30, estimate_min: 30, sort_order: 4, today_order: 6 }), task('d', 'Договор', { when_date: D30, estimate_min: 5, sort_order: 5, today_order: 5 }),
  ],
});
const planRead = (s: Snapshot) => { const r = listTasks(s, { view: 'plans' }, T); assert.ok(r.ok); return (r.data.days as { tasks: { id: string }[] }[]).map((d) => d.tasks.map((t) => t.id).join(' ')); };

test('к) «Планы»: каждый день сам по себе, пружина первая; с date — только этот день', () => {
  const all = { op: 'sort_tasks', view: 'plans', by: 'estimate' };
  assert.deepEqual(planRead(apply(plans(), all)), ['s b a', 'd c']);
  assert.deepEqual(planRead(apply(plans(), { ...all, date: D30 })), ['s a b', 'd c']);
  assert.match(errText(plans(), { ...all, date: T }), /не в будущем/);
  assert.match(errText(flat(), { ...EST, date: D30 }), /только для view: plans/);
});

test('л) move_task: E первой — одна запись; под пружиной в блоке — второй; саму пружину двигать нельзя', () => {
  const p = plan(flat(), { op: 'move_task', task: 'E', view: 'today', to: 'first' });
  assert.equal(seq(after(flat(), p), 'today_order'), 'E A B C D F');
  assert.equal(p.writes.length, 1);
  let s = { ...flat(), spring_place: 'list' as const };
  for (const id of ['A', 'B', 'E']) s = patch(s, id, { is_priority: true }) as typeof s;
  s = patch(s, 'B', { spring_date: T }) as typeof s; // в блоке: B (пружина) A E
  const m = plan(s, { op: 'move_task', task: 'E', view: 'today', to: 'first' });
  assert.equal(m.preview[0], '1. Передвинуть „Собрать отзывы“ в „Сегодня“: сразу под пружиной „Снять ролик“');
  const r = after(s, m);
  assert.ok(r.tasks.find((t) => t.id === 'E')!.today_order < r.tasks.find((t) => t.id === 'A')!.today_order);
  assert.equal(m.writes.length, 1);
  assert.match(errText(s, { op: 'move_task', task: 'B', view: 'today', to: 'last' }), /закреплена первой/);
  assert.match(plan(s, { op: 'move_task', task: 'E', view: 'today', to: 'last' }).preview[0], /последней в блоке „Приоритет“ · уже стоит там, порядок не меняется/);
});

test('л2) move_task: «По проектам» пишет только sort_order; before / after; ошибки', () => {
  const p = plan(base(), { op: 'move_task', task: 'C', view: 'today', before: 'B' });
  assert.deepEqual(p.writes.map((w) => w.kind === 'update' && [w.id, w.changes]), [['C', { sort_order: 1.5 }]]);
  assert.equal(seq(apply(base(), { op: 'move_task', task: 'A', view: 'today', after: 'B' }), 'sort_order', of('course')), 'B A C');
  assert.equal(seq(apply(mixed(), { op: 'move_task', task: 'n2', view: 'project', project: 'site', to: 'first' }), 'sort_order'), 't1 n2 n1 t2 d1 tpl');
  assert.match(errText(base(), { op: 'move_task', task: 'A', view: 'today' }), /ровно одно из трёх/);
  assert.match(errText(base(), { op: 'move_task', task: 'A', view: 'today', to: 'first', after: 'B' }), /ровно одно из трёх/);
  assert.match(errText(base(), { op: 'move_task', task: 'A', view: 'inbox', to: 'first' }), /нет в списке «Входящие»/);
  assert.match(errText(patch(base(), 'A', { status: 'completed' }), { op: 'move_task', task: 'A', view: 'today', to: 'first' }), /уже выполнена/);
});

test('м) A before D «По проектам» — другая группа', () => {
  assert.match(errText(base(), { op: 'move_task', task: 'A', view: 'today', before: 'D' }), /в другой группе: порядок не меняет дату, проект и приоритет/);
});

test('н) ошибки sort_tasks', () => {
  const s = patch(flat(), 'D', { status: 'completed', completed_at: at(T) });
  s.tasks.push(task('in', 'Чужая'));
  assert.match(errText(s, { ...EST, order: ['A'] }), /ровно одно из двух/);
  assert.match(errText(s, { op: 'sort_tasks', view: 'today' }), /ровно одно из двух/);
  assert.match(errText(s, { ...order('A'), desc: true }), /desc — только вместе с by/);
  assert.match(errText(s, order('A', 'in')), /„Чужая“ нет в списке «Сегодня»/);
  assert.match(errText(s, order('A', 'B', 'A')), /„Написать план урока“ указана дважды/);
  assert.match(errText(s, order('D')), /„Оплатить хостинг“ уже выполнена/);
  assert.match(errText(s, order()), /непустой список/);
  assert.match(errText(s, { op: 'sort_tasks', view: 'plans', by: 'estimate' }), /пуст/);
  assert.match(errText(s, { op: 'sort_tasks', view: 'project', by: 'estimate' }), /нужен id проекта/);
});

test('о) пакет: оценка E → 0:01, потом сортировка — E первая; созданная в пакете — по ref', () => {
  assert.equal(seq(apply(flat(), { op: 'update_task', task: 'E', estimate: '0:01' }, EST), 'today_order'), 'E F C D A B');
  const p = plan(flat(), { op: 'create_task', title: 'Новая', when: 'today', ref: 'n' }, order('n', 'B'));
  assert.match(p.preview[1], /1\) Новая — без оценки · 2\) Снять ролик/);
  // Копия повтора, которую создаст этот же пакет, не участвует: id у неё ещё нет.
  const rep = plan(flat(), { op: 'set_repeat', task: 'A', kind: 'daily' }, EST);
  assert.ok(rep.writes.every((w) => w.kind !== 'update' || !w.id.startsWith('copy:')));
});

test('п) undo возвращает прежний порядок', () => {
  const p = plan(flat(), EST), s = after(flat(), p);
  assert.deepEqual(p.undo.map((u) => u.operation), [order('A', 'B', 'C', 'D', 'E', 'F')]);
  assert.equal(seq(apply(s, ...p.undo.map((u) => u.operation)), 'today_order'), 'A B C D E F');
});

test('п2) undo «По проектам» с блоком: блок и проекты — как были, даже если порядок в них разный', () => {
  let s = base();
  for (const id of ['A', 'C', 'D']) s = patch(s, id, { is_priority: true });
  s = patch(s, 'C', { today_order: 0 }); // в блоке C A D, в проекте A B C
  const block = (x: Snapshot) => seq(x, 'today_order', (t) => t.is_priority);
  for (const op of [EST, { ...EST, desc: true }, order('D', 'B', 'E')]) {
    const p = plan(s, op), back = apply(after(s, p), ...p.undo.map((u) => u.operation));
    assert.equal(block(back), 'C A D');
    assert.equal(seq(back, 'sort_order', of('course')), 'A B C');
    assert.equal(seq(back, 'sort_order', of('site')), 'D E F');
  }
  // Две сортировки в пакете — возвращается порядок до первой; закрытая этим же пакетом в order не попадает.
  const two = plan(flat(), EST, { ...EST, desc: true }, { op: 'complete_task', task: 'B' });
  assert.deepEqual(two.undo.map((u) => u.operation), [order('A', 'C', 'D', 'E', 'F')]);
});

test('р) чтение: «Планы» — по sort_order, «Сегодня» «Списком» — по today_order; настройки вида и created_at в ответе', () => {
  assert.deepEqual(planRead(plans()), ['s a b', 'c d']);
  const read = (s: Snapshot) => { const r = listTasks(s, { view: 'today' }, T); assert.ok(r.ok); return r.data as Record<string, unknown> & { tasks: { id: string; created_at: string }[] }; };
  const mix = (s: Snapshot) => patch(s, 'F', { today_order: 0 });
  assert.equal(read(mix(flat())).tasks.map((t) => t.id).join(' '), 'F A B C D E');
  const p = read(mix(base()));
  assert.equal(p.tasks.map((t) => t.id).join(' '), 'A B C D E F');
  assert.deepEqual([p.today_view, p.priority_place, p.spring_place, p.tasks[0].created_at], ['projects', 'top', 'top', '2026-11-01T10:00:00Z']);
});

test('инструкция: сортировка, уточнить список, «верни как было» — из undo', () => {
  assert.match(SERVER_INSTRUCTIONS, /sort_tasks, передвинуть одну задачу — move_task/);
  assert.match(SERVER_INSTRUCTIONS, /Не назван список — уточни/);
  assert.match(SERVER_INSTRUCTIONS, /«Верни как было».*из undo последнего ответа/);
});

test('с) сбой на второй записи — stopped, partial; повторный вызов доводит порядок до конца', async () => {
  const s = flat();
  let n = 0;
  const db = {
    async update(_t: string, id: string, c: Record<string, unknown>) {
      if (++n === 2) return { error: 'сбой' };
      Object.assign(s.tasks.find((t) => t.id === id)!, c);
      return {};
    },
  } as unknown as Db;
  const run = async () => { const r = await applyBatch(s, [EST], false, ctx(), db); assert.equal(r.kind, 'applied'); return r as Extract<ApplyResult, { kind: 'applied' }>; };
  const bad = await run();
  assert.deepEqual([bad.status, bad.failed!.partial, bad.undo.length], ['stopped', true, 1]);
  assert.equal((await run()).status, 'completed');
  assert.equal(seq(s, 'today_order'), 'F C D A B E');
});

test('на экране ничего не меняется: поменялся только общий порядок', () => {
  const s = base();
  for (const [id, o] of [['C', 1], ['A', 2], ['B', 3], ['F', 1], ['D', 2], ['E', 3]] as const) s.tasks.find((t) => t.id === id)!.sort_order = o;
  const p = plan(s, EST);
  assert.equal(p.preview[0], '1. Сортировка «Сегодня»: по оценке, от коротких к длинным\n   На экране ничего не меняется, общий порядок виден в «Списком».');
  assert.equal(seq(after(s, p), 'today_order'), 'F C D A B E');
});

test('задача проекта, которого нет в меню, и «без проекта» сортируются отдельно', () => {
  const s = base();
  s.projects[1].logged_at = at(T);
  s.tasks.push(task('G', 'Полить цветы', { when_date: T, estimate_min: 20, sort_order: 9, today_order: 7 }), task('H', 'Вынести мусор', { when_date: T, estimate_min: 5, sort_order: 10, today_order: 8 }));
  const r = apply(s, EST);
  assert.equal(seq(r, 'sort_order', of('site')), 'F D E');
  assert.deepEqual(r.tasks.filter((t) => !t.project_id).map((t) => [t.id, t.sort_order]), [['G', 10], ['H', 9]]);
});

test('permute: случайные списки — выполненные на месте, порядок верный, повтор без записей', () => {
  let seed = 7;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  for (let k = 0; k < 5000; k++) {
    const list = Array.from({ length: 1 + rnd(9) }, (_, i) => ({ id: String(i), order: rnd(12), fixed: rnd(4) === 0 })).sort((a, b) => a.order - b.order);
    const next = list.filter((x) => !x.fixed).map((x) => x.id).sort(() => rnd(3) - 1);
    const ch = new Map(permute(list, next).map((c) => [c.id, c.order]));
    const res = list.map((x) => ({ ...x, order: ch.get(x.id) ?? x.order })).sort((a, b) => a.order - b.order);
    list.forEach((x, i) => { if (x.fixed) assert.equal(res[i].id, x.id); });
    assert.deepEqual(res.filter((x) => !x.fixed).map((x) => x.id), next);
    assert.deepEqual(permute(res, next), []);
  }
});
