// Пункт 6: окна выбора и меню. Mac — появление из своей кнопки (180, out, scale .97 → 1, точка роста — у кнопки),
// закрытие быстрее (120, scale .99). iPhone — нижний лист 380 --ease-drawer, уход 240; затемнение — прозрачностью.
// Открыто с клавиатуры (⌘S и т. п.) — без анимации, и закрывается так же.
// Окно снимает с экрана родитель (условный рендер), поэтому уход играет «призрак» — копия окна в том же месте,
// без событий и вне дерева доступности; оригинал уже удалён, фокус и клавиши работают сразу.
import { reducedMotion } from './reduced.ts';
import { DUR, EASE } from './tokens.ts';

/** Появление окна Mac. origin — точка роста в координатах окна (обычно у якоря). */
export function popIn(el: HTMLElement, origin: string) {
  const reduced = reducedMotion();
  el.animate(reduced ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'scale(0.97)' }, { opacity: 1, transform: 'none' }],
    { duration: reduced ? 150 : DUR.pop, easing: reduced ? EASE.color : EASE.out });
  el.style.transformOrigin = origin;
}

/** Уход: копия окна гаснет на месте. sheet — нижний лист iPhone (el — затемнение с листом внутри). */
export function popGhost(el: HTMLElement, sheet: boolean) {
  const reduced = reducedMotion();
  const ghost = el.cloneNode(true) as HTMLElement;
  ghost.classList.add('mo-ghost');
  ghost.removeAttribute('role');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  ghost.style.pointerEvents = 'none';
  // Прокрутка внутри листа — как была.
  const src = sheet ? el.querySelector<HTMLElement>('.sheet') : null;
  document.body.appendChild(ghost);
  const dst = sheet ? ghost.querySelector<HTMLElement>('.sheet') : null;
  if (src && dst) dst.scrollTop = src.scrollTop;
  let anim: Animation;
  if (sheet) {
    const d = reduced ? 150 : DUR.sheetOut;
    anim = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: d, easing: EASE.color, fill: 'forwards' });
    if (dst && !reduced) dst.animate([{ transform: 'none' }, { transform: 'translateY(100%)' }], { duration: d, easing: EASE.drawer, fill: 'forwards' });
  } else {
    anim = ghost.animate(reduced ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.99)' }],
      { duration: reduced ? 150 : DUR.popOut, easing: reduced ? EASE.color : EASE.out, fill: 'forwards' });
  }
  const done = () => ghost.remove();
  anim.finished.then(done, done);
  window.setTimeout(done, 600); // на случай, если анимация не доиграет (вкладка в фоне)
}
