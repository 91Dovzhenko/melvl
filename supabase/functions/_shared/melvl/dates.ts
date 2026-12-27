// Даты задач хранятся как YYYY-MM-DD. Арифметика по календарным датам — через Date в локальной зоне,
// она не зависит от того, какая это зона (приложение — устройство, сервер — UTC).
// «Сегодня» и день выполнения на сервере — по Москве (TZ из constants.ts); у приложения — по устройству.
import { TZ } from './constants.ts';

const pad = (n: number) => String(n).padStart(2, '0');

export function iso(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseISO(s: string) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(s: string, n: number) {
  const d = parseISO(s);
  d.setDate(d.getDate() + n);
  return iso(d);
}

/** Дней от a до b (b − a). */
export const daysBetween = (a: string, b: string) => Math.round((parseISO(b).getTime() - parseISO(a).getTime()) / 86400000);

/** Настоящая дата в формате YYYY-MM-DD (2026-02-30 — нет). */
export function isISODate(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return iso(parseISO(s)) === s;
}

const dayFmt = new Map<string, Intl.DateTimeFormat>();
/** Календарный день момента времени в зоне tz (по умолчанию — Москва). */
export function dayIn(at: Date | string, tz = TZ) {
  let f = dayFmt.get(tz);
  if (!f) { f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }); dayFmt.set(tz, f); }
  return f.format(typeof at === 'string' ? new Date(at) : at);
}

/** «Сегодня» по Москве для момента now. */
export const todayMoscow = (now: Date = new Date()) => dayIn(now);

/** День выполнения по Москве; '' — если отметки нет. */
export const doneDayMoscow = (at: string | null) => (at ? dayIn(at) : '');

const WD_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const WD_LONG = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const MONTHS = ['янв.', 'февр.', 'марта', 'апр.', 'мая', 'июня', 'июля', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'];

/** «24 нояб.» */
export function shortDate(s: string) {
  const d = parseISO(s);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** День недели словом: «понедельник». */
export const weekdayName = (s: string) => WD_LONG[parseISO(s).getDay()];

/** Подпись даты для ответов: «сегодня», «завтра», «вчера», иначе «пт 4 дек.». */
export function dayLabel(s: string, today: string) {
  const diff = daysBetween(today, s);
  if (diff === 0) return 'сегодня';
  if (diff === 1) return 'завтра';
  if (diff === -1) return 'вчера';
  return weekdayDate(s);
}

/** «вт 29 дек.» */
export const weekdayDate = (s: string) => `${WD_SHORT[parseISO(s).getDay()]} ${shortDate(s)}`;

/** Минуты → «ч:мм» (0:15, 1:30, 12:45). */
export function fmtMin(m: number) {
  return `${Math.floor(m / 60)}:${pad(m % 60)}`;
}
