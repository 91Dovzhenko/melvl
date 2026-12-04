// Пункт 15: окна по центру (.modal-scrim) и тост (.toast). Появление — CSS (motion.css, раздел 15).
// Уход: окна и тост снимает родитель условным рендером — их много и в разных файлах, поэтому уход ловим одним
// наблюдателем: снятый узел возвращается копией-призраком (без событий и фокуса) и доигрывает уход.
// Закрыли посреди появления — уход идёт от текущей точки, а не от покоя.
import { reducedMotion } from './reduced.ts';
import { BEZIER, DUR, EASE } from './tokens.ts';
import { bezier } from './ease.ts';

const easeOut = bezier(...BEZIER.out);
const drawer = bezier(...BEZIER.drawer);
const born = new WeakMap<Element, number>();

function ghostOf(el: HTMLElement) {
  const g = el.cloneNode(true) as HTMLElement;
  g.classList.add('mo-ghost');
  g.removeAttribute('role');
  g.setAttribute('aria-hidden', 'true');
  g.inert = true;
  document.body.appendChild(g);
  return g;
}
const done = (g: HTMLElement, a: Animation) => { const rm = () => g.remove(); a.finished.then(rm, rm); window.setTimeout(rm, 800); };

/** Окно по центру: окно гаснет 160 --ease-out (scale → .96), затемнение 160 ease. iPhone (.sheet-mode) — лист вниз 240 --ease-drawer. */
function modalOut(el: HTMLElement) {
  const reduced = reducedMotion();
  const sheet = el.classList.contains('sheet-mode');
  const t = born.has(el) ? performance.now() - born.get(el)! : Infinity;
  const inMs = sheet ? DUR.sheet : DUR.modal;
  const k = Math.min(1, t / inMs); // доля появления, что успела сыграть
  const g = ghostOf(el);
  const win = g.querySelector<HTMLElement>(':scope > .modal, :scope > [role="dialog"], :scope > *');
  const scrimFrom = Math.min(1, t / (sheet ? DUR.sheet : 200));
  const ms = sheet ? DUR.sheetOut : DUR.modalOut;
  if (win && !reduced) {
    if (sheet) {
      const y = 100 * (1 - drawer(k));
      win.animate([{ transform: `translateY(${y}%)` }, { transform: 'translateY(100%)' }], { duration: ms, easing: EASE.drawer, fill: 'forwards' });
    } else {
      const p = easeOut(k);
      win.animate([{ opacity: p, transform: `scale(${0.96 + 0.04 * p})` }, { opacity: 0, transform: 'scale(0.96)' }], { duration: ms, easing: EASE.out, fill: 'forwards' });
    }
  }
  done(g, g.animate([{ opacity: scrimFrom }, { opacity: 0 }], { duration: reduced ? 150 : ms, easing: EASE.color, fill: 'forwards' }));
}

/** Тост: сам ушёл — вниз 220 --ease-out; его вытеснил новый — вверх на 10 px с размытием, 220. */
function toastOut(el: HTMLElement, replaced: boolean) {
  const reduced = reducedMotion();
  const g = ghostOf(el);
  const to = reduced ? { opacity: 0 } : replaced
    ? { opacity: 0, translate: '0 -10px', filter: 'blur(2px)' }
    : { opacity: 0, translate: '0 16px', scale: '0.97', filter: 'blur(2px)' };
  const from = reduced ? { opacity: 1 } : { opacity: 1, translate: '0 0', scale: '1', filter: 'blur(0px)' };
  done(g, g.animate([from, to], { duration: reduced ? 150 : DUR.toastOut, easing: reduced ? EASE.color : EASE.out, fill: 'forwards' }));
}

export function installExits() {
  if (typeof MutationObserver === 'undefined') return;
  const isOurs = (n: Node): n is HTMLElement => n instanceof HTMLElement && !n.classList.contains('mo-ghost');
  new MutationObserver((recs) => {
    let toastAdded = false;
    for (const r of recs) for (const n of r.addedNodes) {
      if (!isOurs(n)) continue;
      for (const el of [n, ...n.querySelectorAll('.modal-scrim')]) if (el.classList.contains('modal-scrim')) born.set(el, performance.now());
      if (n.classList.contains('toast') || n.querySelector('.toast')) toastAdded = true;
    }
    for (const r of recs) for (const n of r.removedNodes) {
      if (!isOurs(n) || n.isConnected) continue;
      const modals = n.classList.contains('modal-scrim') ? [n] : [...n.querySelectorAll<HTMLElement>('.modal-scrim')];
      // Окно уходит вместе с разделом (смена адреса) — тоже гаснет: так же, как закрытие.
      for (const m of modals) modalOut(m);
      const toast = n.classList.contains('toast') ? n : n.querySelector<HTMLElement>(':scope > .toast');
      if (toast) toastOut(toast, toastAdded || !!document.querySelector('.toast:not(.mo-ghost)'));
    }
  }).observe(document.body, { childList: true, subtree: true });
}
