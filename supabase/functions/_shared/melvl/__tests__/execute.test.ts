// melvl_apply целиком без сети (30_ТЗ, 2.3; п. 8 — тест «при dry_run: true ничего не пишется» обязателен).
// Db — запись вызовов; выдуманные данные, сегодня — пн 30 нояб. 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyBatch, type ApplyResult, type Db, type DbResult } from '../execute.ts';
import { OPERATIONS } from '../apply.ts';
import { notesVersion } from '../notes.ts';
import type { UpdateTable, TableName } from '../apply.ts';
import { area, ids, NOW, project, snapshot, task } from './fixtures.ts';

class RecordingDb implements Db {
  calls: string[] = [];
  /** На каком по счёту вызове вернуть ошибку (с 1). */
  failAt: number;
  failText: string;
  constructor(failAt = 0, failText = 'new row violates row-level security policy') { this.failAt = failAt; this.failText = failText; }
  private hit(name: string): DbResult {
    this.calls.push(name);
    return this.calls.length === this.failAt ? { error: this.failText } : {};
  }
  async insert(table: TableName, row: Record<string, unknown>) { return this.hit(`insert ${table} ${String(row.id)}`); }
  async update(table: UpdateTable, id: string, changes: Record<string, unknown>) { this.saved[id] = { ...this.saved[id], ...changes }; return this.hit(`update ${table} ${id} ${Object.keys(changes).join(',')}`); }
  /** Заметки «в базе» на момент записи; нет в списке — строка не найдена. */
  notes: Record<string, string> = {};
  saved: Record<string, Record<string, unknown>> = {};
  async readNotes(_table: string, id: string) { return id in this.notes ? { notes: this.notes[id] } : { error: 'строка не найдена' }; }
  async rpc(fn: 'set_repeat' | 'stop_repeat', args: { p_task: string }) { return this.hit(`rpc ${fn} ${args.p_task}`); }
  async markCopiesSeen(templateId: string) { return this.hit(`seen ${templateId}`); }
}

const snap = () => snapshot({
  areas: [area('a-fam', 'Семья')],
  projects: [project('p-house', 'Дача', { area_id: 'a-fam' })],
  tasks: [task('t-cam', 'Выбрать камеру бабушке', { area_id: 'a-fam' }), task('t-x', 'Позвонить'), task('t-y', 'Купить корм')],
});
const ctx = () => ({ now: NOW, newId: ids() });
const batch = [
  { op: 'make_project', task: 't-cam', name: 'Камера для бабушки', ref: 'p1' },
  { op: 'create_task', title: 'Посмотреть обзоры', project: 'p1', when: 'tomorrow', estimate: '0:30' },
  { op: 'set_repeat', task: 't-x', kind: 'daily', habit: true },
  { op: 'complete_task', task: 't-y' },
];
const as = <K extends ApplyResult['kind']>(r: ApplyResult, k: K) => {
  assert.equal(r.kind, k, JSON.stringify(r));
  return r as Extract<ApplyResult, { kind: K }>;
};

