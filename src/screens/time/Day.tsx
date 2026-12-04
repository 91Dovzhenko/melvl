// «День» на Mac (21_ТЗ, 5.1; спецификация «Время», разделы 3–5, 7).
// 48 слотов по 30 мин; одинаковые соседи — один блок (блок — только вид, данные — слоты).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useIsPhone } from '../../ui/useIsPhone';
import { useStore } from '../../lib/store';
import { Icon } from '../../ui/icons';
import { DatePicker } from '../../ui/DatePicker';
import type { Anchor } from '../../ui/Pop';
import { dayAdd, dayAfterTick, slotOfMin, slotRange, slotTime, weekdayMon0 } from '../../lib/time/clock';
import { fmtHM } from '../../lib/time/format';
import { colorHex, tint } from '../../lib/time/palette';
import {
  accountedMin, blockAt, dayBlocks, dayGrid, dragSpan, planResize, planSet, range, resizePlan, sameValue, untilEnd, valuePath, type Block,
} from '../../lib/time/day';
import { SLOTS, SLOT_MIN, type SlotValue } from '../../lib/time/types';
import { MarkPop } from './MarkPop';
import { useCatalog, useMskNow } from './useTime';
import { playBlocks, snapBlocks, snapFrame, type BlockSnap } from '../../lib/motion/blocks';
import { Num, useBar } from '../../lib/motion/numbers';
import { sheetOut, useGhostExit } from '../../lib/motion/pop';

