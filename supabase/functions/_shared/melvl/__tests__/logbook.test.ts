// melvl_logbook без сети (30_ТЗ, 2.2; п. 6 з, и). Выдуманные данные, сегодня — пн 30 нояб. 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { logbookReport, type LogResult } from '../logbook.ts';
import { area, at, project, skill, snapshot, task, TODAY } from './fixtures.ts';

const report = (r: LogResult) => {
  assert.ok(r.ok, r.ok ? '' : r.error);
  return (r as Extract<LogResult, { ok: true }>).report;
};

const data = () => snapshot({
  areas: [area('a-work', 'Работа'), area('a-home', 'Дом')],
  projects: [
    project('p-site', 'Сайт', { area_id: 'a-work', default_skill_id: 's-code' }),
    project('p-old', 'Отчёт за квартал', { area_id: 'a-work', status: 'completed', completed_at: at('2026-11-25'), logged_at: at('2026-11-25') }),
    project('p-garden', 'Сад', { area_id: 'a-home' }),
  ],
  skills: [skill('s-code', 'Код'), skill('s-write', 'Тексты')],
  tasks: [
    task('w1', 'Шапка', { project_id: 'p-site', estimate_min: 30, status: 'completed', completed_at: at('2026-11-17', '09:00') }),
    task('w2', 'Старое', { project_id: 'p-site', estimate_min: 60, status: 'completed', completed_at: at('2026-11-16', '23:30') }),
    task('w3', 'Письмо', { area_id: 'a-work', estimate_min: 15, skill_id: 's-write', status: 'completed', completed_at: at('2026-11-20'), logged_at: at('2026-11-21') }),
    task('w4', 'Таблица', { project_id: 'p-old', estimate_min: 120, status: 'completed', completed_at: at('2026-11-25'), logged_at: at('2026-11-25') }),
    task('w5', 'Созвон', { project_id: 'p-site', estimate_min: 45, no_skill: true, status: 'completed', completed_at: at('2026-11-30', '00:30') }),
    task('w6', 'Отменённая', { project_id: 'p-site', estimate_min: 90, status: 'canceled', completed_at: at('2026-11-22') }),
    task('h1', 'Полить', { project_id: 'p-garden', estimate_min: 20, status: 'completed', completed_at: at('2026-11-28') }),
    task('w7', 'Удалённая', { project_id: 'p-site', estimate_min: 10, status: 'completed', completed_at: at('2026-11-24'), deleted_at: at('2026-11-24') }),
  ],
});

test('з) Журнал 17–30 нояб., «Работа»: 4 задачи, 3:30 — 16 нояб. и отменённая не входят', () => {
  const r = report(logbookReport(data(), { from: '2026-11-17', to: '2026-11-30', area_id: 'a-work' }, TODAY));
  assert.equal(r.totals.tasks, 4);
  assert.equal(r.totals.estimate, '3:30');
  assert.deepEqual(r.by_day.map((d) => [d.date, d.tasks.map((t) => t.title)]), [
    ['2026-11-17', ['Шапка']], ['2026-11-20', ['Письмо']], ['2026-11-25', ['Таблица']], ['2026-11-30', ['Созвон']],
  ]);
  assert.equal(r.by_day[3].label, 'сегодня');
  assert.equal(r.scope, 'область «Работа»');
  assert.deepEqual(r.completed_projects.map((p) => p.name), ['Отчёт за квартал']);
  assert.deepEqual(r.totals.by_project.map((x) => [x.name, x.tasks, x.estimate]), [['Отчёт за квартал', 1, '2:00'], ['Сайт', 2, '1:15'], ['Без проекта', 1, '0:15']]);
  // Навык: свой · из проекта · без навыка.
  assert.deepEqual(r.totals.by_skill.map((x) => [x.name, x.estimate]), [['Без навыка', '2:45'], ['Код', '0:30'], ['Тексты', '0:15']]);
});

test('День выполнения — по Москве: 23:30 16 нояб. по Москве = 20:30Z — это 16-е', () => {
  const r = report(logbookReport(data(), { from: '2026-11-16', to: '2026-11-16' }, TODAY));
  assert.deepEqual(r.by_day.map((d) => d.date), ['2026-11-16']);
});

test('По умолчанию — последние 7 дней, включая сегодня; фильтр по проекту', () => {
  const r = report(logbookReport(data(), {}, TODAY));
  assert.equal(r.from, '2026-11-24');
  assert.equal(r.to, TODAY);
  assert.deepEqual(r.by_day.flatMap((d) => d.tasks.map((t) => t.id)), ['w4', 'h1', 'w5']);
  const p = report(logbookReport(data(), { project_id: 'p-site', from: '2026-11-01' }, TODAY));
  assert.deepEqual(p.by_day.flatMap((d) => d.tasks.map((t) => t.id)), ['w2', 'w1', 'w5']);
});

test('и) 120 дней без long → ошибка с подсказкой; с long: true — работает', () => {
  const r = logbookReport(data(), { from: '2026-08-03', to: TODAY }, TODAY);
  assert.ok(!r.ok && /120 дн\. длиннее 92/.test(r.error) && /long: true/.test(r.error));
  assert.equal(report(logbookReport(data(), { from: '2026-08-03', to: TODAY, long: true }, TODAY)).days, 120);
  assert.ok(logbookReport(data(), { from: '2026-09-30', to: TODAY }, TODAY).ok, '92 дня — можно без long');
});

test('Ошибки запроса: формат даты, начало позже конца, неизвестная область, оба фильтра', () => {
  assert.equal(logbookReport(data(), { from: '17.11' }, TODAY).ok, false);
  assert.equal(logbookReport(data(), { from: '2026-11-30', to: '2026-11-01' }, TODAY).ok, false);
  assert.equal(logbookReport(data(), { area_id: 'нет' }, TODAY).ok, false);
  assert.equal(logbookReport(data(), { area_id: 'a-work', project_id: 'p-site' }, TODAY).ok, false);
});
