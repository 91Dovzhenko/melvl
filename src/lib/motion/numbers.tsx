// Пункты 7–8: цифры, полосы, кольца и перебор лимита. Всё — только от моего действия на этом устройстве:
// загрузка, Realtime, заход в раздел (смена адреса) — стоит. Холст: «7. Цифры и полосы» (вариант А), «8. Перебор лимита» (А).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motionOrigin } from './origin.ts';
import { reducedMotion } from './reduced.ts';
import { DUR, EASE } from './tokens.ts';
import { diffDigits } from './digits.ts';
import { bezier } from './ease.ts';
import { FlareLog, browserFlareStore } from './flare.ts';

/** Значение сменилось от моего действия (не при монтировании и не при смене раздела) — cb(прежнее значение) после перерисовки. */
export function useLocalChange<T>(value: T, cb: (was: T) => void) {
  const prev = useRef(value);
  const path = useRef(typeof location !== 'undefined' ? location.pathname : '');
  const fn = useRef(cb);
  fn.current = cb;
  useLayoutEffect(() => {
    const was = prev.current;
    prev.current = value;
    const now = location.pathname;
    const same = path.current === now;
    path.current = now;
    if (!Object.is(was, value) && same && motionOrigin.isLocal()) fn.current(was);
  }, [value]);
}

/**
 * Число, у которого сменяются только изменившиеся знаки: старый уезжает вверх (−55 %), новый приходит снизу,
 * с лёгким размытием; новый знак слева раскрывает себе место. 320 мс --ease-out (уход 256).
 * В покое — обычный текст (вид не меняется); разметка по знакам — только на время смены.
 */
export function Num({ value }: { value: string }) {
  const [anim, setAnim] = useState<{ prev: string; ver: number } | null>(null);
  const ver = useRef(0);
  const shown = useRef(value);
  useLocalChange(value, () => {
    // Прерывание: смена идёт от того, что было видно последним.
    ver.current++;
    setAnim({ prev: shown.current, ver: ver.current });
  });
  useLayoutEffect(() => { shown.current = value; });
  useEffect(() => {
    if (!anim) return;
    const t = window.setTimeout(() => setAnim(null), DUR.num + 40);
    return () => window.clearTimeout(t);
  }, [anim]);
  if (!anim || anim.prev === value) return <>{value}</>;
  return (
    <span className="mo-dg" aria-label={value}>
      {diffDigits(anim.prev, value).map((s) => s.changed ? (
        <span key={s.i + ':' + anim.ver} className={'mo-ds' + (!s.old ? ' mo-ds-grow' : '') + (!s.ch ? ' mo-ds-gone' : '')} aria-hidden="true">
          {s.old && <span className="mo-ds-o">{s.old}</span>}
          {s.ch ? <span className="mo-ds-n">{s.ch}</span> : <span className="mo-ds-keep">{s.old}</span>}
        </span>
      ) : <span key={s.i} className="mo-ds" aria-hidden="true">{s.ch}</span>)}
    </span>
  );
}

/** Полоса прогресса: ширина задаётся как раньше, дотягивание — scaleX от прежней видимой ширины (450, in-out). */
export function useBar(pct: number) {
  const ref = useRef<HTMLDivElement>(null);
  const lastW = useRef<number | null>(null);
  useLocalChange(pct, () => {
    const el = ref.current;
    const from = lastW.current;
    if (!el || from == null || reducedMotion()) return;
    for (const a of el.getAnimations()) a.cancel();
    const to = el.getBoundingClientRect().width;
    const o = { duration: DUR.bar, easing: EASE.inOut };
    if (to >= 1) el.animate([{ transform: `scaleX(${from / to})`, transformOrigin: 'left' }, { transform: 'none', transformOrigin: 'left' }], o);
    else el.animate([{ width: from + 'px' }, { width: '0px' }], o); // до нуля масштабом не дотянуть
  });
  useLayoutEffect(() => {
    // Видимая ширина (с учётом идущего дотягивания) — точка отсчёта для следующей смены.
    const el = ref.current;
    if (el) lastW.current = el.getBoundingClientRect().width;
  });
  return ref;
}

/** Кольцо: длина дуги дотягивается (450, in-out), цвет при переборе — 300 ease, без всполоха. */
export function useRingMotion(progress: number, len: number, over: boolean) {
  const arc = useRef<SVGCircleElement>(null);
  const track = useRef<SVGCircleElement>(null);
  const shownP = useRef(progress);
  useLocalChange(progress, () => {
    const el = arc.current;
    if (!el || reducedMotion()) return;
    el.getAnimations().forEach((a) => a.id === 'mo-ring' && a.cancel());
    const dash = (p: number) => `${(p * len).toFixed(2)} ${len.toFixed(2)}`;
    el.animate([{ strokeDasharray: dash(shownP.current) }, { strokeDasharray: dash(progress) }], { duration: DUR.bar, easing: EASE.inOut, id: 'mo-ring' });
  });
  useLayoutEffect(() => { shownP.current = progress; });
  useColorFade(arc, over, 300);
  useColorFade(track, over, 300);
  return { arc, track };
}

