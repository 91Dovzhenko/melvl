// Выдуманные строки для локальной проверки функции (dev/smoke.ts). Никаких реальных данных.
import { todayMoscow, addDays } from '../../_shared/melvl/dates.ts';

const T = todayMoscow();
const at = (d: string) => `${d}T09:00:00+03:00`;
const row = (o: Record<string, unknown> & { id: string; title: string }) => ({
  project_id: null, area_id: null, notes: '', when_date: null, when_evening: false, someday: false, estimate_min: null, skill_id: null,
  deadline: null, status: 'open', completed_at: null, logged_at: null, sort_order: 1, today_order: 1, repeat_template_id: null,
  repeat_date: null, is_template: false, is_habit: false, no_skill: false, when_set_at: null, new_seen_at: null, spring_date: null, is_priority: false,
  created_at: at(addDays(T, -10)), deleted_at: null, ...o,
});

export const MOCK_ROWS = {
  areas: [{ id: 'a1', name: 'Хобби', sort_order: 1, deleted_at: null, daily_limit_min: 120 }],
  projects: [
    { id: 'p1', area_id: 'a1', name: 'Скворечник', notes: '', default_skill_id: 's1', is_quest: true, quest_estimate_min: 300, status: 'open', completed_at: null, logged_at: null, sort_order: 1, deleted_at: null, daily_limit_min: 60 },
    { id: 'p2', area_id: null, name: 'Поездка на море', notes: 'Билеты', default_skill_id: null, is_quest: false, quest_estimate_min: null, status: 'open', completed_at: null, logged_at: null, sort_order: 1, deleted_at: null, daily_limit_min: null },
    { id: 'p3', area_id: null, name: 'Курс по лепке', notes: 'г'.repeat(1990) + 'КОНЕЦ_ТЕКСТ', default_skill_id: null, is_quest: false, quest_estimate_min: null, status: 'open', completed_at: null, logged_at: null, sort_order: 2, deleted_at: null, daily_limit_min: null },
    { id: 'p4', area_id: null, name: 'Старый гербарий', notes: '', default_skill_id: null, is_quest: false, quest_estimate_min: null, status: 'completed', completed_at: at(addDays(T, -3)), logged_at: at(addDays(T, -3)), sort_order: 3, deleted_at: null, daily_limit_min: null },
  ],
  skills: [{ id: 's1', name: 'Столярка', branch: 'creator', icon: '', active: true, sort_order: 1, deleted_at: null }],
  tasks: [
    row({ id: 't1', title: 'Купить доски', project_id: 'p1', when_date: T, estimate_min: 30, today_order: 2, is_priority: true }),
    row({ id: 't2', title: 'Нарисовать ёжика на крыше', project_id: 'p1', when_date: addDays(T, -2), estimate_min: 45 }),
    row({ id: 't2b', title: 'Повесить полку', area_id: 'a1', when_date: T, spring_date: T, estimate_min: 20, sort_order: 14, is_priority: true }),
    row({ id: 't5', title: 'Полистать каталог', when_date: T, estimate_min: 10, today_order: 3 }),
    row({ id: 't3', title: 'Забронировать отель', project_id: 'p2', when_date: T, when_evening: true, estimate_min: 15 }),
    row({ id: 't4', title: 'Выбрать пляж', project_id: 'p2', status: 'completed', completed_at: at(addDays(T, -1)), estimate_min: 20 }),
    row({ id: 'tpl', title: 'Полить кактус', is_template: true, area_id: 'a1' }),
    row({ id: 't-rls', title: 'Чужая по RLS', sort_order: 9 }),
    row({ id: 't-late', title: 'Удалят после снимка', notes: 'Было', sort_order: 10 }),
    row({ id: 'k1', title: 'Слепить кружку', project_id: 'p3', estimate_min: 30, sort_order: 11 }),
    row({ id: 'tpl2', title: 'Размять глину', is_template: true, project_id: 'p3', sort_order: 12 }),
    row({ id: 'tpl-rls', title: 'Чужой повтор', is_template: true, sort_order: 13 }),
  ],
  repeat_rules: ['tpl', 'tpl2', 'tpl-rls'].map((task_id) => ({ task_id, kind: 'daily', every: 1, unit: null, weekdays: null, month_day: null, anchor_date: addDays(T, -5), next_date: addDays(T, 1), end_date: null, is_habit: true })),
  settings: [{ log_mode: 'manual', today_view: 'list', priority_place: 'top', spring_place: 'top' }],
};

/** Удалённая задача: в снимок не попадает, читается только по id. */
export const DELETED_ID = '00000000-0000-4000-8000-0000000000d1';
export const DELETED = [row({ id: DELETED_ID, title: 'Старый список', deleted_at: at(T) })];

export const WRITES: string[] = [];

/** Тело последнего изменения строки по id. */
export const SAVED: Record<string, Record<string, unknown>> = {};

/** Строки, которые «поменялись» между снимком и записью: так их видит чтение по id. */
export const FRESH: Record<string, { id: string } & Record<string, unknown>> = {
  p2: { id: 'p2', notes: 'Билеты\nПравка руками', deleted_at: null },
  't-late': { id: 't-late', notes: 'Было', deleted_at: at(T) },
};
