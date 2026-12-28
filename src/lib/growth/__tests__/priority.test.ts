// Приоритетные задачи (39_ТЗ, раздел 7, примеры а–н). Сегодня — пн 28 дек. 2026. Данные выдуманные.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canBePriority, keepPriority, prioritySum, prioritySwap } from '../../../../supabase/functions/_shared/melvl/priority.ts';
import { isSpring, keepSpring } from '../../../../supabase/functions/_shared/melvl/spring.ts';
import { simulateSetRepeat } from '../../../../supabase/functions/_shared/melvl/apply.ts';
import type { Task } from '../../types.ts';
import { orderProjectTasks, splitProjectPriority, todayGroups } from '../../views.ts';
import { patchFields } from '../../draft.ts';
import { slotUnderSpring } from '../../reorder.ts';
import { at, project, task } from './fixtures.ts';

const T = '2026-12-28';

/** Правка так же, как в хранилище: приоритет, потом пружина; back — то, что запишет шаг отмены. */
function edit(t: Task, input: Partial<Task>) {
  const changes = keepSpring(t, keepPriority(t, input));
  const back = Object.fromEntries(Object.keys(changes).map((k) => [k, t[k as keyof Task]])) as Partial<Task>;
  return { after: { ...t, ...changes }, changes, back, swap: prioritySwap(t, changes) };
}
const undo = (e: ReturnType<typeof edit>) => edit(e.after, e.back).after;

/** Таблица из ТЗ. */
const day = () => ({
  video: task('Снять ролик', { project_id: 'kurs', when_date: T, estimate_min: 90, is_priority: true, spring_date: T }),
  plan: task('Написать план урока', { project_id: 'kurs', when_date: T, estimate_min: 45, is_priority: true }),
  host: task('Оплатить хостинг', { project_id: 'sait', when_date: T, estimate_min: 15, is_priority: true }),
  reviews: task('Собрать отзывы', { project_id: 'sait', when_date: T, estimate_min: 30 }),
  photo: task('Разобрать фото', { when_date: T, estimate_min: 60, when_evening: true }),
});
/** Сумма блока, когда пружина стоит отдельно наверху. */
const blockSum = (d: Record<string, Task>) => prioritySum(Object.values(d).filter((t) => t.is_priority && !isSpring(t, T)));

test('Приоритет · г) вечерней поставили приоритет — дневная, сумма 2:00; отмена — снова вечером и обычная', () => {
  const d = day();
  assert.equal(blockSum(d), 60);
  const e = edit(d.photo, { is_priority: true });
  assert.deepEqual(e.changes, { is_priority: true, when_evening: false });
  assert.equal(e.swap, 'day');
  assert.equal(blockSum({ ...d, photo: e.after }), 120);
  const back = undo(e);
  assert.deepEqual(back, d.photo);
  assert.equal(blockSum({ ...d, photo: back }), 60);
});

test('Приоритет · д) приоритетную перенесли на вечер — приоритет снят, сумма 0:15; отмена — дневная и приоритетная', () => {
  const d = day();
  // Перетаскивание меняет только «вечером»; «Когда» и ⌘S — ещё дату и «Когда-нибудь».
  for (const input of [{ when_evening: true }, { when_date: T, when_evening: true, someday: false }] as Partial<Task>[]) {
    const e = edit(d.plan, input);
    assert.equal(e.after.is_priority, false);
    assert.equal(e.after.when_evening, true);
    assert.equal(e.swap, 'evening');
    assert.equal(blockSum({ ...d, plan: e.after }), 15);
    assert.deepEqual(undo(e), d.plan);
  }
});

test('Приоритет · е) приоритетную пружину перенесли на вечер — сняты обе пометки; отмена возвращает всё', () => {
  const { video } = day();
  const e = edit(video, { when_evening: true });
  assert.deepEqual(e.changes, { when_evening: true, is_priority: false, spring_date: null });
  assert.equal(e.swap, 'evening');
  assert.deepEqual(undo(e), video);
});

