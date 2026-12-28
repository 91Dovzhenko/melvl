// melvl_apply: проверка + предпросмотр или запись (30_ТЗ, 2.3). Сеть — через переданный интерфейс Db,
// поэтому всё здесь проверяется тестами без базы.
// dry_run: true — только planBatch, Db не вызывается вовсе. dry_run: false — сначала та же проверка;
// любая ошибка — ничего не пишем. Иначе записи по порядку; упала запись — стоп и отчёт: что выполнено, что нет.
import type { Snapshot } from './types.ts';
import { planBatch, type Operation, type PlanContext, type PlanError, type SetRepeatArgs, type TableName, type UpdateTable, type Write } from './apply.ts';
import { applyNotesEdit, NOTES_CHANGED } from './notes.ts';

/** Ответ базы: error — текст ошибки (без содержимого задач), иначе успех. */
export type DbResult = { error?: string };

export interface Db {
  insert(table: TableName, row: Record<string, unknown>): Promise<DbResult>;
  /** Должно вернуть ошибку, если строка не найдена (RLS / удалена) — 0 изменённых строк. */
  update(table: UpdateTable, id: string, changes: Record<string, unknown>): Promise<DbResult>;
  /** Текст заметки прямо перед записью: правка куском считается от свежего текста (35_ТЗ, 2.2). */
  readNotes(table: 'tasks' | 'projects', id: string): Promise<{ notes: string } | { error: string }>;
  rpc(fn: 'set_repeat', args: SetRepeatArgs): Promise<DbResult>;
  rpc(fn: 'stop_repeat', args: { p_task: string }): Promise<DbResult>;
  /** Копиям шаблона, созданным с момента since и ещё без отметки «видел», поставить new_seen_at = at (как store.setRepeat). */
  markCopiesSeen(templateId: string, since: string, at: string): Promise<DbResult>;
}

export type ApplyResult =
  | { kind: 'invalid'; errors: PlanError[] }
  | { kind: 'preview'; preview: string[]; warnings: string[] }
  | {
    kind: 'applied';
    /** Всё выполнено (completed) или остановились на ошибке (stopped). */
    status: 'completed' | 'stopped';
    done: string[];
    failed: { op: number; line: string; error: string; partial: boolean } | null;
    not_done: string[];
    warnings: string[];
    refs: Record<string, string>;
    writes: number;
    /** Операции, которые вернут порядок до sort_tasks (40_ТЗ, 3.5); только для сортировок, записанных хотя бы частично. */
    undo: Operation[];
  };

/** Запас на разницу часов функции и базы — как в приложении (store.setRepeat). */
const SEEN_SLACK_MS = 30_000;

export async function applyBatch(snap: Snapshot, operations: unknown, dryRun: boolean, ctx: PlanContext, db: Db): Promise<ApplyResult> {
  const plan = planBatch(snap, operations, ctx);
  if (!plan.ok) return { kind: 'invalid', errors: plan.errors };
  if (dryRun) return { kind: 'preview', preview: plan.preview, warnings: plan.warnings };

  // Записи по операциям, в порядке пакета. preview — по строке на операцию.
  const ops = new Map<number, Write[]>();
  for (const w of plan.writes) ops.set(w.op, [...(ops.get(w.op) ?? []), w]);
  const total = plan.preview.length;
  const done: string[] = [];
  let writes = 0;
  const wrote = new Set<number>();
  const undo = () => plan.undo.filter((u) => wrote.has(u.op)).map((u) => u.operation);
  for (let n = 1; n <= total; n++) {
    const list = ops.get(n) ?? [];
    let ok = 0;
    for (const w of list) {
      const r = await run(db, w);
      if (r.error) {
        return {
          kind: 'applied', status: 'stopped', done,
          failed: { op: n, line: plan.preview[n - 1], error: r.error, partial: ok > 0 },
          not_done: plan.preview.slice(n),
          warnings: plan.warnings, refs: plan.refs, writes, undo: undo(),
        };
      }
      ok++;
      wrote.add(n);
      writes++;
    }
    done.push(plan.preview[n - 1]);
  }
  return { kind: 'applied', status: 'completed', done, failed: null, not_done: [], warnings: plan.warnings, refs: plan.refs, writes, undo: undo() };
}

async function run(db: Db, w: Write): Promise<DbResult> {
  if (w.kind === 'insert') return db.insert(w.table, w.row);
  if (w.kind === 'update') {
    const changes = await freshNotes(db, w);
    if ('error' in changes) return { error: changes.error };
    return Object.keys(changes.value).length ? db.update(w.table, w.id, changes.value) : {};
  }
  if (w.fn === 'stop_repeat') return db.rpc('stop_repeat', w.args);
  const since = new Date(Date.now() - SEEN_SLACK_MS).toISOString();
  const r = await db.rpc('set_repeat', w.args);
  if (r.error) return r;
  // Копия, созданная сразу при включении повтора, — не «новая» (п. 9, 17_ТЗ), как в приложении.
  // Ошибка отметки не отменяет повтор: правило уже записано, худшее — точка «новая» у копии.
  await db.markCopiesSeen(w.args.p_task, since, new Date().toISOString());
  return {};
}

/** Заметку могли поправить после чтения снимка: сверить и посчитать правку от свежего текста. Ошибка — без текста заметки. */
async function freshNotes(db: Db, w: Extract<Write, { kind: 'update' }>): Promise<{ value: Record<string, unknown> } | { error: string }> {
  if (!w.notes) return { value: w.changes };
  const cur = await db.readNotes(w.table as 'tasks' | 'projects', w.id);
  if ('error' in cur) return cur;
  if (cur.notes === w.notes.base) return { value: w.changes };
  if (w.notes.on_change !== 'reapply') {
    if (w.notes.on_change === 'fail') return { error: NOTES_CHANGED };
    const { notes: _own, ...rest } = w.changes;
    return { value: rest };
  }
  const next = applyNotesEdit(cur.notes, w.notes.edit);
  return next.ok ? { value: { ...w.changes, notes: next.value } } : { error: NOTES_CHANGED };
}