test('dry_run: true — в базу не пишется НИЧЕГО (ни вставок, ни изменений, ни RPC), возвращается предпросмотр', async () => {
  const db = new RecordingDb();
  // Все виды операций, которые что-то пишут.
  const all = [
    ...batch.slice(0, 3),
    { op: 'create_area', name: 'Здоровье', daily_limit: '1:00' },
    { op: 'create_project', name: 'Бег', default_skill: null },
    { op: 'update_project', project: 'p-house', daily_limit: '2:00' },
    { op: 'update_area', area: 'a-fam', name: 'Семья и дом' },
    { op: 'update_task', task: 't-y', title: 'Купить корм коту' },
    { op: 'cancel_task', task: 't-y' },
    { op: 'reopen_task', task: 't-y' },
    { op: 'delete_task', task: 't-y' },
    { op: 'move_to_logbook' },
    // 35_ТЗ
    { op: 'update_project', project: 'p-house', notes_append: 'Строка' },
    { op: 'update_repeat', task: 't-tpl', title: 'Полить фикус', notes_prepend: 'Сначала', habit: false },
    { op: 'update_repeat', task: 't-tpl', weekdays: [2], kind: 'weekly' },
    { op: 'complete_project', project: 'p-old', open_tasks: 'canceled' },
    { op: 'reopen_project', project: 'p-old' },
    // 37_ТЗ
    { op: 'set_spring', task: 't-x2', day: 'today' },
    { op: 'clear_spring', task: 't-x2' },
    // 39_ТЗ
    { op: 'create_task', title: 'Оплатить хостинг', priority: true },
    { op: 'update_task', task: 't-x2', priority: true },
    { op: 'complete_task', task: 't-x2' },
    // 40_ТЗ
    { op: 'sort_tasks', view: 'inbox', by: 'created' },
    { op: 'sort_tasks', view: 'inbox', order: ['t-s2', 't-s1'] },
    { op: 'move_task', task: 't-s1', view: 'inbox', to: 'first' },
  ];
  assert.deepEqual(new Set(all.map((o) => o.op)), new Set([...OPERATIONS.filter((o) => o !== 'stop_repeat')]));
  all.push({ op: 'stop_repeat', task: 't-tpl' });
  const s = snap();
  s.projects.push(project('p-old', 'Старый проект'));
  s.tasks.push(task('t-s1', 'Помыть окна', { sort_order: 50, created_at: '2026-11-03T10:00:00Z' }), task('t-s2', 'Заточить ножи', { sort_order: 51, created_at: '2026-11-02T10:00:00Z' }));
  s.tasks.push(task('t-x2', 'Отправить письмо'), task('t-old', 'Хвост', { project_id: 'p-old' }), task('t-tpl', 'Полить кактус', { is_template: true, is_habit: true }),
    task('t-copy', 'Полить кактус', { repeat_template_id: 't-tpl', repeat_date: '2026-11-30', when_date: '2026-11-30', is_habit: true }));
  s.rules.push({ task_id: 't-tpl', kind: 'daily', every: 1, unit: null, weekdays: null, month_day: null, anchor_date: '2026-11-01', next_date: '2026-12-01', end_date: null, is_habit: true });
  const r = as(await applyBatch(s, all, true, ctx(), db), 'preview');
  assert.deepEqual(db.calls, []);
  assert.equal(r.preview.length, all.length);
});

test('dry_run: false с ошибкой в любой операции — ничего не пишется, ошибки с номерами', async () => {
  const db = new RecordingDb();
  const r = as(await applyBatch(snap(), [...batch, { op: 'create_task', title: 'Т', project: '00000000-0000-0000-0000-000000000000' }], false, ctx(), db), 'invalid');
  assert.deepEqual(db.calls, []);
  assert.deepEqual(r.errors.map((e) => e.op), [5]);
});

test('dry_run: false — записи по порядку операций; set_repeat с отметкой копий «видел»', async () => {
  const db = new RecordingDb();
  const r = as(await applyBatch(snap(), batch, false, ctx(), db), 'applied');
  assert.equal(r.status, 'completed');
  assert.deepEqual(db.calls, [
    'insert projects new-1',
    'update tasks t-cam deleted_at',
    'insert tasks new-2',
    'rpc set_repeat t-x',
    'seen t-x',
    'update tasks t-y status,completed_at',
  ]);
  assert.equal(r.done.length, 4);
  assert.deepEqual(r.not_done, []);
  assert.deepEqual(r.refs, { p1: 'new-1' });
});

test('Запись упала на середине — стоп: что выполнено, что упало (частично), что не выполнено', async () => {
  // 2-й вызов — удаление исходной задачи в make_project.
  const db = new RecordingDb(2);
  const r = as(await applyBatch(snap(), batch, false, ctx(), db), 'applied');
  assert.equal(r.status, 'stopped');
  assert.deepEqual(db.calls, ['insert projects new-1', 'update tasks t-cam deleted_at']);
  assert.deepEqual(r.done, []);
  assert.equal(r.failed?.op, 1);
  assert.equal(r.failed?.partial, true);
  assert.match(r.failed!.error, /row-level security/);
  assert.equal(r.not_done.length, 3);
  // Упала третья операция целиком (RPC) — первые две выполнены.
  const db2 = new RecordingDb(4);
  const r2 = as(await applyBatch(snap(), batch, false, ctx(), db2), 'applied');
  assert.equal(r2.done.length, 2);
  assert.equal(r2.failed?.op, 3);
  assert.equal(r2.failed?.partial, false);
  assert.equal(r2.not_done.length, 1);
});

