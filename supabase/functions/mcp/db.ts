// Запись в базу для melvl_apply: клиент с токеном пользователя, RLS «только свои строки». service_role не используется.
// Ошибки — коротким текстом PostgREST (message), без details/hint: там могут быть значения строк.
import type { Db, DbResult } from '../_shared/melvl/execute.ts';
import type { SetRepeatArgs, TableName, UpdateTable } from '../_shared/melvl/apply.ts';

// deno-lint-ignore no-explicit-any
type Client = { from: (table: string) => any; rpc: (fn: string, args: Record<string, unknown>) => any };

const fail = (e: { message?: string; code?: string } | null | undefined, fallback: string): DbResult =>
  ({ error: (e?.message || fallback) + (e?.code ? ` (${e.code})` : '') });

export function supabaseDb(sb: Client): Db {
  return {
    async insert(table: TableName, row: Record<string, unknown>) {
      const { data, error } = await sb.from(table).insert(row).select('id');
      if (error) return fail(error, 'вставка не прошла');
      return data?.length ? {} : { error: 'вставка не прошла: база не вернула строку' };
    },
    async update(table: UpdateTable, id: string, changes: Record<string, unknown>) {
      // У repeat_rules нет id: ключ — task_id шаблона.
      const key = table === 'repeat_rules' ? 'task_id' : 'id';
      // .select(key) — чтобы отличить «изменено» от «0 строк» (нет такой строки или RLS не пустил).
      const { data, error } = await sb.from(table).update(changes).eq(key, id).select(key);
      if (error) return fail(error, 'изменение не прошло');
      return data?.length ? {} : { error: 'строка не найдена или нет доступа' };
    },
    async readNotes(table: 'tasks' | 'projects', id: string) {
      // 0 строк — не «пустая заметка», а ошибка: строку удалили или RLS не пустил. Иначе правка затёрла бы чужой текст.
      const { data, error } = await sb.from(table).select('notes').eq('id', id).is('deleted_at', null);
      if (error) return { error: fail(error, 'заметка не прочитана').error! };
      const notes = data?.[0]?.notes;
      return typeof notes === 'string' ? { notes } : { error: 'строка не найдена, удалена или нет доступа' };
    },
    async rpc(fn: 'set_repeat' | 'stop_repeat', args: SetRepeatArgs | { p_task: string }) {
      const { error } = await sb.rpc(fn, args as Record<string, unknown>);
      return error ? fail(error, `${fn} не прошёл`) : {};
    },
    async markCopiesSeen(templateId: string, since: string, at: string) {
      const { error } = await sb.from('tasks').update({ new_seen_at: at })
        .eq('repeat_template_id', templateId).is('new_seen_at', null).gte('created_at', since);
      return error ? fail(error, 'отметка копий не прошла') : {};
    },
  };
}
