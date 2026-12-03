// Строки уходят и появляются (пункт 2): ушедшая из данных строка остаётся в разметке на своём месте,
// пока не доиграет уход; вернувшаяся во время ухода — разворачивается с места (CSS-переход).

export type Entry<T> = {
  key: string;
  item: T;
  /** Строка ушла из данных и доигрывает уход. */
  exiting: boolean;
  /** Строка появилась от моего действия — раскрывается (читается при монтировании). */
  entering: boolean;
};

/**
 * Новый список с учётом уходящих. animate = false — всё мгновенно: ушедших нет, новых не раскрываем;
 * функция — решение по ключу (черновик новой задачи раскрывается и уходит всегда).
 * Уходящая встаёт после ближайшей предыдущей строки, которая ещё на экране (или в начало).
 */
export function reconcile<T>(prev: Entry<T>[], next: T[], keyOf: (x: T) => string, animateAll: boolean | ((key: string) => boolean)): Entry<T>[] {
  const anim = typeof animateAll === 'function' ? animateAll : () => animateAll;
  const before = new Map(prev.map((e) => [e.key, e]));
  const result: Entry<T>[] = next.map((item) => {
    const key = keyOf(item);
    const was = before.get(key);
    // Появилась впервые — раскрывается; вернулась во время ухода — переход развернётся сам.
    return { key, item, exiting: false, entering: anim(key) && !was };
  });
  const nextKeys = new Set(result.map((e) => e.key));
  for (let i = 0; i < prev.length; i++) {
    const e = prev[i];
    if (nextKeys.has(e.key) || !anim(e.key)) continue;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const idx = result.findIndex((r) => r.key === prev[j].key);
      if (idx >= 0) { at = idx + 1; break; }
    }
    result.splice(at, 0, { key: e.key, item: e.item, exiting: true, entering: false });
    nextKeys.add(e.key);
  }
  return result;
}

/** Убрать доигравшую строку (если за это время она не вернулась). */
export function dropExited<T>(list: Entry<T>[], key: string): Entry<T>[] {
  const i = list.findIndex((e) => e.key === key && e.exiting);
  return i < 0 ? list : [...list.slice(0, i), ...list.slice(i + 1)];
}
