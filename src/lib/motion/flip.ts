// Пункт 4: переезд строк по экрану (FLIP). Перед моим изменением (motionOrigin.onLocal) снимаем положения
// всех элементов списка ([data-flip-key] — обёртки PresenceItem); после перерисовки (useFlip в оболочке —
// её layout-эффект идёт последним, после всех списков) сдвигаем их transform'ом из старого места в новое.
// Строка, ушедшая из одной группы и появившаяся в другой на экране, — переезд: уход и раскрытие по пункту 2
// отменяются, строка едет и коротко подсвечивается. Далёкая цель (вне экрана) — уход по пункту 2, как есть.
// Перетаскивание сажает строки своим FLIP (dnd.tsx) и меняет данные в quietly — сюда не попадает.
import { useLayoutEffect } from 'react';
import { motionOrigin } from './origin.ts';
import { reducedMotion } from './reduced.ts';
import { DUR, EASE } from './tokens.ts';
import { movedKeys } from './lis.ts';

type Snap = { path: string; at: number; rects: Map<string, { top: number; list: string | null; order: number }> };

let snap: Snap | null = null;
let suppressed = false;

const listOf = (el: Element) => el.parentElement?.closest('[data-flip-list]')?.getAttribute('data-flip-list') ?? null;
const isGone = (el: Element) => !!el.closest('.mo-out');

function take() {
  if (suppressed || typeof document === 'undefined') return;
  const now = performance.now();
  // Несколько правок в одном действии — снимок один, по первой.
  if (snap && now - snap.at < 50) return;
  const rects: Snap['rects'] = new Map();
  let order = 0;
  for (const el of document.querySelectorAll<HTMLElement>('[data-flip-key]')) {
    if (isGone(el)) continue;
    rects.set(el.dataset.flipKey!, { top: el.getBoundingClientRect().top, list: listOf(el), order: order++ });
  }
  snap = { path: location.pathname, at: now, rects };
}

/** Подключить снимки к метке «моё действие». */
export function installFlip() { motionOrigin.onLocal = take; }

/** Изменение без переезда (смена вида «По проектам / Списком» — пункт 5). */
export function withoutFlip(fn: () => void) {
  suppressed = true;
  try { fn(); } finally { suppressed = false; }
}

const FLIP_ID = 'mo-flip';

/** Мгновенно поставить элемент PresenceItem в итоговое состояние (отменить раскрытие). */
function settle(el: HTMLElement) {
  el.classList.add('mo-snap');
  void el.offsetHeight;
  el.classList.remove('mo-moving', 'mo-snap');
}

/** Новая группа под переехавшую строку: всё, кроме строк, проявляется (заголовок). */
function fadeAround(group: HTMLElement, reduced: boolean) {
  const inner = group.firstElementChild as HTMLElement | null;
  if (!inner) return;
  const walk = (node: Element) => {
    for (const ch of node.children) {
      if (ch.querySelector('[data-flip-key]')) walk(ch);
      else if (!(ch as HTMLElement).dataset.flipKey) ch.animate([{ opacity: 0 }, { opacity: 1 }], { duration: reduced ? 150 : 200, easing: EASE.color, id: FLIP_ID });
    }
  };
  walk(inner);
}

