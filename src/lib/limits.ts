// Дневной лимит часов у проекта и области (28_ТЗ, 27_ТЗ раздел 1). Перебор не хранится — считается.
// Расчёт — общий с функцией `mcp` (30_ТЗ); здесь — только то, что нужно экрану.
export { areaLoad, areaProjects, isOver, projectLoad, type Load } from '../../supabase/functions/_shared/melvl/limits.ts';

/** Плитки окна «Лимит в день», минуты: 2:00 · 3:00 · 4:00 / 5:00 · 6:00 · 8:00. */
export const LIMIT_QUICK = [120, 180, 240, 300, 360, 480];

/** Цвета перебора (раздел 21 спецификации): цифра и прогресс кольца — `--over`, дорожка кольца — `--over-track`. */
export const OVER_COLOR = 'var(--over)';
export const OVER_TRACK = 'var(--over-track)';
