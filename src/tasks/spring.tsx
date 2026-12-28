// Кнопка-виток и выбор дня для пружины (37_ТЗ, 4.5–4.8). Правила — в общем spring.ts, запись — store.setSpring.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useToday } from '../lib/store';
import { addDays } from '../lib/dates';
import { Icon } from '../ui/icons';
import { Pop, PopItem, type Anchor } from '../ui/Pop';
import { useIsPhone } from '../ui/useIsPhone';
import { fromKeyboard } from '../lib/motion/input';
import { dayHint } from './pickers';

export type SpringOn = 'today' | 'tomorrow' | null;

/** Подсказка кнопки (Mac): через 400 мс при наведении или при переходе с клавиатуры; прячется при нажатии и уходе. */
export function useTip<T extends HTMLElement>() {
  const phone = useIsPhone();
  const ref = useRef<T>(null);
  const id = useId();
  const timer = useRef(0);
  const [tip, setTip] = useState(false);
  const show = () => {
    if (phone) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setTip(true), 400);
  };
  const hide = () => { window.clearTimeout(timer.current); setTip(false); };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return { ref, id, tip, hide, on: { onMouseEnter: show, onMouseLeave: hide, onFocus: () => { if (fromKeyboard()) show(); }, onBlur: hide } };
}

/** Кнопка-виток: в карточке (prop-btn) и в новой задаче на iPhone (pnew-btn). Своя подсказка вместо title — иначе их будет две. */
export function SpringButton({ on, phoneNew, open, onClick }: {
  on: SpringOn; phoneNew?: boolean; /** Открыт выбор дня — подсказка не нужна. */ open?: boolean; onClick: (e: React.MouseEvent<HTMLElement>) => void;
}) {
  const { ref, id: tipId, tip, hide, on: tipOn } = useTip<HTMLButtonElement>();
  const label = on ? 'Снять пружину' : 'Назначить пружину';
  const visible = tip && !open;
  return (
    <>
      <button ref={ref} type="button" className={(phoneNew ? 'pnew-btn' : 'prop-btn') + ' spring-btn'} aria-label={label} aria-pressed={!!on} aria-expanded={open || undefined}
        aria-describedby={visible ? tipId : undefined} data-prop="spring"
        // Нажатие не забирает фокус: набираемый текст и курсор остаются на месте.
        onMouseDown={(e) => { e.preventDefault(); hide(); }}
        {...tipOn}
        onClick={(e) => { hide(); onClick(e); }}>
        <Icon name="spring" size={phoneNew ? 20 : 17} color={on ? '#C5F25A' : '#3E423C'} />
      </button>
      {visible && ref.current && (
        <Tip id={tipId} anchor={ref.current} title={label} onGone={hide}
          text={on ? `Сейчас — пружина на ${on === 'today' ? 'сегодня' : 'завтра'}` : 'Задача, с которой начинается день'} />
      )}
    </>
  );
}

/** Подсказка: под кнопкой, правый край на shift (8) правее неё; не выходит за край экрана, прокрутка её убирает. */
export function Tip({ id, anchor, title, text, shift = 8, onGone }: { id: string; anchor: HTMLElement; title: string; text: string; shift?: number; onGone: () => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = anchor.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const left = Math.max(8, Math.min(r.right + shift - el.offsetWidth, vw - el.offsetWidth - 8));
    const below = r.bottom + 8;
    setPos({ left, top: below + el.offsetHeight > window.innerHeight - 8 ? r.top - 8 - el.offsetHeight : below });
  }, [anchor, title, text, shift]);
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    // Прокрутилось что-то другое (поле ввода, меню) и кнопка на месте — подсказка остаётся.
    const was = anchor.getBoundingClientRect();
    const on = () => { const r = anchor.getBoundingClientRect(); if (r.top !== was.top || r.left !== was.left) gone.current(); };
    window.addEventListener('scroll', on, true);
    window.addEventListener('resize', on);
    return () => { window.removeEventListener('scroll', on, true); window.removeEventListener('resize', on); };
  }, [anchor]);
  return createPortal(
    <span ref={ref} id={id} role="tooltip" className="spring-tip" style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999 }}>
      <b>{title}</b><span>{text}</span>
    </span>,
    document.body,
  );
}

/** «На сегодня / На завтра» — когда день задачи неизвестен (правило 6). Mac — тёмное окно, iPhone — нижний лист. */
export function SpringDayPicker({ anchor, onClose, onPick }: { anchor: Anchor | null; onClose: () => void; onPick: (day: string) => void }) {
  const today = useToday();
  const phone = useIsPhone();
  const tomorrow = addDays(today, 1);
  return (
    <Pop anchor={anchor} onClose={onClose} title="Пружина" width={260}>
      {!phone && <div className="pop-hint spring-pop-title">Пружина</div>}
      <PopItem icon="today" iconColor="#C5F25A" label="На сегодня" hint={dayHint(today)} onClick={() => onPick(today)} />
      <PopItem icon="tomorrow" label="На завтра" hint={dayHint(tomorrow)} onClick={() => onPick(tomorrow)} />
    </Pop>
  );
}
