// Ручной порядок задач: перетаскивание (19_ТЗ) и сортировка через Claude (40_ТЗ). Чистые функции — общие для приложения и функции `mcp`.
// Порядок — дробное число (sort_order / today_order). Перестановка одной задачи — новое значение между соседями (placeAt);
// сортировка группы — перестановка уже имеющихся значений (permute): задачи вне группы не сдвигаются.
import type { Task } from './types.ts';

export type Ordered = { id: string; order: number };
export type OrderChange = { id: string; order: number };

const EPS = 1e-6;

/**
 * Поставить элемент movingId на позицию index в списке others (others — в порядке показа, без самого элемента).
 * Возвращает изменения порядка: обычно одно — у перетаскиваемого; при совпадении соседей — всю группу.
 * current — текущее значение (список пуст — порядок не меняется).
 */
export function placeAt(others: Ordered[], index: number, movingId: string, current: number): OrderChange[] {
  const i = Math.max(0, Math.min(index, others.length));
  const prev = others[i - 1], next = others[i];
  if (!prev && !next) return [{ id: movingId, order: current }];
  if (!prev) return [{ id: movingId, order: next.order - 1 }];
  if (!next) return [{ id: movingId, order: prev.order + 1 }];
  if (next.order - prev.order > EPS) return [{ id: movingId, order: (prev.order + next.order) / 2 }];
  // Соседи совпадают или стоят не по порядку — перенумеровать группу с шагом 1 от первого значения.
  const ids = [...others.slice(0, i).map((o) => o.id), movingId, ...others.slice(i).map((o) => o.id)];
  const start = Math.min(others[0].order, current);
  const was = new Map(others.map((o) => [o.id, o.order]));
  was.set(movingId, current);
  return ids.map((id, k) => ({ id, order: start + k })).filter((c) => c.id === movingId || was.get(c.id) !== c.order);
}

/** Место в списке, где пружина всегда первая («Планы» — 37_ТЗ, блок «Приоритет» — 39_ТЗ): выше неё не поставить, сама она не двигается. */
export const slotUnderSpring = (desired: number, movingSpring: boolean, firstIsSpring: boolean) =>
  (movingSpring ? 0 : firstIsSpring ? Math.max(1, desired) : desired);

// ───────────── Сортировка группы (40_ТЗ, 3.3) ─────────────

/** Есть соседние совпадения (list — в порядке показа): что из них выше, базой не определено. */
export const hasTies = (list: Ordered[]) => list.some((x, i) => i > 0 && x.order - list[i - 1].order <= EPS);

/**
 * Разложить открытые задачи группы по новому порядку. list — вся группа в порядке показа, fixed — выполненная, стоит на своём месте;
 * next — id открытых в новом порядке. Значения те же, меняются местами; при совпадениях группа сначала нумеруется с шагом 1 от первого.
 * Возвращает только то, что изменилось: повторная сортировка ничего не пишет.
 */
export function permute(list: (Ordered & { fixed: boolean })[], next: string[]): OrderChange[] {
  const values = hasTies(list) ? list.map((_, i) => list[0].order + i) : list.map((x) => x.order);
  const was = new Map(list.map((x) => [x.id, x.order]));
  let k = 0;
  return list.map((x, i) => ({ id: x.fixed ? x.id : next[k++], order: values[i] })).filter((c) => was.get(c.id) !== c.order);
}

export type SortBy = 'estimate' | 'created';

/** Открытые задачи группы (в текущем порядке) по критерию. Без оценки — всегда в конце; при равенстве порядок прежний. */
export function sortedBy(list: Task[], by: SortBy, desc: boolean): Task[] {
  const key = (t: Task) => (by === 'estimate' ? t.estimate_min : Date.parse(t.created_at));
  return [...list].sort((a, b) => {
    const x = key(a), y = key(b);
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return desc ? y - x : x - y;
  });
}

/** Свой порядок: названные — в порядке списка ids, остальные — ниже, в текущем порядке. */
export function sortedAs(list: Task[], ids: string[]): Task[] {
  const at = new Map(ids.map((id, i) => [id, i]));
  return [...list].sort((a, b) => (at.get(a.id) ?? ids.length) - (at.get(b.id) ?? ids.length));
}
