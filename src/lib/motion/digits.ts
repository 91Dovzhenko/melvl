// Смена числа по знакам (пункт 7, вариант А): какие знаки меняются. Выравнивание — по правому краю:
// «9:45» → «10:00» — меняются все, знаков становится больше; «0 из 12» → «1 из 12» — один; «4:50» → «4:35» — два последних.

export type DigitSlot = {
  /** Позиция слева направо в выровненной строке. */
  i: number;
  /** Знак сейчас ('' — знака больше нет, ячейка схлопывается). */
  ch: string;
  /** Прежний знак ('' — знака не было, ячейка раскрывается). */
  old: string;
  changed: boolean;
};

export function diffDigits(prev: string, cur: string): DigitSlot[] {
  const n = Math.max(prev.length, cur.length);
  const out: DigitSlot[] = [];
  for (let i = 0; i < n; i++) {
    const a = prev[prev.length - n + i] ?? '';
    const c = cur[cur.length - n + i] ?? '';
    out.push({ i, ch: c, old: a, changed: a !== c });
  }
  return out;
}

/** Номера изменившихся знаков (для тестов и отладки). */
export const changedAt = (prev: string, cur: string) => diffDigits(prev, cur).filter((s) => s.changed).map((s) => s.i);
