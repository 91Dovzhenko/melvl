// Пружина дня (37_ТЗ): одна задача на день, с которой он начинается. Чистые правила — общие для приложения и функции `mcp`.
// Хранится только `spring_date`; «пружина ли это сейчас» считается. В базе те же правила держит триггер tasks_spring (0009).
import { addDays } from './dates.ts';
import type { Task } from './types.ts';

type Row = Pick<Task, 'id' | 'spring_date' | 'when_date' | 'when_evening' | 'someday' | 'is_template' | 'status' | 'deleted_at'>;
type Marked = Partial<Pick<Task, 'spring_date' | 'when_date' | 'when_evening' | 'someday' | 'is_template'>>;

/** Пометка согласована с датой: задача стоит на этот день, дневная, не «Когда-нибудь» и не шаблон. */
const fits = (t: Marked) => !!t.spring_date && t.when_date === t.spring_date && !t.when_evening && !t.someday && !t.is_template;

/** Задача — пружина на день day (выполненная — тоже: стоит на месте до переноса в Журнал). */
export const isSpring = (t: Row, day: string) => t.spring_date === day && fits(t) && !t.deleted_at && t.status !== 'canceled';

/** Пружина на сегодня, на завтра или нет; для прошедших дней — null (правило 4). */
export function springDay(t: Row, today: string): 'today' | 'tomorrow' | null {
  return isSpring(t, today) ? 'today' : isSpring(t, addDays(today, 1)) ? 'tomorrow' : null;
}

/** День, на который назначаем сразу (правило 6), или null — нужен выбор «На сегодня / На завтра». */
export function springTarget(t: { when_date?: string | null; someday?: boolean }, today: string): string | null {
  if (t.someday || !t.when_date) return null;
  return t.when_date === today || t.when_date === addDays(today, 1) ? t.when_date : null;
}

/** Можно назначить: открытая, не шаблон повтора, не удалённая (правило 5). Копию повтора можно. */
export const canBeSpring = (t: Pick<Task, 'status' | 'is_template' | 'deleted_at'>) => t.status === 'open' && !t.is_template && !t.deleted_at;

/** Если после правки пометка больше не верна — добавить в изменения `spring_date: null` (правило 3, как триггер). */
export function keepSpring<C extends Partial<Task>>(task: Marked, changes: C): C {
  const next = { ...task, ...changes };
  return next.spring_date && !fits(next) ? { ...changes, spring_date: null } : changes;
}

/** Поля задачи-пружины на day: дата этого дня, дневная, не «Когда-нибудь» (правило 6). */
export const springFields = (day: string) => ({ when_date: day, when_evening: false, someday: false, spring_date: day });

/** Пружина ли черновик новой задачи (у него есть не все поля). */
export function draftSpring(f: Marked, today: string): 'today' | 'tomorrow' | null {
  if (!fits(f)) return null;
  return f.spring_date === today ? 'today' : f.spring_date === addDays(today, 1) ? 'tomorrow' : null;
}

/** Что изменить у задачи, чтобы она стала пружиной на day: только поля, которые правда меняются. */
export function springChanges(t: Row, day: string): Partial<Task> {
  const want = springFields(day);
  return Object.fromEntries(Object.entries(want).filter(([k, v]) => t[k as keyof typeof want] !== v));
}

/** Остальные задачи с пометкой на day — их пометку снимает новая пружина (правило 2). */
export const springOthers = <T extends Pick<Task, 'id' | 'spring_date'>>(tasks: T[], id: string, day: string | null | undefined): T[] =>
  (day ? tasks.filter((t) => t.id !== id && t.spring_date === day) : []);

/** Пометка у задачи, которую возвращают после удаления: снята, если на этот день уже есть другая пружина (правило 11). */
export function springOnRestore(tasks: Row[], row: Row): string | null {
  const day = row.spring_date;
  return day && tasks.some((t) => t.id !== row.id && isSpring(t, day)) ? null : day;
}
