// Пункты 9–11: моменты роста — набегание часов, полоски навыка, пружина уровня, ореол.
// Играют только при показе плашки или экрана, а их показывает только моё действие (отметка задачи).
import { useEffect, useLayoutEffect, useState } from 'react';
import { reducedMotion } from './reduced.ts';
import { BEZIER, DUR, EASE } from './tokens.ts';
import { bezier } from './ease.ts';
import { diffDigits } from './digits.ts';

const easeOut = bezier(...BEZIER.out);

/** Набегание числа: textContent элемента от from до to за --dur-count 800 мс --ease-out, старт +delay. Возвращает отмену (ставит итог). */
export function countUp(el: HTMLElement, from: number, to: number, fmt: (n: number) => string, delay = 120): () => void {
  // Пишем в тот же текстовый узел, что держит React (иначе его следующее обновление уйдёт в отцепленный узел).
  const set = (v: string) => { const n = el.firstChild; if (n && n.nodeType === Node.TEXT_NODE && !n.nextSibling) n.nodeValue = v; else el.textContent = v; };
  if (from === to || reducedMotion()) { set(fmt(to)); return () => {}; }
  set(fmt(from));
  let raf = 0;
  const t0 = performance.now() + delay;
  const step = (now: number) => {
    const k = Math.max(0, Math.min(1, (now - t0) / DUR.count));
    set(fmt(from + (to - from) * easeOut(k)));
    if (k < 1) raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return () => { cancelAnimationFrame(raf); set(fmt(to)); };
}

/**
 * То же для элемента без детей в разметке — текст пишем только отсюда (перерисовка React его не трогает).
 * ver — новая смена; «Уменьшить движение» — сразу итог.
 */
export function useCountUp(ref: React.RefObject<HTMLElement | null>, from: number, to: number, ver: unknown, fmt: (n: number) => string, delay = 120) {
  useLayoutEffect(() => {
    const el = ref.current;
    return el ? countUp(el, from, to, fmt, delay) : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ver]);
}

/**
 * Полоска: в разметке ширина to (доля 0…1); дотягивается scaleX от прежней доли from, ms --ease-in-out, старт +delay.
 * До нуля масштабом не дотянуть — тогда ширина. «Уменьшить движение» — встаёт сразу.
 */
export function barFrom(el: HTMLElement | null, from: number, to: number, delay: number, ms: number = DUR.bar) {
  if (!el || from === to || reducedMotion()) return;
  for (const a of el.getAnimations()) a.cancel();
  const o: KeyframeAnimationOptions = { duration: ms, delay, easing: EASE.inOut, fill: 'backwards' };
  if (to > 0) el.animate([{ transform: `scaleX(${from / to})`, transformOrigin: 'left' }, { transform: 'none', transformOrigin: 'left' }], o);
  else el.animate([{ width: `${from * 100}%` }, { width: '0%' }], o);
}

/** Ореол уровня (.m-aura): opacity 0 → 1, scale .6 → 1.18 → 1, --dur-glow 700 --ease-out. «Уменьшить движение» — проявление. */
export function auraIn(el: Element | null, delay: number) {
  if (!el) return;
  const reduced = reducedMotion();
  el.animate(reduced
    ? [{ opacity: 0 }, { opacity: 1 }]
    : [{ opacity: 0, transform: 'scale(0.6)' }, { opacity: 1, transform: 'scale(1.18)', offset: 0.35 }, { opacity: 1, transform: 'scale(1)' }],
  { duration: reduced ? 200 : DUR.glow, delay, easing: reduced ? EASE.color : EASE.out, fill: 'backwards' });
}

/**
 * Число уровня при показе: старое уезжает вверх (−60 %) с размытием, новое приходит снизу по пружине
 * (--ease-spring, 620 мс), старт +delay. В покое — обычный текст.
 */
export function Roll({ from, to, delay }: { from: string; to: string; delay: number }) {
  const [done, setDone] = useState(from === to);
  useEffect(() => {
    if (done) return;
    const t = window.setTimeout(() => setDone(true), delay + DUR.spring + 40);
    return () => window.clearTimeout(t);
  }, [done, delay]);
  if (done) return <>{to}</>;
  return (
    <span className="mo-dg mo-spr" aria-label={to} style={{ '--dd': `${delay}ms` } as React.CSSProperties}>
      {diffDigits(from, to).map((s) => s.changed ? (
        <span key={s.i} className={'mo-ds' + (!s.old ? ' mo-ds-grow' : '') + (!s.ch ? ' mo-ds-gone' : '')} aria-hidden="true">
          {s.old && <span className="mo-ds-o">{s.old}</span>}
          {s.ch ? <span className="mo-ds-n">{s.ch}</span> : <span className="mo-ds-keep">{s.old}</span>}
        </span>
      ) : <span key={s.i} className="mo-ds" aria-hidden="true">{s.ch}</span>)}
    </span>
  );
}

/**
 * Каскад появления: из opacity 0 и сдвига (и масштаба) в покой, ms --ease-out, старт +delay.
 * Один ключевой кадр «из» (offset 0; без него одиночный кадр считается конечным) — конец берётся из стиля элемента (приглушённые строки остаются приглушёнными).
 * «Уменьшить движение» — только прозрачность, очередь та же.
 */
export function riseIn(el: Element | null, delay: number, { y = 6, scale = 1, ms = 260 }: { y?: number; scale?: number; ms?: number } = {}) {
  if (!el) return;
  const reduced = reducedMotion();
  const from = reduced ? { opacity: 0 } : { opacity: 0, transform: `translateY(${y}px)${scale !== 1 ? ` scale(${scale})` : ''}` };
  el.animate([{ ...from, offset: 0 }], { duration: reduced ? 200 : ms, delay, easing: reduced ? EASE.color : EASE.out, fill: 'backwards' });
}

/** Карточка поздравления (пункт 11): translateY(8px) scale(.96) → 0, 320 мс. */
export const cardIn = (el: Element | null, delay: number) => riseIn(el, delay, { y: 8, scale: 0.96, ms: 320 });

/** Часы «+17:10» из текста элемента (для набегания из нуля); «—» и прочее — null. */
export const parseHM = (t: string | null) => { const m = t?.match(/^\+(\d+):(\d\d)$/); return m ? +m[1] * 60 + +m[2] : null; };

/** Пункт 12: шаг очереди навыков 0 / 70 / 130 / 180 … — шаг чуть сжимается (не меньше 20). */
export const introAt = (i: number) => { let t = 0; for (let k = 0; k < i; k++) t += Math.max(20, 70 - 10 * k); return t; };

/** Пункт 12: полоса уровня в момент нового уровня — до конца за 260, сброс в 0, до нового значения за 260. */
export const LEVEL_FILL = 260;

/**
 * Дуга-кольцо прогресса (stroke-dasharray «длина окружность»): от прежней доли к новой.
 * Без нового уровня — 450 --ease-in-out; с новым — до конца 260, сброс, до нового 260. «Уменьшить движение» — сразу новое.
 */
export function arcGrow(circle: SVGElement | null, from: number, to: number, leveled: boolean, delay: number) {
  if (!circle || reducedMotion()) return;
  const c = parseFloat((circle.getAttribute('stroke-dasharray') ?? '').split(' ')[1] ?? '');
  if (!c) return;
  const d = (p: number) => `${(p * c).toFixed(2)} ${c.toFixed(2)}`;
  const kf: Keyframe[] = leveled
    ? [{ strokeDasharray: d(from), easing: EASE.inOut }, { strokeDasharray: d(1), offset: 0.5 }, { strokeDasharray: d(0), offset: 0.5, easing: EASE.inOut }, { strokeDasharray: d(to) }]
    : [{ strokeDasharray: d(from), easing: EASE.inOut }, { strokeDasharray: d(to) }];
  circle.animate(kf, { duration: leveled ? LEVEL_FILL * 2 : DUR.bar, delay, easing: 'linear', fill: 'backwards' });
}

/**
 * Чистое лаймовое кольцо вокруг узла: box-shadow 0 → 12 px, гаснет, --dur-glow 700 --ease-out (поверх своей тени).
 * «Уменьшить движение» — статичное кольцо 3 px проявляется и гаснет.
 */
export function ringGlow(el: Element | null, delay: number) {
  if (!el) return;
  const base = getComputedStyle(el).boxShadow;
  const b = base && base !== 'none' ? base + ', ' : '';
  const reduced = reducedMotion();
  const kf = reduced
    ? [{ boxShadow: b + '0 0 0 3px rgba(197, 242, 90, 0)' }, { boxShadow: b + '0 0 0 3px rgba(197, 242, 90, 0.6)', offset: 0.3 }, { boxShadow: b + '0 0 0 3px rgba(197, 242, 90, 0)' }]
    : [{ boxShadow: b + '0 0 0 0 rgba(197, 242, 90, 0.75)' }, { boxShadow: b + '0 0 0 12px rgba(197, 242, 90, 0)' }];
  el.animate(kf, { duration: DUR.glow, delay, easing: reduced ? EASE.color : EASE.out });
}

/**
 * Пункт 13, ступень взята (строка лестницы уже в виде «взята»): плитка с кубком — 140 мс (--dur-press),
 * кубок рисуется --dur-draw 240 --ease-out +50, строка один раз вспыхивает лаймом — 900 ease, пик на 25 %, и встаёт в свой вид.
 * «Уменьшить движение» — кубок проявляется, вспышка остаётся.
 */
export function stepTaken(row: HTMLElement | null) {
  if (!row) return;
  const reduced = reducedMotion();
  const tile = row.querySelector<HTMLElement>('.tro');
  const path = row.querySelector<SVGPathElement>('.tro path');
  const rest = getComputedStyle(row).boxShadow;
  const base = rest && rest !== 'none' ? rest : '0 0 0 0 rgba(197, 242, 90, 0)';
  row.animate([
    { boxShadow: '0 0 0 0 rgba(197, 242, 90, 0), 0 0 0 0 rgba(197, 242, 90, 0)' },
    { boxShadow: '0 0 0 3px rgba(197, 242, 90, 1), 0 0 30px 10px rgba(197, 242, 90, 0.8)', offset: 0.25 },
    { boxShadow: base.includes(',') ? base : base + ', 0 0 0 0 rgba(197, 242, 90, 0)' },
  ], { duration: 900, easing: EASE.color });
  if (reduced) {
    path?.animate([{ opacity: 0, offset: 0 }], { duration: 200, delay: 50, easing: EASE.color, fill: 'backwards' });
    return;
  }
  row.animate([{ backgroundColor: '#E9F7C8', offset: 0 }], { duration: DUR.press, easing: EASE.color });
  tile?.animate([{ opacity: 0, transform: 'scale(0.6)', offset: 0 }], { duration: DUR.press, easing: EASE.out, fill: 'backwards' });
  if (path) {
    path.setAttribute('pathLength', '1');
    const a = path.animate([{ strokeDasharray: '1 1', strokeDashoffset: 1 }, { strokeDasharray: '1 1', strokeDashoffset: 0 }],
      { duration: DUR.draw, delay: 50, easing: EASE.out, fill: 'backwards' });
    a.onfinish = a.oncancel = () => path.removeAttribute('pathLength');
  }
}

/**
 * Пункт 13, новый замер: отрезок линии до новой точки дорисовывается stroke-dashoffset 420 --ease-in-out,
 * точка scale .4 → 1 и opacity 260 --ease-out, когда линия почти дошла (+300). Точка не последняя — только точка.
 * «Уменьшить движение» — линия сразу, точка проявляется.
 */
export function measureIn(path: SVGPathElement | null, seg: number, dot: SVGElement | null) {
  const reduced = reducedMotion();
  if (path && seg > 0 && !reduced) {
    const L = path.getTotalLength();
    path.animate([{ strokeDasharray: `${L} ${L}`, strokeDashoffset: seg }, { strokeDasharray: `${L} ${L}`, strokeDashoffset: 0 }],
      { duration: 420, easing: EASE.inOut });
  }
  if (!dot) return;
  const lead = path && seg > 0 && !reduced ? 300 : 0;
  dot.style.transformBox = 'fill-box';
  dot.style.transformOrigin = 'center';
  dot.animate([reduced ? { opacity: 0, offset: 0 } : { opacity: 0, transform: 'scale(0.4)', offset: 0 }],
    { duration: reduced ? 200 : 260, delay: lead, easing: reduced ? EASE.color : EASE.out, fill: 'backwards' });
}