/**
 * Смена цвета элемента (stroke у SVG, color у текста) от моего действия — из прежнего цвета, ms мс ease.
 * Прежний цвет запоминаем после каждой перерисовки.
 */
export function useColorFade(ref: React.RefObject<Element | null>, key: unknown, ms: number, prop?: 'color' | 'stroke') {
  const last = useRef<string | null>(null);
  const target = useRef<string | null>(null);
  const tween = useRef<{ raf: number; el: HTMLElement } | null>(null);
  const propOf = (el: Element) => prop ?? (el instanceof SVGElement ? 'stroke' : 'color');
  const busy = (el: Element) => !!tween.current || el.getAnimations().some((a) => a.id === 'mo-color' && a.playState === 'running');
  const stopTween = () => {
    const t = tween.current;
    if (!t) return;
    cancelAnimationFrame(t.raf);
    t.el.style.removeProperty('color');
    tween.current = null;
  };
  useLocalChange(key, () => {
    const el = ref.current;
    if (!el || last.current == null) return;
    const p = propOf(el);
    stopTween();
    el.getAnimations().forEach((a) => a.id === 'mo-color' && a.cancel());
    const to = getComputedStyle(el)[p];
    target.current = to;
    if (to === last.current) return;
    if (p === 'color' && el instanceof HTMLElement) {
      // Цвет перебора задан с !important (.over-num): ни анимация, ни переход его не перебивают надёжно.
      // Ведём цвет сами: инлайн с !important на время смены, потом снимаем.
      const a = rgb(last.current), b = rgb(to);
      if (!a || !b) return;
      const ease = colorEase, t0 = performance.now();
      const step = (now: number) => {
        const k = ease(Math.min(1, (now - t0) / ms));
        el.style.setProperty('color', `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join(', ')})`, 'important');
        if (k < 1 && tween.current) tween.current.raf = requestAnimationFrame(step);
        else stopTween();
      };
      tween.current = { raf: requestAnimationFrame(step), el };
      el.style.setProperty('color', last.current, 'important');
      return;
    }
    el.animate([{ [p]: last.current }, { [p]: to }], { duration: ms, easing: EASE.color, id: 'mo-color' });
  });
  useLayoutEffect(() => {
    // Запоминаем итоговый цвет, а не промежуточный кадр идущей смены.
    const el = ref.current;
    if (el) last.current = busy(el) && target.current ? target.current : getComputedStyle(el)[propOf(el)];
  });
  useEffect(() => stopTween, []);
}

/** ease = cubic-bezier(0.25, 0.1, 0.25, 1). */
const colorEase = bezier(0.25, 0.1, 0.25, 1);
const rgb = (c: string) => { const m = c.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/); return m ? [+m[1], +m[2], +m[3]] : null; };

let flares: FlareLog | null = null;
const flareLog = () => (flares ??= new FlareLog(browserFlareStore()));

/**
 * Цифра проекта или области, которая может перебрать лимит (пункт 8, вариант А). Цвет — 220 ease в обе стороны;
 * первый за день перебор на этот проект / область — рост 1 → 1,06 → 1 и терракотовый ореол, 700 мс --ease-out, пик на 22 %.
 * «Уменьшить движение» — только ореол.
 */
export function useOverFlare<E extends HTMLElement>(id: string | undefined, over: boolean, today: string) {
  const ref = useRef<E>(null);
  useColorFade(ref, over, 220, 'color');
  useLocalChange(over, (was) => {
    const el = ref.current;
    if (!el || !id || !flareLog().shouldFlare(id, today, was, over)) return;
    const reduced = reducedMotion();
    const glow = (a: number, b: number) => `0 0 ${b}px rgba(182, 85, 58, ${a})`;
    el.animate(reduced
      ? [{ textShadow: glow(0, 0) }, { textShadow: glow(0.4, 14), offset: 0.25 }, { textShadow: glow(0, 18) }]
      : [{ transform: 'scale(1)', transformOrigin: '50% 60%', textShadow: glow(0, 0) }, { transform: 'scale(1.06)', transformOrigin: '50% 60%', textShadow: glow(0.45, 14), offset: 0.22 }, { transform: 'scale(1)', transformOrigin: '50% 60%', textShadow: glow(0, 18) }],
    { duration: DUR.glow, easing: EASE.out });
  });
  return ref;
}