test('Ошибка отметки «видел» после set_repeat не останавливает пакет', async () => {
  const db = new RecordingDb(2); // 1 — rpc, 2 — seen
  const r = as(await applyBatch(snap(), [batch[2], batch[3]], false, ctx(), db), 'applied');
  assert.equal(r.status, 'completed');
  assert.equal(db.calls.length, 3);
});

// ───────────── 35_ТЗ ─────────────

test('35 г) строка, добавленная в заметку между dry_run: true и false, не теряется при notes_append', async () => {
  const ops = [{ op: 'update_project', project: 'p-house', notes_append: 'Доски' }];
  const s = snap();
  s.projects[0].notes = 'План';
  as(await applyBatch(s, ops, true, ctx(), new RecordingDb()), 'preview');
  // Правка руками до «да»: новый вызов читает новый снимок.
  s.projects[0].notes = 'План\nПравка руками';
  const db = new RecordingDb();
  db.notes['p-house'] = 'План\nПравка руками';
  as(await applyBatch(s, ops, false, ctx(), db), 'applied');
  assert.equal(db.saved['p-house'].notes, 'План\nПравка руками\nДоски');
  // И даже правка между чтением снимка и самой записью.
  const late = new RecordingDb();
  late.notes['p-house'] = 'План\nПравка руками\nЕщё одна';
  as(await applyBatch(s, ops, false, ctx(), late), 'applied');
  assert.equal(late.saved['p-house'].notes, 'План\nПравка руками\nЕщё одна\nДоски');
});

test('35: замена целиком и пропавший кусок, если заметку поправили перед самой записью, — стоп без записи и без текста заметки в ошибке', async () => {
  const s = snap();
  s.projects[0].notes = 'Секрет один';
  for (const op of [{ notes: 'Новое', notes_version: notesVersion('Секрет один') }, { notes_replace: [{ find: 'один', replace: 'два' }] }]) {
    const db = new RecordingDb();
    db.notes['p-house'] = 'Секрет другой';
    const r = as(await applyBatch(s, [{ op: 'update_project', project: 'p-house', ...op }], false, ctx(), db), 'applied');
    assert.equal(r.status, 'stopped');
    assert.deepEqual(db.calls, []);
    assert.equal(r.failed!.error, 'заметка изменилась, прочитайте заново');
  }
});

const closing = () => {
  const s = snap();
  s.projects.push(project('p-old', 'Курс по монтажу'));
  s.tasks.push(task('t-a', 'Урок 1', { project_id: 'p-old', estimate_min: 30 }), task('t-b', 'Урок 2', { project_id: 'p-old', estimate_min: 60 }),
    task('t-tpl', 'Практика', { project_id: 'p-old', is_template: true }));
  s.rules.push({ task_id: 't-tpl', kind: 'daily', every: 1, unit: null, weekdays: null, month_day: null, anchor_date: '2026-12-01', next_date: '2026-12-01', end_date: null, is_habit: false });
  return s;
};

test('35 н, п) завершение: проект — последней записью; сбой на второй записи — проект в работе, done / failed / not_done', async () => {
  const ops = [{ op: 'complete_project', project: 'p-old', open_tasks: 'canceled' }, { op: 'delete_task', task: 't-x' }];
  const db = new RecordingDb();
  as(await applyBatch(closing(), ops.slice(0, 1), false, ctx(), db), 'applied');
  assert.deepEqual(db.calls, ['update tasks t-tpl status,completed_at', 'rpc stop_repeat t-tpl',
    'update tasks t-a status,completed_at', 'update tasks t-b status,completed_at', 'update projects p-old status,completed_at']);
  const bad = new RecordingDb(2);
  const r = as(await applyBatch(closing(), ops, false, ctx(), bad), 'applied');
  assert.ok(!('p-old' in bad.saved));
  assert.deepEqual([r.status, r.done.length, r.failed!.op, r.failed!.partial, r.not_done.length], ['stopped', 0, 1, true, 1]);
});