test('Приоритет · ж) перенос на 5 янв., потом «Когда-нибудь», без даты — приоритет на месте', () => {
  let t = day().plan;
  for (const c of [{ when_date: '2027-01-05' }, { when_date: null, someday: true }, { someday: false }] as Partial<Task>[]) {
    const e = edit(t, c);
    assert.equal(e.changes, c); // лишнего в базу не пишется
    assert.equal(e.swap, null);
    t = e.after;
    assert.equal(t.is_priority, true);
  }
});

test('Приоритет · с пружиной не связан: сняли одно — другое остаётся', () => {
  const { video } = day();
  const noSpring = edit(video, { spring_date: null }).after;
  assert.deepEqual([noSpring.is_priority, noSpring.spring_date], [true, null]);
  const noPriority = edit(video, { is_priority: false }).after;
  assert.deepEqual([noPriority.is_priority, isSpring(noPriority, T)], [false, true]);
});

test('Приоритет · л) копия повтора берёт приоритет шаблона; снятие у копии шаблон не меняет', () => {
  const st = { tasks: [task('tpl', { when_date: T, is_priority: true })], rules: [] as Parameters<typeof simulateSetRepeat>[0]['rules'] };
  const run = (today: string) => simulateSetRepeat(st, 'tpl', {
    p_task: 'tpl', p_kind: 'daily', p_every: 1, p_unit: null, p_weekdays: null, p_month_day: null, p_start: T, p_end: null, p_today: today, p_habit: false,
  }, at(today));
  const tpl = () => st.tasks.find((t) => t.id === 'tpl')!;
  const copy = (d: string) => st.tasks.find((t) => t.repeat_template_id === 'tpl' && t.repeat_date === d)!;
  run(T);
  assert.deepEqual([tpl().is_template, tpl().is_priority, copy(T).is_priority], [true, true, true]);
  Object.assign(copy(T), edit(copy(T), { is_priority: false }).changes);
  run('2026-12-29');
  assert.deepEqual([tpl().is_priority, copy(T).is_priority, copy('2026-12-29').is_priority], [true, false, true]);
  Object.assign(tpl(), edit(tpl(), { is_priority: false }).changes);
  run('2026-12-30');
  assert.deepEqual([copy('2026-12-29').is_priority, copy('2026-12-30').is_priority], [true, false]);
});

test('Приоритет · новая задача с обоими полями — дневная и приоритетная (как триггер при вставке)', () => {
  const c = keepPriority({}, { title: 'х', is_priority: true, when_evening: true } as Partial<Task>);
  assert.deepEqual([c.is_priority, c.when_evening], [true, false]);
  const only = { when_evening: true };
  assert.equal(keepPriority({}, only), only);
});

test('Приоритет · кому можно: открытой, шаблону и копии повтора; выполненной, отменённой, удалённой — нет', () => {
  for (const o of [{}, { when_date: T }, { someday: true }, { is_template: true }, { repeat_template_id: 'tpl' }] as Partial<Task>[]) {
    assert.equal(canBePriority(task('x', o)), true);
  }
  for (const o of [{ status: 'completed' }, { status: 'canceled' }, { deleted_at: at(T) }] as Partial<Task>[]) {
    assert.equal(canBePriority(task('x', o)), false);
  }
});

test('Приоритет · сумма: только невыполненные; оценок нет — null; оценка 0 — это 0:00', () => {
  const { plan, host } = day();
  assert.equal(prioritySum([plan, { ...host, status: 'completed' }]), 45);
  assert.equal(prioritySum([{ ...plan, status: 'completed' }, { ...host, status: 'completed' }]), null);
  assert.equal(prioritySum([{ ...plan, estimate_min: null }]), null);
  assert.equal(prioritySum([]), null);
  assert.equal(prioritySum([{ ...plan, estimate_min: 0 }]), 0);
});

test('Приоритет · у выполненной и отменённой перенос на вечер плашки не даёт: приоритета не видно; правило в данных то же', () => {
  const { plan } = day();
  for (const status of ['completed', 'canceled'] as const) {
    const t = { ...plan, status, completed_at: at(T) };
    const e = edit(t, { when_evening: true });
    assert.deepEqual(e.changes, { when_evening: true, is_priority: false });
    assert.equal(e.swap, null);
    assert.deepEqual(undo(e), t);
  }
});

