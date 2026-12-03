// Пункт 5: переключатель «По проектам / Списком». Белая плашка переезжает под выбранный вариант (240, in-out),
// цвет подписи меняется за 240 ease; список коротко проявляется в новом виде (180 ease) — только при смене.
// Первый показ и «Уменьшить движение» — плашка встаёт сразу.
import { useLayoutEffect, useRef } from 'react';
import { reducedMotion } from './reduced.ts';
import { EASE } from './tokens.ts';

/** Плашка под нажатой кнопкой: seg — контейнер .seg, plate — span.mo-seg-plate внутри. */
export function useSegPlate(value: string) {
  const seg = useRef<HTMLDivElement>(null);
  const plate = useRef<HTMLSpanElement>(null);
  const first = useRef(true);
  useLayoutEffect(() => {
    const box = seg.current, p = plate.current;
    const btn = box?.querySelector<HTMLElement>('button[aria-pressed="true"]');
    if (!box || !p || !btn) return;
    const instant = first.current || reducedMotion();
    first.current = false;
    p.style.transition = instant ? 'none' : '';
    p.style.width = btn.offsetWidth + 'px';
    p.style.transform = `translateX(${btn.offsetLeft - p.offsetLeft}px)`;
    if (instant) { void p.offsetWidth; p.style.transition = ''; }
  }, [value]);
  // Ширина кнопок поменялась (догрузился шрифт, iPhone) — плашка встаёт по ним сразу.
  useLayoutEffect(() => {
    const box = seg.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const p = plate.current, btn = box.querySelector<HTMLElement>('button[aria-pressed="true"]');
      if (!p || !btn || p.getAnimations().length) return;
      const w = btn.offsetWidth + 'px', tr = `translateX(${btn.offsetLeft - p.offsetLeft}px)`;
      if (p.style.width === w && p.style.transform === tr) return;
      p.style.transition = 'none'; p.style.width = w; p.style.transform = tr; void p.offsetWidth; p.style.transition = '';
    });
    ro.observe(box);
    return () => ro.disconnect();
  }, []);
  return { seg, plate };
}

/** Список в новом виде проявляется — только при смене значения, не при заходе. */
export function useFadeOnChange(value: string) {
  const el = useRef<HTMLDivElement>(null);
  const prev = useRef(value);
  useLayoutEffect(() => {
    if (prev.current === value) return;
    prev.current = value;
    el.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: EASE.color });
  }, [value]);
  return el;
}
