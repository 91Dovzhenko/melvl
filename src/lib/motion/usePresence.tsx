// Хук и обёртка для пункта 2: строки и группы уходят и появляются по высоте (grid-template-rows 1fr ↔ 0fr) и прозрачности.
// Значения — в motion.css (.mo-item). Высота без замеров; строка внутри обрезается только во время движения,
// чтобы не мешать перетаскиванию (FLIP сдвигает строки transform'ом) и выпадающим чипам.
import { createContext, useContext, useEffect, useLayoutEffect, useReducer, useRef } from 'react';
import { motionOrigin } from './origin.ts';
import { reducedMotion } from './reduced.ts';
import { rowExitMs } from './tokens.ts';
import { dropExited, reconcile, type Entry } from './presence.ts';

type Opts = {
  /** Смена scope (другой раздел, другой проект) — без анимации: «заход в раздел — мгновенно». */
  scope?: string;
  /** Сейчас не анимировать ни уход, ни появление (например, идёт перетаскивание). */
  instant?: boolean;
  /** Эти ключи появляются без раскрытия. */
  noEnter?: ReadonlySet<string>;
  /** Эти ключи раскрываются и уходят всегда, даже не от изменения данных (карточка новой задачи). */
  force?: ReadonlySet<string>;
};

export function usePresence<T>(items: T[], keyOf: (x: T) => string, opts: Opts = {}): Entry<T>[] {
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const state = useRef<{ list: Entry<T>[]; input: T[]; scope?: string } | null>(null);
  const s = state.current;
  const same = !!s && s.scope === opts.scope && s.input.length === items.length && s.input.every((x, i) => x === items[i]);
  if (!s || s.scope !== opts.scope) {
    state.current = { list: reconcile([], items, keyOf, false), input: items, scope: opts.scope };
  } else if (!same) {
    const local = !opts.instant && motionOrigin.isLocal();
    const force = opts.force;
    let list = reconcile(s.list, items, keyOf, force?.size ? (k) => local || force.has(k) : local);
    if (opts.noEnter?.size) list = list.map((e) => (e.entering && opts.noEnter!.has(e.key) ? { ...e, entering: false } : e));
    state.current = { list, input: items, scope: opts.scope };
  }
  const list = state.current!.list;

  // Доигравшие уход — убрать из разметки. Таймер, а не transitionend: событие может не прийти (вкладка в фоне, прерывание).
  const timers = useRef(new Map<string, number>());
  useEffect(() => {
    const exiting = new Set(list.filter((e) => e.exiting).map((e) => e.key));
    for (const [key, id] of timers.current) {
      if (!exiting.has(key)) { window.clearTimeout(id); timers.current.delete(key); }
    }
    for (const key of exiting) {
      if (timers.current.has(key)) continue;
      timers.current.set(key, window.setTimeout(() => {
        timers.current.delete(key);
        const cur = state.current;
        if (!cur) return;
        const next = dropExited(cur.list, key);
        if (next !== cur.list) { state.current = { ...cur, list: next }; rerender(); }
      }, rowExitMs(reducedMotion()) + 20));
    }
  });
  useEffect(() => () => { for (const id of timers.current.values()) window.clearTimeout(id); }, []);
  return list;
}

const Exiting = createContext(false);
/** Строка или группа, внутри которой мы находимся, уходит с экрана: раскрытая карточка в ней уже не рабочая. */
export const useExiting = () => useContext(Exiting);

/**
 * Обёртка строки или группы. exiting — уходит (неактивна для мыши и клавиатуры); entering — раскрыться при появлении.
 * В idle-состоянии обёртка не меняет вид: grid 1fr, без обрезки.
 */
export function PresenceItem({ exiting, entering, children, className, flipKey }: { exiting: boolean; entering: boolean; children: React.ReactNode; className?: string; flipKey?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const outer = useExiting();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!entering || !el) return;
    // Стартовое состояние без перехода → кадр стиля → переход к своему (см. .mo-item.mo-pre в motion.css).
    el.classList.add('mo-pre');
    void el.offsetHeight;
    el.classList.remove('mo-pre');
    el.classList.add('mo-moving');
    const t = window.setTimeout(() => el.classList.remove('mo-moving'), 400);
    return () => window.clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Строка переехала в другой список (flip.ts прячет её здесь: mo-gone), и тут же вернулась вместе со своей группой — показать снова.
  const gone = outer || exiting;
  useLayoutEffect(() => { if (!gone) ref.current?.classList.remove('mo-gone'); }, [gone]);
  // Вернулась во время ухода («Отменить», ⌘Z): переход разворачивается с места; пока растёт — обрезаем.
  const wasExiting = useRef(exiting);
  useLayoutEffect(() => {
    const el = ref.current;
    const back = wasExiting.current && !exiting;
    wasExiting.current = exiting;
    if (!back || !el) return;
    el.classList.add('mo-moving');
    const t = window.setTimeout(() => el.classList.remove('mo-moving'), 400);
    return () => window.clearTimeout(t);
  }, [exiting]);
  return (
    <div ref={ref} className={'mo-item' + (exiting ? ' mo-out' : '') + (className ? ' ' + className : '')} data-flip-key={flipKey}
      inert={exiting || undefined} aria-hidden={exiting || undefined}>
      <div className="mo-in"><Exiting.Provider value={outer || exiting}>{children}</Exiting.Provider></div>
    </div>
  );
}
