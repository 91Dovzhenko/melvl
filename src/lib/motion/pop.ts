// Пункт 6: окна выбора и меню. Mac — появление из своей кнопки (180, out, scale .97 → 1, точка роста — у кнопки),
// закрытие быстрее (120, scale .99). iPhone — нижний лист 380 --ease-drawer, уход 240; затемнение — прозрачностью.
// Открыто с клавиатуры (⌘S и т. п.) — без анимации, и закрывается так же.
// Окно снимает с экрана родитель (условный рендер), поэтому уход играет «призрак» — копия окна в том же месте,
// без событий и вне дерева доступности; оригинал уже удалён, фокус и клавиши работают сразу.
import { useLayoutEffect, useRef } from 'react';
import { reducedMotion } from './reduced.ts';
import { DUR, EASE } from './tokens.ts';

/** Появление окна Mac. origin — точка роста в координатах окна (обычно у якоря). */
export function popIn(el: HTMLElement, origin: string) {
  const reduced = reducedMotion();
  el.animate(reduced ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'scale(0.97)' }, { opacity: 1, transform: 'none' }],
    { duration: reduced ? 150 : DUR.pop, easing: reduced ? EASE.color : EASE.out });
  el.style.transformOrigin = origin;
}

/** Уход «призраком»: копия el на том же месте играет anim(ghost) и удаляется. Оригинал уже снят родителем. */
export function ghostOut(el: HTMLElement, anim: (ghost: HTMLElement, reduced: boolean) => Animation, parent: HTMLElement = document.body) {
  const reduced = reducedMotion();
  const ghost = el.cloneNode(true) as HTMLElement;
  ghost.classList.add('mo-ghost');
  ghost.removeAttribute('role');
  ghost.removeAttribute('aria-modal');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  ghost.style.pointerEvents = 'none';
  (parent.isConnected ? parent : document.body).appendChild(ghost);
  const a = anim(ghost, reduced);
  const done = () => ghost.remove();
  a.finished.then(done, done);
  window.setTimeout(done, 800); // на случай, если анимация не доиграет (вкладка в фоне)
}

/**
 * Уход компонента, которого снимает родитель (условный рендер): при размонтировании — призрак.
 * StrictMode в разработке «снимает» и сразу возвращает — узел при этом остаётся в документе, призрака нет.
 */
export function useGhostExit(ref: React.RefObject<HTMLElement | null>, anim: (ghost: HTMLElement, reduced: boolean) => Animation, enabled = true, inPlace = false) {
  const play = useRef(anim);
  play.current = anim;
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !enabled) return;
    // inPlace — окно в потоке своего родителя (position: absolute): призрак кладём туда же, а не в body.
    const parent = inPlace && node.parentElement ? node.parentElement : document.body;
    return () => { queueMicrotask(() => { if (!node.isConnected) ghostOut(node, (g, r) => play.current(g, r), parent); }); };
  }, [enabled]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Нижний лист iPhone уходит вниз: затемнение гаснет, лист съезжает (240, --ease-drawer). sheetSel — лист внутри затемнения. */
export const sheetOut = (sheetSel: string) => (ghost: HTMLElement, reduced: boolean): Animation => {
  const d = reduced ? 150 : DUR.sheetOut;
  const sheet = ghost.querySelector<HTMLElement>(sheetSel);
  if (sheet && !reduced) sheet.animate([{ transform: 'none' }, { transform: 'translateY(100%)' }], { duration: d, easing: EASE.drawer, fill: 'forwards' });
  return ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: d, easing: EASE.color, fill: 'forwards' });
};

/** Окно Mac гаснет на месте (120, scale .99). */
export const popOut = (ghost: HTMLElement, reduced: boolean): Animation =>
  ghost.animate(reduced ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.99)' }],
    { duration: reduced ? 150 : DUR.popOut, easing: reduced ? EASE.color : EASE.out, fill: 'forwards' });

/** Плашка момента уходит вниз (200, обратное появлению: 10 px и scale .97). Сдвиг — отдельными translate/scale поверх своего transform. */
export const momentOut = (ghost: HTMLElement, reduced: boolean): Animation =>
  ghost.animate(reduced ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, translate: '0 0', scale: '1' }, { opacity: 0, translate: '0 10px', scale: '0.97' }],
    { duration: reduced ? 150 : 200, easing: reduced ? EASE.color : EASE.out, fill: 'forwards' });

/** Поздравление (пункт 11): всё вместе гаснет за 160 мс ease, без обратной очереди. */
export const fadeOut = (ghost: HTMLElement): Animation =>
  ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.modalOut, easing: EASE.color, fill: 'forwards' });
