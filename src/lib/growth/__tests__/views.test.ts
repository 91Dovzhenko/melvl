import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orderProjectTasks, todayDayTasks, todaySums } from '../../views.ts';
import { at, task } from './fixtures.ts';

const T = '2026-11-14';
const mk = (id: string, created: string, o: Parameters<typeof task>[1] = {}) => task(id, { project_id: 'p', created_at: `2026-11-0${created}T10:00:00Z`, ...o });

test('Порядок в проекте · сегодня (дневные, потом вечер) → без даты → будущее с шаблонами → «Ожидание» → «Когда-нибудь»', () => {
  const list = [
    mk('someday', '1', { someday: true }),
    mk('wait', '1', { is_template: true }),                       // открыта копия → «Ожидание»
    mk('tplFuture', '2', { is_template: true }),                  // следующая копия 16 нояб.
    mk('fut20', '1', { when_date: '2026-11-20' }),
    mk('fut16', '3', { when_date: '2026-11-16' }),
    mk('nodate2', '5'), mk('nodate1', '2'),
    mk('eve', '1', { when_date: T, when_evening: true }),
    mk('overdue', '4', { when_date: '2026-11-10' }),              // просроченная — вместе с «Сегодня»
    mk('day', '2', { when_date: T }),
  ];
  const copy = task('copy', { repeat_template_id: 'wait', when_date: T, status: 'open' });
  const rules = [{ task_id: 'wait', next_date: '2026-11-15' }, { task_id: 'tplFuture', next_date: '2026-11-16' }];
  // На одну дату (16 нояб.) — по созданию: шаблон создан 2-го, задача 3-го.
  assert.deepEqual(orderProjectTasks(list, [...list, copy], rules, T).map((t) => t.id),
    ['day', 'overdue', 'eve', 'nodate1', 'nodate2', 'tplFuture', 'fut16', 'fut20', 'wait', 'someday']);
});

// ── Суммы «Сегодня» по набору «день» (26_задача). Выдуманные задачи, TZ=Europe/Moscow.
{
  const D = '2026-11-14', Y = '2026-11-13', N = '2026-11-15';
  const sums = (tasks: ReturnType<typeof task>[], today = D) => {
    const s = todaySums(todayDayTasks(tasks, today));
    return [s.left, s.planned, s.done, s.total];
  };
  const day = (id: string, o: Parameters<typeof task>[1] = {}) => task(id, { when_date: D, estimate_min: 60, ...o });
  const doneNow = { status: 'completed' as const, completed_at: at(D, '12:00') };
  const logged = { ...doneNow, logged_at: at(D, '12:05') };
  const a = [day('t1', doneNow), day('t2'), day('t3')];
  const b = [day('t1', logged), day('t2'), day('t3')];

  test('Суммы дня · а) одна из трёх выполнена, не в Журнале → 2:00 · 3:00 · 1 из 3', () => {
    assert.deepEqual(sums(a), [120, 180, 1, 3]);
  });
  test('Суммы дня · б) выполненная перенесена в Журнал → те же цифры', () => {
    assert.deepEqual(sums(b), [120, 180, 1, 3]);
  });
  test('Суммы дня · в) невыполненная перенесена на завтра → 1:00 · 2:00 · 1 из 2', () => {
    assert.deepEqual(sums([day('t1', logged), day('t2'), day('t3', { when_date: N })]), [60, 120, 1, 2]);
  });
  test('Суммы дня · г) задача без даты выполнена сегодня и в Журнале → не входит', () => {
    assert.deepEqual(sums([...b, task('inbox', { estimate_min: 30, ...logged })]), [120, 180, 1, 3]);
    assert.deepEqual(sums([...b, day('future', { when_date: N, estimate_min: 30, ...logged })]), [120, 180, 1, 3]);
  });
  test('Суммы дня · д) просроченная, закрытая сегодня и в Журнале → входит: 2:00 · 3:45 · 2 из 4', () => {
    assert.deepEqual(sums([...b, day('over', { when_date: Y, estimate_min: 45, ...logged })]), [120, 225, 2, 4]);
  });
  test('Суммы дня · е) выполнена вчера и в Журнале → не входит', () => {
    const y = day('y', { when_date: Y, status: 'completed', completed_at: at(Y, '18:00'), logged_at: at(Y, '18:05') });
    assert.deepEqual(sums([...b, y]), [120, 180, 1, 3]);
  });
  test('Суммы дня · ж) выполнена в 23:50 по Москве, сегодня — следующий день → не входит', () => {
    const late = day('late', { when_date: Y, status: 'completed', completed_at: '2026-11-13T20:50:00Z', logged_at: at(D, '00:10') });
    assert.deepEqual(sums([...b, late]), [120, 180, 1, 3]);
  });
  test('Суммы дня · з) отменённая и удалённая (даже выполненная сегодня) → не входят', () => {
    const extra = [
      day('cancel', { status: 'canceled', completed_at: at(D, '11:00') }),
      day('delOpen', { deleted_at: at(D, '11:00') }),
      day('delDone', { ...logged, deleted_at: at(D, '13:00') }),
      day('tpl', { ...logged, is_template: true }),
    ];
    assert.deepEqual(sums([...b, ...extra]), [120, 180, 1, 3]);
  });
  test('Суммы дня · и) всё выполнено и в Журнале → набор не пуст, 0:00 · 3:00 · 3 из 3', () => {
    const all = [day('t1', logged), day('t2', logged), day('t3', logged)];
    assert.equal(todayDayTasks(all, D).length, 3);
    assert.deepEqual(sums(all), [0, 180, 3, 3]);
    assert.equal(todaySums(todayDayTasks(all, D)).pct, 1);
  });
}
