// Приоритетные задачи (39_ТЗ, раздел 7, примеры г–е, ж, л). Сегодня — пн 28 дек. 2026. Данные выдуманные.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canBePriority, keepPriority, prioritySum, prioritySwap } from '../../../../supabase/functions/_shared/melvl/priority.ts';
import { isSpring, keepSpring } from '../../../../supabase/functions/_shared/melvl/spring.ts';
import { simulateSetRepeat } from '../../../../supabase/functions/_shared/melvl/apply.ts';
import type { Task } from '../../types.ts';
import { at, task } from './fixtures.ts';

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
