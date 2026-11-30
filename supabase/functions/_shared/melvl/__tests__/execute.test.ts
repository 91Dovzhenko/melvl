// melvl_apply целиком без сети (30_ТЗ, 2.3; п. 8 — тест «при dry_run: true ничего не пишется» обязателен).
// Db — запись вызовов; выдуманные данные, сегодня — пн 30 нояб. 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyBatch, type ApplyResult, type Db, type DbResult } from '../execute.ts';
import type { TableName } from '../apply.ts';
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
  async update(table: TableName, id: string, changes: Record<string, unknown>) { return this.hit(`update ${table} ${id} ${Object.keys(changes).join(',')}`); }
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
  ];
  const r = as(await applyBatch(snap(), all, true, ctx(), db), 'preview');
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
