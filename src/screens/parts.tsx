import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, Ring, type IconName } from '../ui/icons';
import { useIsPhone } from '../ui/useIsPhone';
import { hasLink, LinkText } from '../ui/LinkText';
import { Pop, PopItem } from '../ui/Pop';

/** Шапка раздела с квадратным значком (Входящие, Сегодня, Планы, Журнал). */
export function BadgeHeader({ icon, title, lime, right }: { icon: IconName; title: string; lime?: boolean; right?: React.ReactNode }) {
  const phone = useIsPhone();
  return (
    <header className="screen-head">
      <div className="screen-title" style={phone ? { gap: 10 } : undefined}>
        <span className={'title-badge ' + (lime ? 'lime' : 'quiet')} style={phone ? { width: 34, height: 34, borderRadius: 11 } : undefined}>
          <Icon name={icon} size={phone ? 19 : 22} width={lime ? 2 : 1.9} />
        </span>
        <h1 className="title" style={phone ? { fontSize: 25 } : undefined}>{title}</h1>
      </div>
      {right}
    </header>
  );
}

function autosize(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = '0px';
  el.style.height = el.scrollHeight + 'px';
}

/**
 * Высота поля по тексту. Меряем при правке и ещё раз, когда текст мог лечь иначе: догрузились стили или шрифт, изменилась
 * ширина. При открытии сразу по адресу первый замер бывает до стилей и Unbounded — название обрезалось.
 * Меняется только высота: набранный текст, выделение и фокус не трогаем. shown — поле сейчас на экране.
 */
function useAutosize(ref: React.RefObject<HTMLTextAreaElement | null>, deps: React.DependencyList, shown = true) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { autosize(ref.current); }, deps);
  useEffect(() => {
    const el = ref.current;
    if (!shown || !el) return;
    let live = true;
    const again = () => { if (live) autosize(el); };
    // Свою же правку высоты пропускаем: важна только ширина.
    let width = -1;
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      again();
    });
    ro?.observe(el);
    window.addEventListener('load', again);
    document.fonts?.addEventListener('loadingdone', again);
    void document.fonts?.ready.then(again);
    return () => {
      live = false;
      ro?.disconnect();
      window.removeEventListener('load', again);
      document.fonts?.removeEventListener('loadingdone', again);
    };
  }, [ref, shown]);
}

/** Название по месту: клик — редактирование, Enter / уход фокуса — сохранить. */
export function EditableTitle({ value, placeholder, onSave, autoFocus, focusSignal }: {
  value: string; placeholder: string; onSave: (v: string) => void; autoFocus?: boolean; focusSignal?: number;
}) {
  const phone = useIsPhone();
  const [v, setV] = useState(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { setV(value); }, [value]);
  useAutosize(ref, [v, phone]);
  useEffect(() => {
    if (!autoFocus && !focusSignal) return;
    // После клика по пункту меню фокус возвращается к кнопке — ставим его в следующем кадре.
    const id = window.setTimeout(() => { ref.current?.focus(); ref.current?.select(); }, 30);
    return () => window.clearTimeout(id);
  }, [autoFocus, focusSignal]);
  const save = () => { const t = v.trim(); if (t !== value) onSave(t); };
  return (
    <textarea ref={ref} className="title-edit" rows={1} value={v} placeholder={placeholder} aria-label="Название"
      style={phone ? { fontSize: 25 } : undefined}
      onChange={(e) => setV(e.target.value.replace(/\n/g, ' '))}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); ref.current?.blur(); }
        if (e.key === 'Escape') { setV(value); setTimeout(() => ref.current?.blur()); }
      }} />
  );
}

/** Заметки по месту. */
export function EditableNotes({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { setV(value); }, [value]);
  // Заметка с адресом — ссылками (п. 6, 17_ТЗ); клик по тексту — правка.
  const asLinks = !editing && hasLink(v);
  useAutosize(ref, [v, editing], !asLinks);
  if (asLinks) {
    return (
      <div className="notes-edit notes-view" role="button" tabIndex={0} aria-label="Заметки — изменить"
        onClick={() => setEditing(true)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setEditing(true); } }}>
        <LinkText text={v} />
      </div>
    );
  }
  return (
    <textarea ref={ref} className="notes-edit" rows={1} value={v} placeholder="Заметки" aria-label="Заметки" autoFocus={editing}
      onChange={(e) => setV(e.target.value)} onBlur={() => { setEditing(false); if (v !== value) onSave(v); }} />
  );
}

/** Меню «…» проекта/области: на Mac — белое меню у кнопки (не выходит за экран), на iPhone — нижний лист. */
export function MoreMenu({ label, items }: { label: string; items: { label: string; icon: IconName; onClick: () => void }[] }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={btn} type="button" className="tool" aria-label={label} title={label} aria-expanded={open}
        style={{ width: 34, height: 30, marginTop: 2, flexShrink: 0 }} onClick={() => setOpen((o) => !o)}>
        <Icon name="more" size={18} color="#5F635C" width={3} />
      </button>
      {open && (
        <Pop anchor={btn.current} onClose={() => setOpen(false)} variant="light" width={220} title={label}>
          {items.map((it) => (
            <PopItem key={it.label} icon={it.icon} label={it.label} onClick={() => { setOpen(false); it.onClick(); }} />
          ))}
        </Pop>
      )}
    </>
  );
}

/** Окно завершения проекта (экран «Завершение проекта»): радиус 24, ширина 440; на iPhone — у низа экрана. */
export function CompleteProjectDialog({ name, openCount, progress, onDone, onCancelTasks, onClose }: {
  name: string; openCount: number; progress: number;
  onDone: () => void; onCancelTasks: () => void; onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  const n = openCount;
  const word = n % 10 === 1 && n % 100 !== 11 ? 'невыполненная задача' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'невыполненные задачи' : 'невыполненных задач';
  return createPortal(
    <div className="modal-scrim" data-keep-card onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="done-title" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Ring size={28} progress={progress} />
          <h2 id="done-title">Завершить проект?</h2>
        </div>
        <p>В проекте «{name || 'Новый проект'}» ещё {n} {word}. Что с ними сделать?</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
          <button type="button" className="btn-lime" autoFocus onClick={onDone}>Отметить как выполненные</button>
          <button type="button" className="btn-quiet" onClick={onCancelTasks}>Отметить как отменённые</button>
          <button type="button" className="btn-text" onClick={onClose}>Отменить</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
