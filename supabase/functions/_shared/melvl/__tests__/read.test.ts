// Инструменты чтения без сети (30_ТЗ, 2.2). Выдуманные данные, сегодня — пн 30 нояб. 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listRepeats, listTasks, normalize, overview, searchTasks, type ReadResult } from '../read.ts';
import { SERVER_INSTRUCTIONS } from '../constants.ts';
import { notesVersion } from '../notes.ts';
import { area, at, project, skill, snapshot, task, TODAY } from './fixtures.ts';

const ok = <T,>(r: ReadResult<T>) => {
  assert.ok(r.ok, r.ok ? '' : r.error);
  return (r as { data: T }).data as Record<string, any>;
};
const titles = (d: Record<string, any>) => (d.tasks as { title: string }[]).map((t) => t.title);

const data = () => snapshot({
  areas: [area('a-work', 'Работа', { sort_order: 1, daily_limit_min: 360 }), area('a-home', 'Дом', { sort_order: 2 })],
  projects: [
    project('p-site', 'Сайт', { area_id: 'a-work', sort_order: 1, default_skill_id: 's-code', notes: 'х'.repeat(400), daily_limit_min: 120 }),
    project('p-loose', 'Без области', { sort_order: 1 }),
    project('p-done', 'Закрытый', { area_id: 'a-work', status: 'completed', completed_at: at('2026-11-20') }),
    project('p-del', 'Удалённый', { deleted_at: at('2026-11-01') }),
  ],
  skills: [skill('s-code', 'Код'), skill('s-old', 'Скрытый', { active: false }), skill('s-write', 'Тексты', { branch: 'profession' })],
  tasks: [
    task('t1', 'Свёрстать шапку', { project_id: 'p-site', when_date: TODAY, estimate_min: 60, sort_order: 2 }),
    task('t2', 'Просроченное письмо', { area_id: 'a-work', when_date: '2026-11-27', estimate_min: 15, sort_order: 1 }),
    task('t3', 'Вечернее чтение', { when_date: TODAY, when_evening: true, estimate_min: 30, today_order: 5 }),
    task('t4', 'Свободная сегодня', { when_date: TODAY, sort_order: 9 }),
    task('t5', 'Подумать', { project_id: 'p-loose', when_date: TODAY, estimate_min: 20, sort_order: 1 }),
    task('t6', 'Сделано утром', { project_id: 'p-site', when_date: TODAY, estimate_min: 45, status: 'completed', completed_at: at(TODAY, '09:00'), logged_at: at(TODAY, '09:00') }),
    task('t7', 'Входящая', { sort_order: 3 }),
    task('t8', 'Входящая с ЁЛКОЙ', { sort_order: 1, notes: 'купить ёлку' }),
    task('t9', 'Завтрашняя', { project_id: 'p-site', when_date: '2026-12-01', estimate_min: 30 }),
    task('t10', 'Через месяц', { when_date: '2026-12-30' }),
    task('t11', 'Мечта', { someday: true }),
    task('t12', 'Удалённая', { when_date: TODAY, deleted_at: at('2026-11-29') }),
    task('t13', 'Отменённая', { when_date: TODAY, status: 'canceled', completed_at: at('2026-11-29') }),
    task('tpl', 'Стакан воды', { is_template: true, area_id: 'a-home', estimate_min: 5 }),
    task('c1', 'Стакан воды', { area_id: 'a-home', when_date: TODAY, repeat_template_id: 'tpl', repeat_date: TODAY, is_habit: true }),
    task('old', 'Ёлка 2025', { status: 'completed', completed_at: at('2026-06-01') }),
    task('t14', 'Своя задача области', { area_id: 'a-home', sort_order: 4, skill_id: 's-write' }),
  ],
  rules: [{ task_id: 'tpl', kind: 'daily', every: 1, unit: null, weekdays: null, month_day: null, anchor_date: '2026-11-01', next_date: '2026-12-01', end_date: null, is_habit: true }],
});

test('Обзор: дата и день недели, открытые проекты в порядке меню, активные навыки, счётчики', () => {
  const o = overview(data(), TODAY);
  assert.equal(o.today, TODAY);
  assert.equal(o.weekday, 'понедельник');
  assert.deepEqual(o.projects.map((p) => p.name), ['Без области', 'Сайт']);
  const site = o.projects[1];
  assert.equal(site.notes.length, 301);
  assert.deepEqual(site.default_skill, { id: 's-code', name: 'Код' });
  assert.equal(site.daily_limit, '2:00');
  assert.deepEqual(site.hours, { today: '1:00', tomorrow: '0:30', total: '1:30' });
  assert.equal(site.open_tasks, 2);
  assert.deepEqual(o.skills.map((s) => s.name), ['Код', 'Тексты']);
  assert.deepEqual(o.areas[0], { id: 'a-work', name: 'Работа', daily_limit: '6:00' });
  assert.equal(o.inbox_count, 2);
  assert.equal(o.today_count, 6);
  assert.match(o.logbook_mode, /^вручную/);
});