function run(s: Snap) {
  const reduced = reducedMotion();
  const vh = window.innerHeight;
  const all = [...document.querySelectorAll<HTMLElement>('[data-flip-key]')];
  const live = new Map<string, HTMLElement>();
  const gone = new Map<string, HTMLElement>();
  for (const el of all) (isGone(el) ? gone : live).set(el.dataset.flipKey!, el);

  // 1. Переезды между группами: ушла здесь, появилась там, и там — на экране.
  const crossed = new Set<string>();
  for (const [key, el] of live) {
    const old = gone.get(key);
    const was = s.rects.get(key);
    if (!old || !was) continue;
    const r = el.getBoundingClientRect();
    if (r.top > vh || r.top + Math.max(r.height, 28) < 0) continue; // далеко — уход по пункту 2
    crossed.add(key);
    old.classList.add('mo-gone');
    if (el.classList.contains('mo-moving')) settle(el);
    // Строка открыла новую группу: группа встаёт сразу, её заголовок проявляется.
    const group = el.parentElement?.closest<HTMLElement>('[data-flip-key]');
    if (group && group.classList.contains('mo-moving') && !s.rects.has(group.dataset.flipKey!)) {
      settle(group);
      fadeAround(group, reduced);
    }
  }

  // 2. Сдвиги. Прерывание: прежний переезд снимается, отсчёт — от того места, где строка была видна в момент снимка.
  const dy = new Map<HTMLElement, number>();
  for (const [key, el] of live) {
    const was = s.rects.get(key);
    if (!was) continue;
    if (el.classList.contains('mo-moving') && !crossed.has(key)) continue; // раскрывается или возвращается по пункту 2
    for (const a of el.getAnimations()) if (a.id === FLIP_ID) a.cancel();
  }
  for (const [key, el] of live) {
    const was = s.rects.get(key);
    if (!was || (el.classList.contains('mo-moving') && !crossed.has(key))) continue;
    const d = was.top - el.getBoundingClientRect().top;
    if (Math.abs(d) >= 1) dy.set(el, d);
  }

  // Переехали: сменили группу или место относительно соседей (а не те, кого подвинули).
  const before = [...s.rects.entries()].filter(([k]) => live.has(k) && !crossed.has(k)).sort((a, b) => a[1].order - b[1].order).map(([k]) => k);
  const after = all.filter((el) => !isGone(el) && s.rects.has(el.dataset.flipKey!) && !crossed.has(el.dataset.flipKey!)).map((el) => el.dataset.flipKey!);
  const moved = new Set([...crossed, ...movedKeys(before, after)]);

  for (const [el, d] of dy) {
    // Вложенные (строка внутри сдвинутой группы) — только свой сдвиг, без двойного.
    const parent = el.parentElement?.closest<HTMLElement>('[data-flip-key]');
    const rel = d - (parent ? dy.get(parent) ?? 0 : 0);
    const key = el.dataset.flipKey!;
    if (reduced) {
      // «Уменьшить движение»: без переезда — переехавшая строка проявляется на новом месте.
      if (moved.has(key)) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: EASE.color, id: FLIP_ID });
      continue;
    }
    if (Math.abs(rel) >= 1) el.animate([{ transform: `translateY(${rel}px)` }, { transform: 'none' }], { duration: DUR.move, easing: EASE.inOut, id: FLIP_ID });
  }
  if (reduced) for (const key of crossed) if (!dy.has(live.get(key)!)) live.get(key)!.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: EASE.color, id: FLIP_ID });

  // Подсветка переехавшей: держится, пока едет, и гаснет за 320 мс.
  for (const key of moved) {
    const el = live.get(key);
    const row = el?.querySelector<HTMLElement>('.row');
    // Выделенная строка уже этого цвета — переезда и выделения достаточно, подсветку не играем.
    if (!row || row.classList.contains('selected')) continue;
    for (const a of row.getAnimations()) if (a.id === FLIP_ID) a.cancel();
    const hold = reduced ? 0 : DUR.move;
    row.animate([{ backgroundColor: '#F5FBE6', offset: 0 }, { backgroundColor: '#F5FBE6', offset: hold / (hold + DUR.move) }, { backgroundColor: getComputedStyle(row).backgroundColor }],
      { duration: hold + DUR.move, easing: EASE.color, id: FLIP_ID });
  }
}

/** В оболочке приложения: после каждой перерисовки от данных — доиграть снимок, если он есть. */
export function useFlip(dataVersion: unknown) {
  useLayoutEffect(() => {
    const s = snap;
    snap = null;
    if (!s || s.path !== location.pathname || performance.now() - s.at > 500) return;
    run(s);
  }, [dataVersion]);
}
