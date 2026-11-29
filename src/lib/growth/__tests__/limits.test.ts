// Дневной лимит (28_ТЗ, раздел 3). Выдуманные данные, TZ=Europe/Moscow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { areaLoad, isOver, projectLoad } from '../../limits.ts';
import { project, task } from './fixtures.ts';
import type { Area, Task } from '../../types.ts';

const D = '2026-11-14', Y = '2026-11-13', N = '2026-11-15';
const h = (x: number) => Math.round(x * 60);
const t = (id: string, est: number, o: Partial<Task> = {}) => task(id, { project_id: 'p', when_date: D, estimate_min: est, ...o });
const store = (tasks: Task[], limit: number | null = h(6), o: Parameters<typeof project>[1] = {}) =>
  ({ tasks, projects: [project('p', { daily_limit_min: limit, ...o })] });
const P = (tasks: Task[], limit?: number | null, o?: Parameters<typeof project>[1]) => projectLoad(store(tasks, limit, o), 'p', D, N);

test('Лимит · а) 4:00 + 3:30 при лимите 6:00 → 7:30, перебор сегодня', () => {
  assert.deepEqual(P([t('a', h(4)), t('b', h(3.5))]), { today: h(7.5), tomorrow: 0, overToday: true, overTomorrow: false });
});
test('Лимит · б) задачу 3:30 отметили выполненной → 4:00, перебора нет', () => {
  const r = P([t('a', h(4)), t('b', h(3.5), { status: 'completed', completed_at: `${D}T12:00:00+03:00` })]);
  assert.equal(r.today, h(4)); assert.equal(r.overToday, false);
});
test('Лимит · в) ровно 6:00 при лимите 6:00 — не перебор', () => {
  assert.equal(P([t('a', h(6))]).overToday, false);
  assert.equal(isOver(360, 360), false); assert.equal(isOver(361, 360), true);
});
test('Лимит · г) просроченная 2:00 + сегодня 4:30 при лимите 6:00 → 6:30, перебор', () => {
  const r = P([t('a', h(2), { when_date: Y }), t('b', h(4.5))]);
  assert.equal(r.today, h(6.5)); assert.equal(r.overToday, true);
});
test('Лимит · д) завтра 4:45 при лимите 3:00 → перебор завтра, сегодня нет', () => {
  assert.deepEqual(P([t('a', h(4.75), { when_date: N })], h(3)), { today: 0, tomorrow: h(4.75), overToday: false, overTomorrow: true });
});
test('Лимит · е) лимит не задан, сегодня 23:45 → перебора нет', () => {
  const r = P([t('a', h(23.75))], null);
  assert.equal(r.today, h(23.75)); assert.equal(r.overToday, false); assert.equal(r.overTomorrow, false);
  assert.equal(isOver(10_000, undefined), false);
});
test('Лимит · ж) область 5:00: свободная 1:00 + А 2:30 (лимит 3:00) + Б 2:15 → область 5:45, перебор; А — нет', () => {
  const d = {
    areas: [{ id: 'ar', name: 'ar', sort_order: 0, deleted_at: null, daily_limit_min: h(5) } as Area],
    projects: [project('A', { area_id: 'ar', daily_limit_min: h(3) }), project('B', { area_id: 'ar' })],
    tasks: [
      task('free', { area_id: 'ar', when_date: D, estimate_min: h(1) }),
      task('a1', { project_id: 'A', when_date: D, estimate_min: h(2.5) }),
      task('b1', { project_id: 'B', when_date: D, estimate_min: h(2.25) }),
    ],
  };
  const a = areaLoad(d, 'ar', D, N);
  assert.equal(a.today, h(5.75)); assert.equal(a.overToday, true);
  assert.equal(projectLoad(d, 'A', D, N).overToday, false);
  assert.equal(projectLoad(d, 'B', D, N).overToday, false);
});
test('Лимит · з) «Когда-нибудь» с датой и задача без оценки не увеличивают сумму', () => {
  const r = P([t('a', h(5)), t('some', h(3), { someday: true }), t('noest', 0, { estimate_min: null })]);
  assert.equal(r.today, h(5)); assert.equal(r.overToday, false);
});
test('Лимит · и) завершённый проект с открытыми задачами — перебора нет', () => {
  const r = P([t('a', h(8))], h(6), { status: 'completed', completed_at: `${D}T10:00:00+03:00` });
  assert.equal(r.today, h(8)); assert.equal(r.overToday, false);
});
test('Лимит · к) отменённая и удалённая задачи не входят', () => {
  const r = P([t('a', h(5)), t('c', h(3), { status: 'canceled' }), t('del', h(3), { deleted_at: `${D}T10:00:00+03:00` })]);
  assert.equal(r.today, h(5)); assert.equal(r.overToday, false);
});
