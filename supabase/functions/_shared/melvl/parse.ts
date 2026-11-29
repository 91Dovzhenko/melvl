// Разбор полей операций MCP (30_ТЗ, 2.3): когда, оценка, навык, лимит. Ошибки — по-русски.
import type { Skill, Task } from './types.ts';
import { addDays, isISODate } from './dates.ts';
import { ESTIMATE_MAX, LIMIT_MAX, LIMIT_MIN } from './constants.ts';
import { fmtMin } from './dates.ts';

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T,>(value: T): Parsed<T> => ({ ok: true, value });
const fail = <T,>(error: string): Parsed<T> => ({ ok: false, error });

export type WhenFields = Pick<Task, 'when_date' | 'when_evening' | 'someday'>;

/**
 * «Когда» → поля задачи, как пишет окно «Когда» приложения:
 * today · evening (сегодня вечером) · tomorrow · YYYY-MM-DD · someday · null (убрать срок).
 */
export function parseWhen(v: unknown, today: string): Parsed<WhenFields> {
  if (v === null) return ok({ when_date: null, when_evening: false, someday: false });
  if (v === 'today') return ok({ when_date: today, when_evening: false, someday: false });
  if (v === 'evening') return ok({ when_date: today, when_evening: true, someday: false });
  if (v === 'tomorrow') return ok({ when_date: addDays(today, 1), when_evening: false, someday: false });
  if (v === 'someday') return ok({ when_date: null, when_evening: false, someday: true });
  if (isISODate(v)) return ok({ when_date: v, when_evening: false, someday: false });
  return fail(`«Когда» не по формату: ${JSON.stringify(v)}. Можно: today, evening, tomorrow, someday, null или дата YYYY-MM-DD`);
}

/** Дата для начала / окончания повтора: today · tomorrow · YYYY-MM-DD. */
export function parseDate(v: unknown, today: string, what: string): Parsed<string> {
  if (v === 'today') return ok(today);
  if (v === 'tomorrow') return ok(addDays(today, 1));
  if (isISODate(v)) return ok(v);
  return fail(`${what}: дата не по формату ${JSON.stringify(v)}, нужна YYYY-MM-DD, today или tomorrow`);
}

/** «ч:мм» или целые минуты → минуты. Пустая строка и прочее — ошибка. */
function hmToMin(v: unknown): number | null {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  const m = /^(\d{1,2}):([0-5]\d)$/.exec(s);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  if (/^\d{1,4}$/.test(s)) return Number(s);
  return null;
}

/** Оценка: «ч:мм» или минуты, 0 … 24:00; null — убрать. */
export function parseEstimate(v: unknown): Parsed<number | null> {
  if (v === null) return ok(null);
  const m = hmToMin(v);
  if (m === null) return fail(`Оценка не по формату: ${JSON.stringify(v)}. Нужно «ч:мм» (например, «0:30») или минуты`);
  if (m < 0 || m > ESTIMATE_MAX) return fail(`Оценка ${typeof v === 'number' ? fmtMin(Math.max(m, 0)) : String(v)} вне диапазона 0:00–24:00`);
  return ok(m);
}

/** Дневной лимит: «ч:мм» или минуты, 0:01 … 24:00; null — нет лимита. */
export function parseLimit(v: unknown): Parsed<number | null> {
  if (v === null) return ok(null);
  const m = hmToMin(v);
  if (m === null) return fail(`Лимит не по формату: ${JSON.stringify(v)}. Нужно «ч:мм» (например, «2:00») или минуты`);
  if (m < LIMIT_MIN || m > LIMIT_MAX) return fail(`Лимит ${String(v)} вне диапазона 0:01–24:00`);
  return ok(m);
}

/** Оценка квеста: «ч:мм» или минуты; null — без оценки. Без верхней границы в 24:00 — квест длиннее дня. */
export function parseQuestEstimate(v: unknown): Parsed<number | null> {
  if (v === null) return ok(null);
  const s = typeof v === 'string' ? v.trim() : v;
  const m = typeof s === 'number' ? (Number.isInteger(s) ? s : null)
    : typeof s === 'string' ? (() => { const r = /^(\d{1,4}):([0-5]\d)$/.exec(s); return r ? Number(r[1]) * 60 + Number(r[2]) : /^\d{1,6}$/.test(s) ? Number(s) : null; })()
    : null;
  if (m === null || m < 0) return fail(`Оценка квеста не по формату: ${JSON.stringify(v)}. Нужно «ч:мм» или минуты`);
  return ok(m);
}

export type SkillFields = Pick<Task, 'skill_id' | 'no_skill'>;

/** Навык задачи: id навыка · "project" (как у проекта) · "none" (без навыка). Только активные и не удалённые. */
export function parseSkill(v: unknown, skills: Skill[]): Parsed<SkillFields> {
  if (v === 'project') return ok({ skill_id: null, no_skill: false });
  if (v === 'none') return ok({ skill_id: null, no_skill: true });
  if (typeof v !== 'string' || !v) return fail(`Навык: нужен id навыка из melvl_overview, "project" или "none"`);
  const err = skillError(v, skills);
  if (err) return fail(err);
  return ok({ skill_id: v, no_skill: false });
}

/** Навык по умолчанию у проекта: id навыка или null. */
export function parseDefaultSkill(v: unknown, skills: Skill[]): Parsed<string | null> {
  if (v === null) return ok(null);
  if (typeof v !== 'string' || !v) return fail('Навык по умолчанию: нужен id навыка из melvl_overview или null');
  const err = skillError(v, skills);
  return err ? fail(err) : ok(v);
}

function skillError(id: string, skills: Skill[]): string | null {
  const s = skills.find((x) => x.id === id);
  if (!s) return `Навык не найден: ${id}. Выберите из списка melvl_overview`;
  if (s.deleted_at) return `Навык «${s.name}» удалён — выберите другой из melvl_overview`;
  if (!s.active) return `Навык «${s.name}» скрыт — выберите другой из melvl_overview`;
  return null;
}

/** Непустое название (после обрезки пробелов). */
export function parseTitle(v: unknown, what: string): Parsed<string> {
  if (typeof v !== 'string' || !v.trim()) return fail(`${what}: пустое название`);
  return ok(v.trim());
}

export function parseNotes(v: unknown): Parsed<string> {
  if (v === null) return ok('');
  if (typeof v !== 'string') return fail('Заметка должна быть строкой');
  return ok(v);
}
