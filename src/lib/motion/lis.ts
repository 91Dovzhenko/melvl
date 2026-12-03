// Пункт 4: какие строки «переехали», а какие только подвинулись. Порядок до и после — индексы;
// строки вне наибольшей возрастающей подпоследовательности сменили место относительно соседей.

/** Индексы элементов `seq`, которые входят в одну из наибольших возрастающих подпоследовательностей. */
export function lisKeep(seq: number[]): Set<number> {
  const tails: number[] = []; // индекс в seq последнего элемента цепочки длины i+1
  const prev: number[] = new Array(seq.length).fill(-1);
  for (let i = 0; i < seq.length; i++) {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (seq[tails[m]] < seq[i]) lo = m + 1; else hi = m; }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const keep = new Set<number>();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) keep.add(i);
  return keep;
}

/**
 * Ключи, сменившие место. before/after — ключи по порядку на экране до и после (только общие для обоих).
 * Одна строка ушла вниз через три — переехала она, а не три вверх.
 */
export function movedKeys(before: string[], after: string[]): Set<string> {
  const pos = new Map(before.map((k, i) => [k, i]));
  const common = after.filter((k) => pos.has(k));
  const keep = lisKeep(common.map((k) => pos.get(k)!));
  return new Set(common.filter((_, i) => !keep.has(i)));
}