const ROW = 28;
const PREVIEW = '\u0000p';
const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const MONTHS_SHORT = ['янв.', 'февр.', 'мар.', 'апр.', 'мая', 'июня', 'июля', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'];
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

/** «Сегодня, 16 ноября» / «Вс, 15 ноября» (другой год — с годом). */
export function dayTitle(date: string, today: string, short = false) {
  const [y, m, d] = date.split('-').map(Number);
  const tail = `${d} ${(short ? MONTHS_SHORT : MONTHS_GEN)[m - 1]}${y !== Number(today.slice(0, 4)) ? ` ${y}` : ''}`;
  if (date === today) return `Сегодня, ${tail}`;
  if (date === dayAdd(today, -1)) return `Вчера, ${tail}`;
  if (date === dayAdd(today, 1)) return `Завтра, ${tail}`;
  return `${WD[weekdayMon0(date)]}, ${tail}`;
}

const nowText = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const nSlots = (n: number) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'слот' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'слота' : 'слотов'}`;
const runs = (sel: number[]) => {
  const out: { start: number; end: number }[] = [];
  for (const i of sel) {
    const last = out[out.length - 1];
    if (last && last.end === i) last.end = i + 1; else out.push({ start: i, end: i + 1 });
  }
  return out;
};

type Drag =
  | { kind: 'select'; from: number; at: number; moved: boolean }
  | { kind: 'fill'; edge: 'top' | 'bottom'; block: { start: number; end: number }; value: SlotValue; to: number };

export function DayView() {
  const store = useStore();
  const catalog = useCatalog();
  const phone = useIsPhone();
  /** Строка слота: Mac 28, iPhone 36. */
  const rowH = phone ? 36 : ROW;
  const [wheel, setWheel] = useState(false);
  /** iPhone: блок, по которому открыт лист, — чтобы «до …» раньше его конца очистило хвост. */
  const [phoneBlock, setPhoneBlock] = useState<{ start: number; end: number; value: SlotValue } | null>(null);
  const now = useMskNow();
  const [date, setDate] = useState(now.date);
  const [sel, setSel] = useState<number[]>([]);
  const [anchorSlot, setAnchorSlot] = useState<number | null>(null);
  const [popOpen, setPopOpen] = useState(false);
  const [blockSel, setBlockSel] = useState(false);
  const [split, setSplit] = useState<{ start: number; end: number } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [hoverSel, setHoverSel] = useState(false);
  const [cal, setCal] = useState<Anchor | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  /** Пункт 14: курсор при протягивании (px от верха списка) — пунктир идёт за ним 1:1; точка клика — откуда растёт новый блок. */
  const [dragY, setDragY] = useState<number | null>(null);
  const clickY = useRef<number | null>(null);

  const reset = () => { setSel([]); setPopOpen(false); setBlockSel(false); setSplit(null); setDrag(null); };

  // Смена дня: открыт сегодняшний и по Москве наступил новый — переходим; выделение и окно закрываются.
  const prevToday = useRef(now.date);
  useEffect(() => {
    if (now.date === prevToday.current) return;
    const was = prevToday.current;
    prevToday.current = now.date;
    setDate((d) => {
      const next = dayAfterTick(d, was, now.date);
      if (next !== d) reset();
      return next;
    });
  }, [now.date]);

  const grid = useMemo(() => dayGrid(store.time_slots, date), [store.time_slots, date]);
  const isToday = date === now.date;
  const accounted = accountedMin(grid);
  const empty = accounted === 0;

  // Во время протягивания (в любую сторону): пунктир — будущие границы блока, следует за курсором;
  // пройденные слоты — значение блока бледно, освободившиеся слоты блока — пустые.
  const preview = useMemo(() => {
    if (drag?.kind !== 'fill') return null;
    const next = dragSpan(drag.block, drag.edge, drag.to);
    const { fill, clear } = resizePlan(drag.block, next);
    const extra = fill.filter((i) => i < drag.block.start || i >= drag.block.end);
    return { slots: extra, cleared: clear, value: drag.value, start: next.start, end: next.end };
  }, [drag]);
  const shown = useMemo(() => {
    if (!preview) return grid as (SlotValue | null)[];
    const g = [...grid] as (SlotValue | null)[];
    for (const i of preview.slots) g[i] = { ...preview.value, category_id: preview.value.category_id + PREVIEW };
    for (const i of preview.cleared) g[i] = null;
    return g;
  }, [grid, preview]);
  const blocks = useMemo(() => dayBlocks(shown, split), [shown, split]);

  // Пункт 14: блоки до и после моей правки — появление из точки клика, смена цвета, схлопывание. Другой день — без анимации.
  const snap = useRef<{ date: string; blocks: BlockSnap[] }>({ date, blocks: [] });
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || preview) return;
    const after = snapBlocks(list);
    if (snap.current.date === date) playBlocks(list, snap.current.blocks, after, clickY.current, rowH);
    snap.current = { date, blocks: after };
  }, [grid, date]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Выделение — один целый блок одного значения: у него ручки протягивания. */
  const selRuns = runs(sel);
  const selBlock = useMemo(() => {
    if (selRuns.length !== 1) return null;
    const { start, end } = selRuns[0];
    const v = grid[start];
    if (!v) return null;
    for (let i = start; i < end; i++) if (!sameValue(grid[i], v)) return null;
    return { start, end, value: v as SlotValue };
  }, [sel, grid]); // eslint-disable-line react-hooks/exhaustive-deps

  const slotAt = (clientY: number) => {
    const r = listRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(SLOTS - 1, Math.floor((clientY - r.top) / rowH)));
  };

  // Прокрутка при открытии: сегодня — линия «сейчас» на трети высоты, иначе — к 07:00.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY;
    const y = isToday ? top + now.min / SLOT_MIN * rowH - window.innerHeight / 3 : top + 14 * rowH - 120;
    window.scrollTo({ top: Math.max(0, y) });
  }, [date]); // eslint-disable-line react-hooks/exhaustive-deps

  // Мышь: протянуть по слотам / протянуть блок за край; у края окна — автопрокрутка.
  // Обработчики вешаются сразу при нажатии (не эффектом) — короткое протягивание не теряет отпускание.
  const live = useRef({ grid, split, applyFill: (_d: Extract<Drag, { kind: 'fill' }>) => {} });
  const beginDrag = (start: Drag) => {
    dragRef.current = start;
    setDrag(start);
    let lastY = 0;
    const update = (y: number) => {
      const d = dragRef.current;
      if (!d) return;
      const i = slotAt(y);
      if (d.kind === 'select') {
        if (i !== d.at) {
          const next = { ...d, at: i, moved: true };
          dragRef.current = next; setDrag(next);
          setSel(range(d.from, i));
        }
      } else if (i !== d.to) {
        const next = { ...d, to: i };
        dragRef.current = next; setDrag(next);
      }
    };
    const move = (e: MouseEvent) => {
      lastY = e.clientY; update(e.clientY);
      if (dragRef.current?.kind === 'fill') setDragY(e.clientY - listRef.current!.getBoundingClientRect().top);
    };
    const timer = window.setInterval(() => {
      if (!lastY) return;
      const edge = 48;
      const dy = lastY < edge ? -14 : lastY > window.innerHeight - edge ? 14 : 0;
      if (dy) { window.scrollBy(0, dy); update(lastY); if (dragRef.current?.kind === 'fill') setDragY(lastY - listRef.current!.getBoundingClientRect().top); }
    }, 30);
    const up = (e: MouseEvent) => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      window.clearInterval(timer);
      if (e.clientY) update(e.clientY);
      const d = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      setDragY(null);
      if (!d) return;
      const { grid: g, split: sp } = live.current;
      if (d.kind === 'select') {
        // Клик (без протягивания) по заполненному слоту вне разбитого блока — выделяется весь блок.
        const v = g[d.from];
        const inSplit = sp && d.from >= sp.start && d.from < sp.end;
        if (!d.moved && v && !inSplit) {
          const b = blockAt(dayBlocks(g, sp), d.from)!;
          setSel(range(b.start, b.end - 1));
          setBlockSel(true);
        } else setBlockSel(false);
        setPopOpen(true);
      } else live.current.applyFill(d);
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  };

  const label = (v: SlotValue) => valuePath(v, catalog).join(' · ');
  const span = (start: number, end: number) => `${slotTime(start, false)}–${slotTime(end, false)}`;

  /** Отпустили ручку: значение — на новые границы, освободившиеся слоты — пустые; одна правка — одна отмена. */
  const applyFill = (d: Extract<Drag, { kind: 'fill' }>) => {
    const next = dragSpan(d.block, d.edge, d.to);
    const { changes, filled, cleared } = planResize(grid, d.block, next, d.value);
    const fr = frameRef.current;
    if (fr && listRef.current) snapFrame(listRef.current, { top: fr.offsetTop, height: fr.offsetHeight }, { top: next.start * rowH, height: (next.end - next.start) * rowH });
    setSel(range(next.start, next.end - 1));
    setBlockSel(true);
    setPopOpen(false);
    if (!changes.length) return;
    const where = d.edge === 'bottom' ? `до ${slotTime(next.end, false)}` : `с ${slotTime(next.start, false)}`;
    const what = cleared && !filled ? `очищено ${nSlots(cleared)}` : nSlots(filled + cleared);
    store.withUndo(`${label(d.value)} — ${where}, ${what}`, () => store.setSlots(date, changes));
  };

  live.current = { grid, split, applyFill };

  const applyValue = (v: SlotValue | null) => {
    const { changes } = planSet(grid, sel, v);
    const r = runs(sel);
    const where = r.length === 1 ? span(r[0].start, r[0].end) : nSlots(sel.length);
    setPopOpen(false);
    setSel([]);
    setBlockSel(false);
    if (!changes.length) return;
    store.withUndo(v ? `${label(v)} · ${where}` : `Очищено · ${where}`, () => store.setSlots(date, changes));
  };

  // Клик вне списка и окна — снять выделение и собрать разбитый блок.
  useEffect(() => {
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (listRef.current?.contains(t) || popRef.current?.contains(t)) return;
      if ((t as HTMLElement).closest?.('.pop:not(.mo-ghost), .modal-scrim, .toast')) return;
      setPopOpen(false); setSel([]); setBlockSel(false); setSplit(null);
    };
    document.addEventListener('mousedown', down);
    return () => document.removeEventListener('mousedown', down);
  }, []);

  // Клавиатура дня (окно отметки перехватывает свои клавиши раньше).
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (popOpen || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      if (e.key === 'Escape') { if (sel.length || split) { e.preventDefault(); setSel([]); setSplit(null); setBlockSel(false); } return; }
      if (!sel.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        const i = isToday ? slotOfMin(now.min) : 16;
        setSel([i]); setAnchorSlot(i); setBlockSel(false);
        return;
      }
      if (!sel.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        const a = anchorSlot ?? sel[0];
        if (e.shiftKey) {
          const head = (sel[0] === a ? sel[sel.length - 1] : sel[0]) + dir;
          setSel(range(a, Math.max(0, Math.min(SLOTS - 1, head))));
        } else {
          const i = Math.max(0, Math.min(SLOTS - 1, (dir > 0 ? sel[sel.length - 1] : sel[0]) + dir));
          setSel([i]); setAnchorSlot(i);
        }
        setBlockSel(false);
      } else if (e.key === 'Enter') { e.preventDefault(); setPopOpen(true); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); applyValue(null); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  });

  /** iPhone: тап по слоту — лист; по блоку — лист блока; в разбитом блоке — лист слота; вне разбитого — собрать. */
  const onPhoneTap = (e: React.MouseEvent) => {
    const i = slotAt(e.clientY);
    clickY.current = e.clientY - listRef.current!.getBoundingClientRect().top;
    if (split && (i < split.start || i >= split.end)) { setSplit(null); setSel([]); return; }
    const inSplit = split && i >= split.start && i < split.end;
    setWheel(false);
    if (grid[i] && !inSplit) {
      const b = blockAt(dayBlocks(grid, split), i)!;
      setSel(range(b.start, b.end - 1)); setBlockSel(true);
      setPhoneBlock({ start: b.start, end: b.end, value: b.value });
    } else { setSel([i]); setBlockSel(false); setPhoneBlock(null); }
    setPopOpen(true);
  };

  const onListDown = (e: React.MouseEvent) => {
    if (phone || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('[data-handle]')) return;
    e.preventDefault();
    const i = slotAt(e.clientY);
    clickY.current = e.clientY - listRef.current!.getBoundingClientRect().top;
    if (split && (i < split.start || i >= split.end)) setSplit(null);
    if (e.shiftKey && anchorSlot !== null) {
      setSel(range(anchorSlot, i)); setBlockSel(false); setPopOpen(true);
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      setSel((s) => (s.includes(i) ? s.filter((x) => x !== i) : [...s, i].sort((a, b) => a - b)));
      setAnchorSlot(i); setBlockSel(false); setPopOpen(true);
      return;
    }
    setPopOpen(false);
    setAnchorSlot(i);
    setSel([i]);
    beginDrag({ kind: 'select', from: i, at: i, moved: false });
  };

  const startFill = (edge: 'top' | 'bottom') => (e: React.MouseEvent) => {
    if (!selBlock || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    setPopOpen(false);
    beginDrag({ kind: 'fill', edge, block: { start: selBlock.start, end: selBlock.end }, value: selBlock.value, to: edge === 'bottom' ? selBlock.end - 1 : selBlock.start });
  };

  // Окно отметки — у правого края списка на уровне выделения; не выходит за низ дня.
  const [popTop, setPopTop] = useState(0);
  useLayoutEffect(() => {
    if (!popOpen || !sel.length) return;
    const h = popRef.current?.offsetHeight ?? 0;
    setPopTop(Math.max(0, Math.min(sel[0] * rowH - 30, SLOTS * rowH - h)));
  }, [popOpen, sel]);
  useEffect(() => {
    if (popOpen) popRef.current?.scrollIntoView({ block: 'nearest' });
  }, [popOpen, popTop]);

  const selHead = (() => {
    const r = runs(sel);
    if (!r.length) return '';
    const base = r.length === 1 ? `${span(r[0].start, r[0].end)} · ` : '';
    if (blockSel && selBlock) return `${base}весь блок, ${nSlots(sel.length)}`;
    if (split && r.length === 1 && r[0].start >= split.start && r[0].end <= split.end) return `${base}${nSlots(sel.length)} из блока`;
    return `${base}${nSlots(sel.length)}`;
  })();
  const current = blockSel && selBlock ? selBlock.value : (split && selBlock ? selBlock.value : null);

  const frameRef = useRef<HTMLDivElement>(null);
  /** Пунктир при протягивании: противоположный край — на сетке, тянущий — под курсором (1:1), не меньше полслота. */
  const frame = preview && drag?.kind === 'fill' ? (() => {
    const top = preview.start * rowH, bottom = preview.end * rowH;
    if (dragY === null) return { top, height: bottom - top };
    const y = Math.max(0, Math.min(SLOTS * rowH, dragY));
    if (drag.edge === 'bottom') { const t = drag.block.start * rowH; return { top: t, height: Math.max(rowH / 2, y - t) }; }
    const b = drag.block.end * rowH;
    const t = Math.min(y, b - rowH / 2);
    return { top: t, height: b - t };
  })() : null;
  const countBar = useBar(Math.round(accounted / (24 * 60) * 100));

  const nowSlot = isToday ? slotOfMin(now.min) : -1;
  const pct = Math.round(accounted / (24 * 60) * 100);

  // iPhone: «13:30 → до 14:00 ›», длительности 30 мин … 4 ч, колесо окончания с шагом 30 мин.
  const selStart = sel[0] ?? 0;
  const selEnd = sel.length ? sel[sel.length - 1] + 1 : 0;
  const setEnd = (end: number) => setSel(range(selStart, Math.max(selStart, Math.min(SLOTS, end) - 1)));
  // iPhone: «весь блок» — пока «с … до …» совпадает с блоком, по которому открыт лист.
  const wholeBlock = blockSel && selBlock && selBlock.start === selStart && selBlock.end === selEnd
    && (!phone || !phoneBlock || (phoneBlock.start === selStart && phoneBlock.end === selEnd));
  const untilInfo = `${wholeBlock ? 'весь блок' : nSlots(sel.length)} · ${fmtHM(sel.length * SLOT_MIN)}`;
  const sheetHead = `${span(selStart, selEnd)}${wholeBlock ? ' · весь блок' : ''}`;
  const untilTop = phone && sel.length > 0 && runs(sel).length === 1 ? (
    <div className="mp-until">
      <div className="mp-until-line">
        <span className="from">{slotTime(selStart)}</span>
        <Icon name="move" size={14} color="#B4B8B0" width={2.2} />
        <span>до</span>
        <button type="button" className={'mp-until-end' + (wheel ? ' on' : '')} onClick={() => setWheel((w) => !w)}>{slotTime(selEnd)} ›</button>
        <span className="info">{untilInfo}</span>
      </div>
      <div className="mp-durs">
        {[30, 60, 120, 180, 240].map((m) => {
          const on = selEnd - selStart === m / SLOT_MIN;
          const fits = selStart + m / SLOT_MIN <= SLOTS;
          return (
            <button key={m} type="button" className={on ? 'on' : ''} disabled={!fits} aria-pressed={on}
              onClick={() => setEnd(untilEnd(selStart, m))}>{m < 60 ? '30 мин' : `${m / 60} ч`}</button>
          );
        })}
      </div>
    </div>
  ) : null;
  const wheelNode = phone && wheel ? <EndWheel start={selStart} end={selEnd} onPick={(e2) => { setEnd(e2); setWheel(false); }} /> : null;

  /**
   * iPhone, лист блока: значение (новое или прежнее) — на «с … до …», слоты блока за новыми границами — пустые.
   * v = null — «Очистить блок»: и блок целиком, и выбранный диапазон.
   */
  const applyPhoneBlock = (v: SlotValue | null | undefined) => {
    const b = phoneBlock!;
    const next = { start: selStart, end: selEnd };
    setWheel(false); setPopOpen(false); setSel([]); setBlockSel(false); setPhoneBlock(null);
    if (v === null) {
      const { changes } = planSet(grid, range(Math.min(b.start, next.start), Math.max(b.end, next.end) - 1), null);
      if (changes.length) store.withUndo(`Очищено · ${span(b.start, Math.max(b.end, next.end))}`, () => store.setSlots(date, changes));
      return;
    }
    const value = v ?? b.value;
    const { changes, cleared } = planResize(grid, b, next, value);
    if (!changes.length) return;
    store.withUndo(`${label(value)} · ${span(next.start, next.end)}${cleared ? ` · очищено ${nSlots(cleared)}` : ''}`, () => store.setSlots(date, changes));
  };
  const closeSheet = () => {
    // «Готово» / тап мимо в листе блока с изменённым «до …» — блок меняет границы с прежним значением.
    if (phoneBlock && (selStart !== phoneBlock.start || selEnd !== phoneBlock.end)) { applyPhoneBlock(undefined); return; }
    setPopOpen(false); setSel([]); setWheel(false); setPhoneBlock(null);
  };

  const sheetEl = phone && popOpen && sel.length > 0 ? createPortal(
    <SheetScrim onClick={closeSheet}>
      <MarkPop ref={popRef} sheet head={wheel ? 'До какого времени' : sheetHead} current={current} block={!!phoneBlock} catalog={catalog}
        style={{}} top={untilTop} wheel={wheelNode}
        onPick={(v) => { setWheel(false); if (phoneBlock) applyPhoneBlock(v); else applyValue(v); }}
        onClear={() => { setWheel(false); if (phoneBlock) applyPhoneBlock(null); else applyValue(null); }}
        onClose={closeSheet}
        onSplit={wholeBlock && selBlock.end - selBlock.start > 1 ? () => {
          setSplit({ start: selBlock.start, end: selBlock.end }); setSel([]); setBlockSel(false); setPopOpen(false); setPhoneBlock(null);
        } : undefined} />
    </SheetScrim>,
    document.body,
  ) : null;

  if (phone) {
    return (
      <>
        <div className="day-bar ph">
          <span className="day-title">{dayTitle(date, now.date, true)}</span>
          <button type="button" className="day-nav" aria-label="Предыдущий день" onClick={() => { reset(); setDate((d) => dayAdd(d, -1)); }}><Icon name="back" size={14} width={2.4} /></button>
          <button type="button" className="day-nav" aria-label="Следующий день" onClick={() => { reset(); setDate((d) => dayAdd(d, 1)); }}><Icon name="chevronRight" size={14} width={2.4} /></button>
          {!isToday && <button type="button" className="day-today away" onClick={() => { reset(); setDate(now.date); }}>Сегодня</button>}
          <span className="day-count-ph"><b><Num value={fmtHM(accounted)} /></b><span>/ 24:00</span></span>
        </div>
        {empty && <div className="day-empty">{isToday ? 'Новый день — отметок пока нет.' : 'В этот день отметок нет.'} Тапни слот и выбери, что было.</div>}
        <div className="day-wrap ph">
          <SlotTimes hide={nowSlot} />
          {nowSlot >= 0 && <NowMark min={now.min} rowH={rowH} />}
          <div className="day-list" ref={listRef} onClick={onPhoneTap} role="grid" aria-label={`Слоты: ${dayTitle(date, now.date)}`}>
            {renderRows(shown, blocks, sel, catalog, rowH, true)}
            {split && (
              <>
                <div className="day-split" style={{ top: split.start * rowH - 4, height: (split.end - split.start) * rowH + 8 }} aria-hidden="true" />
                <span className="day-split-label" style={{ top: split.start * rowH - 12 }}>разбит на слоты</span>
              </>
            )}
            {selRuns.map((r) => <div key={r.start} className="day-sel" style={{ top: r.start * rowH, height: (r.end - r.start) * rowH }} aria-hidden="true" />)}
          </div>
        </div>
        {sheetEl}
      </>
    );
  }

  return (
    <>
      <div className="day-bar">
        <span className="day-title">{dayTitle(date, now.date)}</span>
        <button type="button" className="day-nav" aria-label="Предыдущий день" onClick={() => { reset(); setDate((d) => dayAdd(d, -1)); }}>
          <Icon name="back" size={14} width={2.2} />
        </button>
        <button type="button" className="day-nav" aria-label="Следующий день" onClick={() => { reset(); setDate((d) => dayAdd(d, 1)); }}>
          <Icon name="chevronRight" size={14} width={2.2} />
        </button>
        <button type="button" className="day-nav" aria-label="Выбрать дату" onClick={(e) => setCal(e.currentTarget)}>
          <Icon name="when" size={15} width={1.9} />
        </button>
        <button type="button" className={'day-today' + (isToday ? '' : ' away')} onClick={() => { reset(); setDate(now.date); }}>Сегодня</button>
        <div className="day-count">
          <span className="lbl">Учтено</span>
          <span className="num"><Num value={fmtHM(accounted)} /></span>
          <span className="of">/ 24:00</span>
          <span className="bar"><span ref={countBar as unknown as React.RefObject<HTMLSpanElement>} style={{ width: `${pct}%` }} /></span>
        </div>
      </div>
      {cal && <DatePicker value={date} anchor={cal} title="Дата" onClose={() => setCal(null)} onPick={(d) => { if (d) { reset(); setDate(d); } }} />}

      {empty && (
        <div className="day-empty">
          <Icon name="time" size={16} color="#5F635C" width={1.9} />
          {isToday ? 'Новый день — отметок пока нет.' : 'В этот день отметок нет.'} Нажми на слот или выдели несколько и выбери, что было.
        </div>
      )}

      <div className="day-wrap">
        <SlotTimes hide={nowSlot} />
        {nowSlot >= 0 && <NowMark min={now.min} rowH={rowH} />}
        <div className={'day-list' + (drag?.kind === 'fill' ? ' filling' : '')} ref={listRef} onMouseDown={onListDown}
          onMouseMove={(e) => { if (!selBlock) { if (hoverSel) setHoverSel(false); return; } const i = slotAt(e.clientY); const on = i >= selBlock.start - 1 && i <= selBlock.end; if (on !== hoverSel) setHoverSel(on); }}
          onMouseLeave={() => setHoverSel(false)}
          role="grid" aria-label={`Слоты: ${dayTitle(date, now.date)}`}>
          {renderRows(shown, blocks, preview ? [] : sel, catalog, rowH, false)}

          {split && (
            <>
              <div className="day-split" style={{ top: split.start * rowH - 3, height: (split.end - split.start) * rowH + 6 }} aria-hidden="true" />
              <span className="day-split-label" style={{ top: split.start * rowH - 11 }}>разбит на слоты · клик вне — собрать</span>
            </>
          )}
          {!preview && selRuns.map((r) => (
            <div key={r.start} className="day-sel" style={{ top: r.start * rowH, height: (r.end - r.start) * rowH }} aria-hidden="true" />
          ))}
          {preview && frame && <div ref={frameRef} className="day-preview" style={{ top: frame.top, height: frame.height }} aria-hidden="true" />}
          {selBlock && !preview && (hoverSel || drag?.kind === 'fill') && (
            <>
              <span data-handle className="day-handle" style={{ top: selBlock.start * rowH - 5 }} aria-label="Протянуть вверх" role="separator" onMouseDown={startFill('top')} />
              <span data-handle className="day-handle" style={{ top: selBlock.end * rowH - 3 }} aria-label="Протянуть вниз" role="separator" onMouseDown={startFill('bottom')} />
            </>
          )}
          {preview && drag?.kind === 'fill' && (
            <span data-handle className="day-handle dark" style={{ top: (frame ? (drag.edge === 'bottom' ? frame.top + frame.height : frame.top) : (drag.edge === 'bottom' ? preview.end : preview.start) * rowH) - 4 }} aria-hidden="true" />
          )}

          {popOpen && sel.length > 0 && (
            <MarkPop ref={popRef} head={selHead} current={current} block={blockSel} catalog={catalog}
              style={{ top: popTop }}
              onPick={(v) => applyValue(v)} onClear={() => applyValue(null)} onClose={() => { setPopOpen(false); }}
              onSplit={blockSel && selBlock && selBlock.end - selBlock.start > 1 ? () => {
                setSplit({ start: selBlock.start, end: selBlock.end }); setSel([]); setBlockSel(false); setPopOpen(false);
              } : undefined} />
          )}
        </div>
      </div>
    </>
  );
}

/** iPhone: затемнение листа отметки — лист снизу 380 --ease-drawer, уход 240 (пункт 6). */
function SheetScrim({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useGhostExit(ref, sheetOut('.msheet'));
  return <div ref={ref} className="sheet-scrim mo-sheet-in" data-keep-card onClick={onClick}>{children}</div>;
}

/** Строки дня: пустой слот — линия; блок — одна плашка на всю высоту с подписью в первом (видимом) слоте. */
function renderRows(shown: (SlotValue | null)[], blocks: Block[], sel: number[], catalog: ReturnType<typeof useCatalog>, rowH: number, phone: boolean) {
  const out: React.ReactNode[] = [];
  const selSet = new Set(sel);
  for (let i = 0; i < SLOTS; i++) {
    const v = shown[i];
    if (!v) {
      out.push(<div key={'e' + i} className={'day-empty-slot' + (selSet.has(i) ? ' is-sel' : '')} style={{ height: rowH }} />);
      continue;
    }
    const b = blocks.find((x) => x.start === i)!;
    const isPreview = b.value.category_id.endsWith(PREVIEW);
    const value = isPreview ? { ...b.value, category_id: b.value.category_id.slice(0, -PREVIEW.length) } : b.value;
    const cat = catalog.categories.find((c) => c.id === value.category_id);
    const path = valuePath(value, catalog);
    const n = b.end - b.start;
    out.push(
      <div key={'b' + i} className="day-block" data-start={isPreview ? undefined : b.start} data-end={b.end}
        data-key={[value.category_id, value.direction_id, value.project_id, value.stage_id].join('|')} style={{
        height: n * rowH, background: tint(cat?.color), boxShadow: `inset 4px 0 0 ${colorHex(cat?.color)}`, opacity: isPreview ? 0.55 : 1,
      }}>
        <div className="day-block-label">
          <span className="path">{path[0]}{path.length > 1 && <span className="sub"> · {path.slice(1).join(' · ')}</span>}</span>
          <span className="span">{n > 1 && !phone ? `${slotTime(b.start, false)}–${slotTime(b.end, false)} · ` : ''}<b>{fmtHM(n * SLOT_MIN)}</b></span>
        </div>
      </div>,
    );
    i = b.end - 1;
  }
  return out;
}


/** iPhone: выбор времени окончания с шагом 30 мин (до 24:00); выбранное — крупно на тёмной плашке. */
function EndWheel({ start, end, onPick }: { start: number; end: number; onPick: (end: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current?.querySelector('[aria-selected="true"]') as HTMLElement | null;
    el?.scrollIntoView({ block: 'center' });
  }, []);
  const ends = Array.from({ length: SLOTS - start }, (_, k) => start + 1 + k);
  return (
    <div className="mp-wheel">
      <div className="mp-wheel-list" ref={ref} role="listbox" aria-label="До какого времени">
        {ends.map((e) => {
          const d = Math.abs(e - end);
          return (
            <button key={e} type="button" role="option" aria-selected={e === end} className={e === end ? 'on' : d === 1 ? 'near' : ''}
              onClick={() => onPick(e)}>{slotTime(e)}</button>
          );
        })}
      </div>
      <span className="mp-wheel-note">шаг 30 мин · до 24:00 · всё между заполнится</span>
    </div>
  );
}


/** Колонка подписей слотов. Подпись слота с линией «сейчас» скрыта — на её месте метка времени. */
function SlotTimes({ hide }: { hide: number }) {
  return (
    <div className="day-times" aria-hidden="true">
      {Array.from({ length: SLOTS }, (_, i) => (
        <span key={i} className={i % 2 ? 'half' : ''} style={i === hide ? { visibility: 'hidden' } : undefined}>{slotRange(i)}</span>
      ))}
    </div>
  );
}

/**
 * «Сейчас»: метка «13:40» — в колонке на месте подписи своего слота (не выходит за его строку, чтобы не налезать
 * на соседние подписи), линия — от края колонки до конца строки.
 */
function NowMark({ min, rowH }: { min: number; rowH: number }) {
  const y = (min / SLOT_MIN) * rowH;
  const slotTop = Math.floor(min / SLOT_MIN) * rowH;
  const tagTop = slotTop + Math.max(0, Math.min(rowH - 18, y - slotTop - 9));
  return (
    <>
      <span className="day-now-tag" style={{ top: tagTop }} role="img" aria-label={`Сейчас ${nowText(min)}`}>{nowText(min)}</span>
      <div className="day-now" style={{ top: y }} aria-hidden="true"><span className="dot" /><span className="line" /></div>
    </>
  );
}
