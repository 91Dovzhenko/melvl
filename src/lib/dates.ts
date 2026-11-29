// «Сегодня» — локальная дата устройства. Даты задач хранятся как YYYY-MM-DD.
// Календарная арифметика и подписи — общие с функцией `mcp` (30_ТЗ).
import { iso, parseISO, shortDate } from '../../supabase/functions/_shared/melvl/dates.ts';
export { addDays, fmtMin, iso, parseISO, shortDate } from '../../supabase/functions/_shared/melvl/dates.ts';

/** Локальная дата выполнения (YYYY-MM-DD) по отметке времени; '' — если отметки нет. */
export const doneDay = (at: string | null) => (at ? iso(new Date(at)) : '');

export function todayISO() { return iso(new Date()); }

const WD = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

/** Метка срока в проекте: «Чт» — в ближайшие 6 дней, дальше — «24 нояб.». */
export function dueChip(s: string, today = todayISO()) {
  const diff = Math.round((parseISO(s).getTime() - parseISO(today).getTime()) / 86400000);
  if (diff >= 1 && diff <= 6) return WD[parseISO(s).getDay()];
  return shortDate(s);
}