/** «Сегодня» из таблицы ТЗ: группы как [ключ, задачи]. */
type Place = 'top' | 'list';
const today = (d: Record<string, Task>, spring: Place, priority: Place, flat = false) => todayGroups({
  areas: [], projects: [project('kurs', { name: 'Курс', sort_order: 1 }), project('sait', { name: 'Сайт', sort_order: 2 })],
  tasks: Object.values(d).map((t, i) => ({ ...t, sort_order: i + 1, today_order: i + 1 })),
} as unknown as Parameters<typeof todayGroups>[0], T, flat, spring, priority);
const view = (groups: ReturnType<typeof today>) => groups.map((g) => [g.key, g.tasks.map((t) => t.id)]);
const blockOf = (groups: ReturnType<typeof today>) => groups.find((g) => g.kind === 'priority')?.tasks ?? [];
const dayTotal = (groups: ReturnType<typeof today>) => groups.flatMap((g) => g.tasks).reduce((s, t) => s + (t.estimate_min ?? 0), 0);

test('Приоритет · а) пружина плашкой, блок из двух задач с суммой 1:00; группы «Курс» нет; сумма дня 4:00', () => {
  const g = today(day(), 'top', 'top');
  assert.deepEqual(view(g), [
    ['spring', ['Снять ролик']], ['priority', ['Написать план урока', 'Оплатить хостинг']], ['sait', ['Собрать отзывы']], ['evening', ['Разобрать фото']],
  ]);
  assert.equal(prioritySum(blockOf(g)), 60);
  assert.equal(dayTotal(g), 240);
  assert.equal(dayTotal(today(day(), 'top', 'list')), 240);
  // «Списком» — тот же блок.
  assert.deepEqual(view(today(day(), 'top', 'top', true)).slice(0, 3), [
    ['spring', ['Снять ролик']], ['priority', ['Написать план урока', 'Оплатить хостинг']], ['flat', ['Собрать отзывы']],
  ]);
});

test('Приоритет · а) пружина наверху — единственная приоритетная: блока нет', () => {
  const d = day();
  const g = today({ video: d.video, reviews: d.reviews }, 'top', 'top');
  assert.deepEqual(view(g), [['spring', ['Снять ролик']], ['sait', ['Собрать отзывы']]]);
});

test('Приоритет · б) пружина в общем списке — первая в блоке при любом порядке, сумма 2:30', () => {
  const { video, ...others } = day();
  for (const d of [day(), { ...others, video }]) {
    const b = blockOf(today(d, 'list', 'top'));
    assert.deepEqual(b.map((t) => t.id), ['Снять ролик', 'Написать план урока', 'Оплатить хостинг']);
    assert.equal(prioritySum(b), 150);
  }
});

test('Приоритет · в) выполненные остаются в блоке: сумма 0:45, потом суммы нет', () => {
  const d = day();
  d.host = { ...d.host, status: 'completed', completed_at: at(T) };
  let b = blockOf(today(d, 'top', 'top'));
  assert.deepEqual(b.map((t) => t.id), ['Написать план урока', 'Оплатить хостинг']);
  assert.equal(prioritySum(b), 45);
  d.plan = { ...d.plan, status: 'completed', completed_at: at(T) };
  b = blockOf(today(d, 'top', 'top'));
  assert.equal(b.length, 2);
  assert.equal(prioritySum(b), null);
});

test('Приоритет · з) в общем списке порядок и группы — как без приоритетов', () => {
  const plain = Object.fromEntries(Object.entries(day()).map(([k, t]) => [k, { ...t, is_priority: false }]));
  for (const spring of ['top', 'list'] as const) for (const flat of [false, true]) {
    assert.deepEqual(view(today(day(), spring, 'list', flat)), view(today(plain, spring, 'list', flat)));
    // Приоритетных нет — «блоком наверху» тоже ничего не меняет.
    assert.deepEqual(view(today(plain, spring, 'top', flat)), view(today(plain, spring, 'list', flat)));
  }
});