test('«Сегодня»: порядок как в приложении, вечер в конце, просроченные помечены, шаблоны и удалённые не видны; суммы как в шапке', () => {
  const d = ok(listTasks(data(), { view: 'today' }, TODAY));
  assert.deepEqual(titles(d), ['Свободная сегодня', 'Подумать', 'Свёрстать шапку', 'Просроченное письмо', 'Стакан воды', 'Вечернее чтение']);
  assert.equal(d.overdue, 1);
  const late = d.tasks.find((t: any) => t.title === 'Просроченное письмо');
  assert.deepEqual(late.when, { kind: 'date', date: '2026-11-27', label: 'пт 27 нояб.', overdue: true, since: 'пт 27 нояб.' });
  assert.equal(d.tasks.at(-1).when.label, 'вечером');
  // left — открытые: 1:00 + 0:15 + 0:30 + 0:20 = 2:05; planned — с выполненным утром (0:45) = 2:50.
  assert.deepEqual(d.sums, { left: '2:05', planned: '2:50', done_tasks: 1, total_tasks: 7, priority_left: null });
  const copy = d.tasks.find((t: any) => t.title === 'Стакан воды');
  assert.deepEqual(copy.repeat, { template_id: 'tpl', template_title: 'Стакан воды', habit: true });
  const withDone = ok(listTasks(data(), { view: 'today', include_done: true }, TODAY));
  assert.ok(titles(withDone).includes('Сделано утром'));
});

test('Навык в ответе: свой · из проекта · без навыка', () => {
  const d = ok(listTasks(data(), { view: 'project', project_id: 'p-site' }, TODAY));
  assert.deepEqual(d.tasks[0].skill, { mode: 'project', name: 'из проекта: Код', id: 's-code' });
  const a = ok(listTasks(data(), { view: 'area', area_id: 'a-home' }, TODAY));
  assert.deepEqual(titles(a), ['Стакан воды', 'Своя задача области']);
  assert.deepEqual(a.tasks[1].skill, { mode: 'own', name: 'Тексты', id: 's-write' });
});

test('Входящие, Когда-нибудь, Планы (по умолчанию 14 дней с завтра), проект с часами', () => {
  assert.deepEqual(titles(ok(listTasks(data(), { view: 'inbox' }, TODAY))), ['Входящая с ЁЛКОЙ', 'Входящая']);
  assert.deepEqual(titles(ok(listTasks(data(), { view: 'someday' }, TODAY))), ['Мечта']);
  const plans = ok(listTasks(data(), { view: 'plans' }, TODAY));
  assert.equal(plans.from, '2026-12-01');
  assert.equal(plans.to, '2026-12-14');
  assert.deepEqual(plans.days.map((x: any) => [x.label, x.planned, x.tasks.length]), [['завтра', '0:30', 1]]);
  const far = ok(listTasks(data(), { view: 'plans', to: '2026-12-31' }, TODAY));
  assert.equal(far.count, 2);
  const p = ok(listTasks(data(), { view: 'project', project_id: 'p-site' }, TODAY));
  assert.deepEqual(titles(p), ['Свёрстать шапку', 'Завтрашняя']);
  assert.equal(p.hours.today, '1:00');
  assert.equal(listTasks(data(), { view: 'project', project_id: 'p-del' }, TODAY).ok, false);
  assert.equal(listTasks(data(), { view: 'project' }, TODAY).ok, false);
});

test('Поиск: без регистра и ё/е, по заметке, выполненные — только за 92 дня', () => {
  assert.equal(normalize('ЁЛКА'), 'елка');
  const r = ok(searchTasks(data(), 'елк', TODAY));
  assert.deepEqual(titles(r), ['Входящая с ЁЛКОЙ']);
  const n = ok(searchTasks(data(), 'стакан', TODAY));
  assert.deepEqual(titles(n), ['Стакан воды']); // шаблон не находится, копия — да
  assert.equal(searchTasks(data(), '  ', TODAY).ok, false);
});

test('Повторы: правило словами, следующая дата, привычка, навык', () => {
  const r = listRepeats(data(), TODAY);
  assert.equal(r.count, 1);
  assert.deepEqual(
    { ...r.repeats[0] },
    { id: 'tpl', title: 'Стакан воды', project: null, area: { id: 'a-home', name: 'Дом' }, notes: '', notes_version: notesVersion(''), evening: false, priority: false,
      rule: 'Каждый день', kind: 'daily', every: 1, unit: null, weekdays: null, month_day: null, next_date: '2026-12-01',
      next_label: 'завтра', end_date: null, habit: true, estimate: '0:05', skill: null, open_copy: true, open_copy_ids: ['c1'] },
  );
});

test('Инструкция сервера: правило dry_run и дополнение про inbox и when: null', () => {
  assert.match(SERVER_INSTRUCTIONS, /dry_run: true/);
  assert.match(SERVER_INSTRUCTIONS, /только после явного «да»/);
  assert.match(SERVER_INSTRUCTIONS, /inbox: true не снимает дату — если задачу нужно именно во «Входящие», добавь when: null/);
  // 35_ТЗ, раздел 5.
  assert.match(SERVER_INSTRUCTIONS, /ответ неоднозначный .* уточни, какой вариант/);
  assert.match(SERVER_INSTRUCTIONS, /только если пользователь попросил переписать/);
  assert.match(SERVER_INSTRUCTIONS, /включить — set_repeat, изменить — update_repeat/);
  assert.match(SERVER_INSTRUCTIONS, /спроси, отметить их выполненными или отменёнными/);
});
