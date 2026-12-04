// Пункт 14: блоки дня в «Времени». Всё — только от моего действия (isLocal) и в том же дне.
// Блок — вид над слотами (одинаковые соседи — один блок), поэтому сравниваем блоки до и после правки по слотам.
import { motionOrigin } from './origin.ts';
import { reducedMotion } from './reduced.ts';
import { EASE } from './tokens.ts';

/** Блок появляется и схлопывается — 160 мс; прилипание к сетке — 120 мс (прототип 14). */
const BLOCK_IN = 160;
const SNAP = 120;

export type BlockSnap = { start: number; end: number; key: string; bg: string; shadow: string; el: HTMLElement };

/** Снимок блоков списка: data-start / data-end / data-key на .day-block. */
export function snapBlocks(list: HTMLElement | null): BlockSnap[] {
  if (!list) return [];
  return [...list.querySelectorAll<HTMLElement>('.day-block[data-start]')].map((el) => ({
    start: +el.dataset.start!, end: +el.dataset.end!, key: el.dataset.key!, bg: el.style.background, shadow: el.style.boxShadow, el,
  }));
}

/**
 * Сравнить блоки до и после правки и сыграть:
 * новый блок на пустом месте — из точки клика: opacity и scaleY .9 → 1, 160 --ease-out;
 * тот же блок с другой категорией — цвет 200 ease; блок исчез целиком — схлопывание: opacity → 0, scaleY .9, 160 --ease-out.
 * «Уменьшить движение» — проявление и угасание на месте, цвет — та же смена 200 ease.
 * originY — точка клика от верха списка (px), rowH — высота слота.
 */
export function playBlocks(list: HTMLElement, before: BlockSnap[], after: BlockSnap[], originY: number | null, rowH: number) {
  if (!motionOrigin.isLocal()) return;
  const reduced = reducedMotion();
  const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start < b.end && b.start < a.end;
  for (const b of after) {
    const was = before.filter((p) => overlaps(p, b));
    if (!was.length) {
      const y = originY === null ? 0 : Math.max(0, Math.min((b.end - b.start) * rowH, originY - b.start * rowH));
      b.el.animate(reduced ? [{ opacity: 0, offset: 0 }] : [{ opacity: 0, transform: 'scaleY(0.9)', transformOrigin: `50% ${y}px`, offset: 0 }],
        { duration: reduced ? 160 : BLOCK_IN, easing: reduced ? EASE.color : EASE.out });
    } else if (was.length === 1 && was[0].start === b.start && was[0].end === b.end && was[0].key !== b.key) {
      b.el.animate([{ background: was[0].bg, boxShadow: was[0].shadow, offset: 0 }], { duration: 200, easing: EASE.color });
    }
  }
  for (const p of before) {
    if (after.some((b) => overlaps(p, b))) continue;
    const ghost = p.el.cloneNode(true) as HTMLElement;
    ghost.classList.add('mo-ghost');
    ghost.setAttribute('aria-hidden', 'true');
    Object.assign(ghost.style, { position: 'absolute', left: '0', right: '0', top: p.start * rowH + 'px', zIndex: '1' });
    list.appendChild(ghost);
    const a = ghost.animate(reduced ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scaleY(0.9)' }],
      { duration: BLOCK_IN, easing: reduced ? EASE.color : EASE.out, fill: 'forwards' });
    const done = () => ghost.remove();
    a.finished.then(done, done);
    window.setTimeout(done, 600);
  }
}

/** Отпустили ручку: пунктир от места пальца/курсора прилипает к сетке, 120 --ease-out. «Уменьшить движение» — встаёт сразу. */
export function snapFrame(list: HTMLElement, from: { top: number; height: number }, to: { top: number; height: number }) {
  if (reducedMotion() || (from.top === to.top && from.height === to.height)) return;
  const f = document.createElement('div');
  f.className = 'day-preview mo-ghost';
  f.setAttribute('aria-hidden', 'true');
  Object.assign(f.style, { top: to.top + 'px', height: to.height + 'px' });
  list.appendChild(f);
  const a = f.animate([{ top: from.top + 'px', height: from.height + 'px' }, { top: to.top + 'px', height: to.height + 'px', opacity: 1 }, ],
    { duration: SNAP, easing: EASE.out, fill: 'forwards' });
  const done = () => f.remove();
  a.finished.then(() => f.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: EASE.color, fill: 'forwards' }).finished.then(done, done), done);
  window.setTimeout(done, 600);
}