test('Приоритет · и) оценок нет — блок есть, суммы нет', () => {
  const d = day();
  d.plan.estimate_min = null; d.host.estimate_min = null;
  const b = blockOf(today(d, 'top', 'top'));
  assert.equal(b.length, 2);
  assert.equal(prioritySum(b), null);
});

test('Приоритет · к) сняли пружину — приоритет остался, задача в блоке, сумма 2:30', () => {
  const d = day();
  d.video = edit(d.video, { spring_date: null }).after;
  const g = today(d, 'top', 'top');
  assert.equal(g[0].kind, 'priority');
  assert.deepEqual(blockOf(g).map((t) => t.id), ['Снять ролик', 'Написать план урока', 'Оплатить хостинг']);
  assert.equal(prioritySum(blockOf(g)), 150);
});

/** Проект из примера «м». */
const projectTasksM = () => [
  task('позже', { project_id: 'p', when_date: '2027-01-04', estimate_min: 45, is_priority: true, sort_order: 1 }),
  task('сегодня', { project_id: 'p', when_date: T, estimate_min: 30, is_priority: true, sort_order: 2 }),
  task('когда-нибудь', { project_id: 'p', someday: true, estimate_min: 15, is_priority: true, sort_order: 3 }),
  task('шаблон', { project_id: 'p', is_template: true, estimate_min: 60, is_priority: true, sort_order: 4 }),
  task('обычная', { project_id: 'p', when_date: T, estimate_min: 20, sort_order: 5 }),
];

test('Приоритет · м) проект блоком: три задачи в порядке проекта, сумма 1:30; шаблон на своём месте', () => {
  const list = orderProjectTasks(projectTasksM(), projectTasksM(), [], T);
  const { block, rest } = splitProjectPriority(list, 'top');
  const ids = (l: Task[]) => l.map((t) => t.id);
  assert.deepEqual(ids(block), ids(list).filter((id) => ['сегодня', 'позже', 'когда-нибудь'].includes(id)));
  assert.deepEqual(ids(block), ['сегодня', 'позже', 'когда-нибудь']);
  assert.equal(prioritySum(block), 90);
  assert.deepEqual(ids(rest), ids(list).filter((id) => id === 'шаблон' || id === 'обычная'));
  assert.deepEqual(splitProjectPriority(list, 'list'), { block: [], rest: list });
  // Приоритетен только шаблон — блока нет.
  assert.deepEqual(splitProjectPriority(list.filter((t) => t.id === 'шаблон'), 'top').block, []);
});

test('Приоритет · перетаскивание: пружина в блоке первая, бросок выше неё встаёт сразу под ней', () => {
  assert.equal(slotUnderSpring(0, false, true), 1);
  assert.equal(slotUnderSpring(2, false, true), 2);
  assert.equal(slotUnderSpring(2, true, false), 0);
  assert.equal(slotUnderSpring(0, false, false), 0);
});

test('Приоритет · н) черновик: приоритет, потом «вечером» — приоритета нет; вечером, потом приоритет — дневная', () => {
  const evening = { when_date: T, when_evening: true, someday: false };
  const a = patchFields(patchFields({ when_date: T }, { is_priority: true }), evening);
  assert.deepEqual([a.is_priority, a.when_evening], [false, true]);
  const b = patchFields(patchFields({}, evening), { is_priority: true });
  assert.deepEqual([b.is_priority, b.when_evening, b.when_date], [true, false, T]);
  // Повторное нажатие снимает; дневной она остаётся.
  const c = patchFields(b, { is_priority: false });
  assert.deepEqual([c.is_priority, c.when_evening], [false, false]);
  // Пружина и приоритет вместе; «вечером» снимает обе.
  const both = patchFields(patchFields({}, { when_date: T, spring_date: T }), { is_priority: true });
  assert.deepEqual([both.is_priority, both.spring_date], [true, T]);
  const none = patchFields(both, evening);
  assert.deepEqual([none.is_priority, none.spring_date, none.when_evening], [false, null, true]);
});
