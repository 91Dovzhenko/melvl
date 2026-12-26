// Заметки проектов, задач и шаблонов повторов (35_ТЗ, раздел 2): версия, правка кусками, предпросмотр.
import type { Parsed } from './parse.ts';

/** Поля заметки в update_task, update_project и update_repeat. */
export const NOTE_FIELDS = ['notes', 'notes_version', 'notes_append', 'notes_prepend', 'notes_replace'];

export type NotesEdit =
  | { mode: 'full'; text: string }
  | { mode: 'patch'; replace: { find: string; replace: string }[]; prepend: string | null; append: string | null };

/** Без текста заметки: эта ошибка может попасть в лог функции. */
export const NOTES_CHANGED = 'заметка изменилась, прочитайте заново';

/** Короткий хеш текста (cyrb53). Считается на лету, в базе не хранится; не для защиты, только «та же заметка или нет». */
export function notesVersion(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, '0');
}

const fail = (error: string) => ({ ok: false as const, error });

/** Разбор полей заметки операции; null — заметку не трогают. */
export function parseNotesEdit(o: Record<string, unknown>): Parsed<NotesEdit | null> {
  const has = (k: string) => o[k] !== undefined;
  const patch = ['notes_append', 'notes_prepend', 'notes_replace'].filter(has);
  if (has('notes')) {
    if (patch.length) return fail(`notes нельзя вместе с ${patch.join(', ')}: либо заменить целиком, либо править куском`);
    if (o.notes !== null && typeof o.notes !== 'string') return fail('Заметка должна быть строкой');
    if (has('notes_version') && typeof o.notes_version !== 'string') return fail('notes_version: строка из последнего чтения');
    return { ok: true, value: { mode: 'full', text: (o.notes as string | null) ?? '' } };
  }
  if (has('notes_version')) return fail('notes_version — только вместе с notes');
  if (!patch.length) return { ok: true, value: null };
  for (const k of ['notes_append', 'notes_prepend']) {
    if (has(k) && (typeof o[k] !== 'string' || !o[k])) return fail(`${k}: нужна непустая строка`);
  }
  const replace: { find: string; replace: string }[] = [];
  if (has('notes_replace')) {
    if (!Array.isArray(o.notes_replace) || !o.notes_replace.length) return fail('notes_replace: нужен непустой список [{find, replace}]');
    for (const [i, x] of o.notes_replace.entries()) {
      const bad = !x || typeof x !== 'object' || typeof x.find !== 'string' || !x.find || typeof x.replace !== 'string'
        || Object.keys(x).some((k) => k !== 'find' && k !== 'replace');
      if (bad) return fail(`notes_replace №${i + 1}: нужно {find: непустая строка, replace: строка}; replace: "" — удалить кусок`);
      replace.push({ find: x.find, replace: x.replace });
    }
  }
  return { ok: true, value: { mode: 'patch', replace, prepend: (o.notes_prepend as string) ?? null, append: (o.notes_append as string) ?? null } };
}

/** Сколько раз кусок встречается, в том числе внахлёст («аа» в «ааа» — 2): место замены должно быть однозначным. */
function occurrences(text: string, find: string) {
  let n = 0;
  for (let i = text.indexOf(find); i !== -1; i = text.indexOf(find, i + 1)) n++;
  return n;
}
const times = (n: number) => (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'раза' : 'раз');

/** Новый текст: замены по порядку → в начало → в конец. Остальной текст не меняется ни на символ. */
export function applyNotesEdit(text: string, e: NotesEdit): Parsed<string> {
  if (e.mode === 'full') return { ok: true, value: e.text };
  let s = text;
  for (const r of e.replace) {
    const n = occurrences(s, r.find);
    if (n === 0) return fail(`notes_replace: „${r.find}“ не найден в заметке`);
    if (n > 1) return fail(`notes_replace: „${r.find}“ встречается ${n} ${times(n)}, уточните`);
    const i = s.indexOf(r.find);
    s = s.slice(0, i) + r.replace + s.slice(i + r.find.length);
  }
  if (e.prepend !== null) s = s ? e.prepend + (e.prepend.endsWith('\n') ? '' : '\n') + s : e.prepend;
  if (e.append !== null) s = s ? s + (s.endsWith('\n') ? '' : '\n') + e.append : e.append;
  return { ok: true, value: s };
}

/** Непустые строки, которых в новом тексте нет (с учётом повторов). */
export function lostLines(before: string, after: string): string[] {
  const left = new Map<string, number>();
  for (const l of after.split('\n')) left.set(l, (left.get(l) ?? 0) + 1);
  return before.split('\n').filter((l) => {
    const n = left.get(l) ?? 0;
    if (n) left.set(l, n - 1);
    return !n && l.trim() !== '';
  });
}

/** Части строки предпросмотра про заметку. */
export function notesPreview(before: string, after: string, e: NotesEdit): string[] {
  if (e.mode === 'patch') {
    return [
      ...e.replace.map((r) => (r.replace ? `в заметке: „${r.find}“ → „${r.replace}“` : `из заметки удалить: „${r.find}“`)),
      ...(e.prepend !== null ? [`в начало заметки: „${e.prepend}“`] : []),
      ...(e.append !== null ? [`в конец заметки: „${e.append}“`] : []),
    ];
  }
  if (before === after) return ['заметка без изменений'];
  if (!before) return [`заметка (была пустая): „${after}“`];
  const lost = lostLines(before, after);
  return [`${after ? 'заметка заменяется целиком' : 'заметка очищается'}: было ${before.length} симв., станет ${after.length}`
    + (lost.length ? `; пропадут строки:${lost.map((l) => `\n   − ${l}`).join('')}\n  ` : '; ни одна строка не пропадёт')];
}
