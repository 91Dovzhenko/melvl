// Константы MCP ME:LVL (30_ТЗ).

/** Часовой пояс «сегодня» на сервере: у сервера нет устройства. */
export const TZ = 'Europe/Moscow';

/** Журнал: период по умолчанию (дней, включая сегодня) и предел без `long: true`. */
export const DEFAULT_LOG_DAYS = 7;
export const MAX_LOG_DAYS = 92;

/** «Планы»: сколько дней вперёд по умолчанию. */
export const PLANS_DEFAULT_DAYS = 14;

/** Поиск: выполненные — за последние N дней; сколько результатов максимум. */
export const SEARCH_DONE_DAYS = 92;
export const SEARCH_LIMIT = 30;

/** Обзор: заметка проекта — первые N символов. */
export const NOTES_PREVIEW = 300;

/** Задача длиннее этого (минуты) — предупреждение в предпросмотре, без запрета. */
export const LONG_TASK_MIN = 30;

/** Оценка задачи: 0 … 24:00 (минуты). */
export const ESTIMATE_MAX = 24 * 60;

/** Дневной лимит проекта и области: 0:01 … 24:00 (минуты). */
export const LIMIT_MIN = 1;
export const LIMIT_MAX = 24 * 60;

/** Повтор: «каждые N» — 1 … 99, как в окне «Повторять». */
export const REPEAT_EVERY_MAX = 99;
