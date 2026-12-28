import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Icon, type IconName } from '../ui/icons';
import { useStore, useToday } from '../lib/store';
import { addDays, dueChip, fmtMin, shortDate } from '../lib/dates';
import { projectName, skillOf } from '../lib/views';
import { EstimatePicker, SkillGlyph, SkillPicker, WhenPicker } from './pickers';
import { MovePicker, TaskContextMenu, TaskPropPicker, useTaskActions } from './actions';
import { RepeatDialog, templateOf } from './repeat';
import { describe } from '../lib/repeat';
import type { Task } from '../lib/types';
import { WHEN_CARD_EVENT, WHEN_ROW_EVENT, useEditing } from './editing';
import { useIsPhone } from '../ui/useIsPhone';
import { hasLink, LinkText } from '../ui/LinkText';
import { isNewTask } from '../lib/newTasks';
import { PriorityButton } from './priority';
import { canBePriority } from '../../supabase/functions/_shared/melvl/priority.ts';
import { SpringButton, SpringDayPicker } from './spring';
import { canBeSpring, draftSpring, springDay, springFields, springTarget } from '../../supabase/functions/_shared/melvl/spring.ts';
import { useDndList, useDragSource, type ListSpec } from './dnd';
import { useTaskToggle } from '../growth/Moments';
import { fromKeyboard, isLive, reducedMotion, touchLive } from '../lib/motion';
import { PresenceItem, useExiting, usePresence } from '../lib/motion/usePresence';
import { useLocation } from 'react-router-dom';

export type RowMode = {
  /** Показывать проект под задачей. */
  showProject?: boolean;
  /** Метки срока перед названием (экран проекта). */
  dueChips?: boolean;
  /** Навык виден всегда (Журнал), иначе — при наведении. */
  alwaysSkill?: boolean;
  /** Журнал: колонка даты выполнения слева (12/800, ширина 58). */
  logDate?: (t: Task) => string;
  /** «Сегодня»: показывать точку у новых задач (п. 9, 17_ТЗ). */
  newDots?: boolean;
  /**
   * Пружина дня (37_ТЗ): 'top' — плашка наверху «Сегодня»; 'row' — строка с фоном на своём месте («Сегодня», в общем списке);
   * 'mark' — только круглый знак (проект, «Планы»). Нет — знака нет (Журнал).
   */
  spring?: 'top' | 'row' | 'mark';
  /** Приоритетные (39_ТЗ): 'row' — черта с подложкой на своём месте; 'block' — строка внутри блока «Приоритет». Нет — не видно (Журнал). */
  priority?: 'row' | 'block';
};

/** Вид пружины: плашка, строка с фоном или только знак. Плашка и фон — только у сегодняшней. */
function springLook(task: Task, mode: RowMode, today: string): RowMode['spring'] | null {
  const spring = mode.spring && !task.logged_at ? springDay(task, today) : null;
  return spring && (mode.spring === 'mark' || spring === 'today') ? mode.spring! : null;
}

/** Вид приоритетной: 'row' — черта с подложкой, 'bar' — только черта (к виду пружины), 'in' — в блоке. Выполненная — как обычная. */
function priorityLook(task: Task, mode: RowMode, today: string): 'row' | 'bar' | 'in' | null {
  if (!mode.priority || !task.is_priority || task.status !== 'open' || task.logged_at) return null;
  if (mode.priority === 'block') return 'in';
  const spring = springLook(task, mode, today);
  return spring === 'top' || spring === 'row' ? 'bar' : 'row';
}

/** Список задач с выделением, раскрытием карточки и местом для новой задачи. */
/** Перетаскивание в списке (только Mac, 19_ТЗ): id списка, где можно поставить и что сделать. */
export type ListDrag = { id: string; resolve: ListSpec['resolve']; drop: ListSpec['drop'] };

const noDrag: ListDrag = { id: '', resolve: () => null, drop: () => {} };

export function TaskList({ tasks, mode = {}, draftHere = false, drag }: { tasks: Task[]; mode?: RowMode; draftHere?: boolean; drag?: ListDrag }) {
  const ed = useEditing();
  const phoneLayout = useIsPhone();
  const d = drag ?? noDrag;
  const dnd = useDndList(d.id, { kind: 'task', ids: tasks.map((t) => t.id), resolve: d.resolve, drop: d.drop }, !!drag && !phoneLayout);
  const { pathname } = useLocation();
  const today = useToday();
  // Пункт 4: строка сменила список — переезд (подсветка); без перетаскивания — свой id.
  const ownId = useId();
  const listId = d.id || ownId;
  // На iPhone новая задача — карточкой сверху экрана (PhoneNewTask), не в списке.
  if (phoneLayout) draftHere = false;
  const draftAfter = ed.draft?.afterId ?? null;
  const draftInList = !!ed.draft && !phoneLayout && (draftHere || tasks.some((t) => t.id === draftAfter));
  const draftId = draftInList ? (ed.draft!.fields.id as string) : null;
  // Пока тянут: исходной строки нет, на месте — плашка.
  const base = dnd.hidden ? tasks.filter((t) => t.id !== dnd.hidden) : tasks;
  // Пункт 3: карточка новой задачи — элемент списка с id будущей задачи. После сохранения на её месте та же
  // задача — карточка сворачивается в строку без подмены; пустую новую — карточка уходит по пункту 2.
  const draftKeys = useRef(new Set<string>());
  let shown = base;
  if (draftId) {
    draftKeys.current.add(draftId);
    const pseudo = { ...ed.draft!.fields, id: draftId } as Task;
    const at = draftAfter === null ? base.length : base.findIndex((t) => t.id === draftAfter) + 1;
    shown = [...base.slice(0, at), pseudo, ...base.slice(at)];
  }
  // Пункт 2: ушедшая от моего действия строка доигрывает уход на своём месте; заход в раздел и перетаскивание — сразу.
  const entries = usePresence(shown, taskKey, { scope: pathname + '|' + d.id, instant: dnd.hidden !== null, noEnter: draftKeys.current, force: draftKeys.current });
  // Задача ушла из раскрытой карточки (удалить, перенести — карточка закрывается тем же действием):
  // уходит сама карточка, без подмены на строку.
  const exitCards = useRef(new Set<string>());
  const prevOpen = useRef<string | null>(null);
  const openKey = draftId ?? ed.editingId;
  for (const e of entries) if (e.exiting && e.key === prevOpen.current) exitCards.current.add(e.key);
  for (const k of [...exitCards.current]) if (!entries.some((e) => e.exiting && e.key === k)) exitCards.current.delete(k);
  // Карточка закрылась, задача осталась в списке: ~200 мс карточка сворачивается, потом на её месте строка.
  const closing = useClosing(prevOpen.current !== openKey && prevOpen.current && entries.some((e) => !e.exiting && e.key === prevOpen.current) ? prevOpen.current : null, openKey);
  prevOpen.current = openKey;
  // Соседние приоритетные — одна плашка (39_ТЗ, 4.1). Обычная строка, карточка и место перетаскивания её разрывают.
  const joinUp = new Set<string>(), joinDown = new Set<string>();
  if (mode.priority === 'row') {
    let prev: string | null = null, at = 0;
    for (const e of entries) {
      if (e.exiting) continue;
      const isDraft = e.key === draftId;
      if (!isDraft && dnd.slot === at) prev = null;
      const solid = !isDraft && ed.editingId !== e.key && !closing.has(e.key) && priorityLook(e.item, mode, today) === 'row';
      if (solid && prev) { joinDown.add(prev); joinUp.add(e.key); }
      prev = solid ? e.key : null;
      if (!isDraft) at++;
    }
  }
  const items: React.ReactNode[] = [];
  let i = 0;
  for (const e of entries) {
    const t = e.item;
    const isDraft = e.key === draftId;
    if (!e.exiting && !isDraft && dnd.slot === i) items.push(<div key="dnd-slot" className="dnd-slot" data-dnd-slot aria-hidden="true" />);
    let body: React.ReactNode;
    if (isDraft) body = <TaskCard openMotion="fast" />;
    else if (e.exiting && (exitCards.current.has(e.key) || draftKeys.current.has(e.key) && !tasks.some((x) => x.id === e.key))) body = <TaskCard task={t} phase="frozen" />;
    else if (!e.exiting && ed.editingId === t.id) body = <TaskCard task={t} openMotion={closing.has(t.id) ? 'none' : fromKeyboard() ? 'none' : 'normal'} />;
    else if (!e.exiting && closing.has(t.id)) body = <TaskCard task={t} phase="closing" />;
    else body = <TaskRow task={t} mode={mode} dragList={drag && !e.exiting ? d.id : undefined} joinUp={joinUp.has(e.key)} joinDown={joinDown.has(e.key)} />;
    items.push(<PresenceItem key={e.key} flipKey={e.key} exiting={e.exiting} entering={e.entering}>{body}</PresenceItem>);
    if (!e.exiting && !isDraft) i++;
  }
  if (dnd.slot !== null && dnd.slot >= shown.length) items.push(<div key="dnd-slot" className="dnd-slot" data-dnd-slot aria-hidden="true" />);
  return <div className="task-list" ref={dnd.ref as React.RefObject<HTMLDivElement>} data-dnd-list={drag ? d.id : undefined} data-flip-list={listId}>{items}</div>;
}

const taskKey = (t: Task) => t.id;

/** Ключи карточек, которые сейчас сворачиваются в строку (пункт 3). started — закрылась в этом кадре. */
function useClosing(started: string | null, openKey: string | null): ReadonlySet<string> {
  const [, rerender] = useState(0);
  const set = useRef(new Map<string, number>());
  if (started && !set.current.has(started)) set.current.set(started, 0);
  // Снова открыли, пока сворачивалась, — карточка остаётся открытой.
  if (openKey && set.current.has(openKey)) { window.clearTimeout(set.current.get(openKey)); set.current.delete(openKey); }
  useEffect(() => {
    for (const [key, id] of set.current) {
      if (id) continue;
      set.current.set(key, window.setTimeout(() => { set.current.delete(key); rerender((x) => x + 1); }, (reducedMotion() ? 150 : 200) + 20));
    }
  });
  useEffect(() => () => { for (const id of set.current.values()) window.clearTimeout(id); }, []);
  return new Set(set.current.keys());
}

function Checkbox({ task, size }: { task: Task; size: 'mac' | 'phone' }) {
  if (task.is_template) {
    // Шаблон повтора не выполняется — выполняются его копии.
    return <span className={'cb dashed' + (size === 'phone' ? ' cb-phone' : '')} title="Шаблон повтора" aria-hidden="true" style={{ opacity: .5 }} />;
  }
  return <CheckboxInner task={task} size={size} />;
}

function CheckboxInner({ task, size }: { task: Task; size: 'mac' | 'phone' }) {
  const toggle = useTaskToggle();
  const done = task.status === 'completed';
  const live = isLive('check:' + task.id);
  const [pressed, setPressed] = useState(false);
  const press = useRef(0);
  useEffect(() => () => window.clearTimeout(press.current), []);
  return (
    <button type="button" className={'cb' + (done ? ' done' : '') + (task.someday ? ' dashed' : '') + (size === 'phone' ? ' cb-phone' : '') + (live ? ' mo-live' : '') + (pressed ? ' mo-press' : '')}
      aria-label={(done ? 'Снять отметку: ' : 'Выполнить: ') + (task.title || 'задача')}
      onClick={(e) => {
        e.stopPropagation();
        // Пункт 1: переходы включаются только на моё нажатие; при отметке — короткий нажим 80 мс.
        touchLive('check:' + task.id);
        window.clearTimeout(press.current);
        setPressed(!done);
        if (!done) press.current = window.setTimeout(() => setPressed(false), 80);
        // Отметка — с моментами роста; снять отметку — задача возвращается в работу (и из Журнала тоже), уровни тихо откатываются.
        toggle(task);
      }}>
      {/* Галочка всегда в разметке: рисуется по пути (stroke-dashoffset), см. motion.css. */}
      <svg className="ck" width={size === 'phone' ? 13 : 10} height={size === 'phone' ? 13 : 10} viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <path d="M2.4 6.3l2.4 2.4L9.6 3.8" stroke="#15171A" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

/** «Сегодня вечером» — тёмный квадрат с лаймовой луной (раздел 18): зеркало солнца «Сегодня». */
function EveningSquare({ size = 18 }: { size?: number }) {
  return (
    <span className="today-sq evening" title="Сегодня вечером" style={{ width: size, height: size }}>
      <Icon name="evening" size={Math.round(size * 0.61)} color="#C5F25A" width={2.4} />
    </span>
  );
}

function TodaySquare({ size = 18 }: { size?: number }) {
  return (
    <span className="today-sq" title="Сегодня" style={{ width: size, height: size }}>
      <Icon name="today" size={size - 6} width={2.4} />
    </span>
  );
}

/** Знак пружины: круг с лаймовым витком; у выполненной — серый (раздел 25). */
function SpringMark({ size = 18, done }: { size?: number; done: boolean }) {
  return (
    <span className={'spring-mark' + (done ? ' done' : '')} role="img" aria-label="Пружина дня" title="Пружина" style={{ width: size, height: size }}>
      <Icon name="spring" size={size === 22 ? 16 : 13} color={done ? '#8E9289' : '#C5F25A'} width={2.2} />
    </span>
  );
}

export function TaskRow({ task, mode, dragList, joinUp, joinDown }: {
  task: Task; mode: RowMode; dragList?: string; /** Соседняя строка сверху / снизу — тоже приоритетная: плашка общая. */ joinUp?: boolean; joinDown?: boolean;
}) {
  const store = useStore();
  const ed = useEditing();
  const today = useToday();
  const phone = useIsPhone();
  const done = task.status === 'completed';
  const selected = ed.selectedId === task.id;
  const spring = mode.spring && !task.logged_at ? springDay(task, today) : null;
  const look = springLook(task, mode, today);
  const springCls = look === 'top' ? ' spring-top' : look === 'row' ? ' spring-row' : '';
  const prio = priorityLook(task, mode, today);
  const rowCls = springCls + (prio ? ' prio-' + prio + (joinUp ? ' join-up' : '') + (joinDown ? ' join-down' : '') : '');
  const titleCls = look || prio ? ' spring-title' : '';
  // Выделение — не только цветом: текст для VoiceOver.
  const prioText = prio && <span className="sr-only">Приоритетная</span>;
  const mark = look && look !== 'top' ? <SpringMark done={done} /> : null;
  const sub = mode.showProject ? projectName(store, task.project_id) : '';
  const skill = skillOf(store, task).skill;
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  // ⌘S на выделенной задаче — то же окно «Когда», что в меню правого клика, у строки (24_ТЗ, п. 2).
  const [whenOpen, setWhenOpen] = useState(false);
  useEffect(() => {
    if (phone) return;
    const on = (e: Event) => { if ((e as CustomEvent<string>).detail === task.id) setWhenOpen(true); };
    window.addEventListener(WHEN_ROW_EVENT, on);
    return () => window.removeEventListener(WHEN_ROW_EVENT, on);
  }, [phone, task.id]);
  // Тянуть можно и открытые, и выполненные (19_ТЗ, 6.1) — только на Mac и только в списке с перетаскиванием (в Журнале его нет).
  const startDrag = useDragSource(dragList ? { kind: 'task', id: task.id } : null, dragList ?? '');
  const isNew = !!mode.newDots && isNewTask(task, today, store.settings.today_ack_at);
  // Пункт 1: строка сереет плавно только после моего нажатия на квадрат.
  const lineMotion = isLive('check:' + task.id) ? ' mo-live-line' + (done ? ' mo-dim' : '') : '';
  const rowRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLSpanElement>(null);
  const projRef = useRef<HTMLSpanElement>(null);
  const [chipRight, setChipRight] = useState(8);
  // Навык при наведении (раздел 18): короткая строка — чип у правого края (или левее проекта),
  // длинная (название обрезано) — сразу слева от иконок и оценки, поверх хвоста названия.
  const placeSkill = () => {
    const row = rowRef.current, title = titleRef.current;
    if (!row || !title || !skill) return;
    const r = row.getBoundingClientRect();
    if (title.scrollWidth > title.clientWidth + 1) setChipRight(Math.round(r.right - title.getBoundingClientRect().right));
    else if (projRef.current) setChipRight(Math.round(r.right - projRef.current.getBoundingClientRect().left + 7));
    else setChipRight(8);
  };

  let chip: React.ReactNode = null;
  if (mode.dueChips) {
    // Шаблон повтора (раздел 7): есть открытая копия — «Ожидание»; нет — дата следующей копии в формате меток срока.
    const rule = task.is_template ? store.rules.find((r) => r.task_id === task.id) : undefined;
    const openCopy = task.is_template && store.tasks.some((c) => c.repeat_template_id === task.id && c.status === 'open' && !c.deleted_at && !c.logged_at);
    if (task.is_template) {
      chip = openCopy || !rule?.next_date
        ? <span className="due-chip" title={rule?.next_date ? `Следующая копия: ${shortDate(rule.next_date)}` : 'Ждёт выполнения копии'}>Ожидание</span>
        : <span className="due-chip" title={`Следующая копия: ${shortDate(rule.next_date)}`}>{dueChip(rule.next_date, today)}</span>;
    } else if (task.someday) chip = <span className="due-chip">Когда-нибудь</span>;
    else if (spring === 'today') chip = null; // знак пружины — вместо солнца
    else if (task.when_date && task.when_date <= today) chip = task.when_evening ? <EveningSquare /> : <TodaySquare />;
    else if (task.when_date) chip = <span className="due-chip">{dueChip(task.when_date, today)}</span>;
  } else if (task.when_evening && task.when_date && task.when_date <= today && !task.someday) {
    // «Сегодня»: дневные без метки, вечерние — с луной.
    chip = <EveningSquare />;
  }

  const rowEvents = {
    onClick: () => (phone ? ed.open(task.id) : ed.select(task.id)),
    onDoubleClick: () => ed.open(task.id),
    onContextMenu: (e: React.MouseEvent) => {
      if (phone) return;
      e.preventDefault();
      ed.select(task.id);
      setMenuAt({ x: e.clientX, y: e.clientY });
    },
  };

  if (!phone) {
    // Mac (раздел 18): всегда одна строка высотой 28; название — многоточием; заметка, повтор, оценка — сразу за ним;
    // проект в «Списком» / Планах / Журнале — серым справа; навык — только при наведении.
    return (
      <div ref={rowRef} className={'row row-mac' + rowCls + (selected ? ' selected' : '')} onMouseEnter={placeSkill} {...rowEvents}
        data-dnd-row={dragList ? task.id : undefined} onPointerDown={dragList ? startDrag : undefined}>
        {menuAt && <TaskContextMenu task={task} at={menuAt} onClose={() => setMenuAt(null)} />}
        {whenOpen && rowRef.current && (
          // Под началом строки (у чекбокса и названия) — там, куда обычно кликают правой кнопкой.
          <TaskPropPicker task={task} kind="when" onClose={() => setWhenOpen(false)}
            anchor={{ x: rowRef.current.getBoundingClientRect().left + 8, y: rowRef.current.getBoundingClientRect().bottom + 4 }} />
        )}
        <Checkbox task={task} size="mac" />
        {look === 'top' && <SpringMark size={22} done={done} />}
        {mode.logDate && <span className="log-date">{mode.logDate(task)}</span>}
        <div className={'row-line one' + lineMotion} style={{ opacity: done ? (mode.logDate ? 0.55 : 0.42) : 1 }}>
          {prioText}
          {isNew && <span className="new-dot" role="img" aria-label="Новая задача" title="Новая — пришла в «Сегодня» сама" />}
          {mark}
          {chip}
          <span ref={titleRef} className={'row-title one' + titleCls}>{task.title || <span className="muted">Без названия</span>}</span>
          {task.notes.trim() && <Icon name="note" size={13} color="#8E9289" width={1.9} />}
          {(task.is_template || task.repeat_template_id) && (
            <span className="meta-ico" role="img" aria-label={task.is_template ? 'Шаблон повтора' : 'Копия повтора'}>
              <Icon name="repeat" size={13} color={task.is_template ? '#3D6A00' : '#8E9289'} width={1.9} />
            </span>
          )}
          {task.estimate_min !== null && <span className="est">{fmtMin(task.estimate_min)}</span>}
          {sub && <span ref={projRef} className="row-proj">{sub}</span>}
        </div>
        {skill && (
          <span className="skill-hover" style={{ right: chipRight }} aria-hidden="true">
            <span className="skill-pill"><SkillGlyph skill={skill} size={12} color="#3D6A00" />{skill.name}</span>
          </span>
        )}
      </div>
    );
  }

  if (look === 'top') {
    // iPhone, плашка наверху: название переносится целиком, второй строкой — оценка, заметка, повтор и проект.
    const second = task.estimate_min !== null || !!task.notes.trim() || !!task.repeat_template_id || !!sub;
    return (
      <div className={'row row-phone' + rowCls + (selected ? ' selected' : '')} onClick={() => ed.open(task.id)}>
        <Checkbox task={task} size="phone" />
        <SpringMark size={22} done={done} />
        <div className={'row-body' + lineMotion} style={{ opacity: done ? 0.42 : 1 }}>
          {prioText}
          <span className="row-title spring-title">{task.title || <span className="muted">Без названия</span>}</span>
          {second && (
            <span className="spring-meta">
              {task.estimate_min !== null && <span className="est">{fmtMin(task.estimate_min)}</span>}
              {task.notes.trim() && <Icon name="note" size={13} color="#8E9289" width={1.9} />}
              {task.repeat_template_id && <span className="meta-ico" role="img" aria-label="Копия повтора"><Icon name="repeat" size={13} color="#8E9289" width={1.9} /></span>}
              {sub && <span className="row-sub" title={sub}>{sub}</span>}
            </span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={'row' + rowCls + (selected ? ' selected' : '') + (phone ? ' row-phone' : '') + (sub ? ' has-sub' : '')}
      onClick={() => (phone ? ed.open(task.id) : ed.select(task.id))}
      onDoubleClick={() => ed.open(task.id)}
      onContextMenu={(e) => {
        if (phone) return;
        e.preventDefault();
        ed.select(task.id);
        setMenuAt({ x: e.clientX, y: e.clientY });
      }}>
      {menuAt && <TaskContextMenu task={task} at={menuAt} onClose={() => setMenuAt(null)} />}
      <Checkbox task={task} size={phone ? 'phone' : 'mac'} />
      {mode.logDate && <span className="log-date">{mode.logDate(task)}</span>}
      <div className={'row-body' + lineMotion} style={{ opacity: done && !mode.logDate ? 0.42 : 1 }}>
        {/* Одна строка текста, как в Things: метка срока перед названием, название переносится,
            иконки и оценка идут сразу за последним словом. */}
        <div className="row-line">
          {prioText}
          {isNew && <span className="lead"><span className="new-dot" role="img" aria-label="Новая задача" title="Новая — пришла в «Сегодня» сама" /></span>}
          {mark && <span className="lead">{mark}</span>}
          {chip && <span className="lead">{chip}</span>}
          <span className={'row-title' + titleCls}>{task.title || <span className="muted">Без названия</span>}</span>
          {task.notes.trim() && <span className="trail icon"><Icon name="note" size={13} color="#8E9289" width={1.9} /></span>}
          {(task.is_template || task.repeat_template_id) && (
            <span className="trail icon" role="img" aria-label={task.is_template ? 'Шаблон повтора' : 'Копия повтора'}>
              {/* Шаблон — «акцент тёмный» (синего в палитре нет, решено 13 нояб.), копия — серая. */}
              <Icon name="repeat" size={13} color={task.is_template ? '#3D6A00' : '#8E9289'} width={1.9} />
            </span>
          )}
          {task.estimate_min !== null && <span className="trail"><span className="est">{fmtMin(task.estimate_min)}</span></span>}
          {skill && !phone && (
            <span className="trail">
              <span className={'skill-pill' + (mode.alwaysSkill ? '' : ' hover-only')}>
                <SkillGlyph skill={skill} size={12} color="#3D6A00" />{skill.name}
              </span>
            </span>
          )}
        </div>
        {sub && <span className="row-sub" title={sub}>{sub}</span>}
      </div>
    </div>
  );
}

function autosize(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = '0px';
  el.style.height = el.scrollHeight + 'px';
}

/**
 * Высота названия и заметок в раскрытой (closed — в свёрнутой) карточке. Меряем копию: пока сама карточка движется,
 * её шрифт и ширина промежуточные, и название обрезалось до высоты закрытой строки.
 */
function cardHeights(card: HTMLElement, closed: boolean): string[] {
  const ghost = card.cloneNode(true) as HTMLElement;
  ghost.className = 'card' + (card.classList.contains('card-phone') ? ' card-phone' : '') + (closed ? ' mo-card-closed' : '');
  ghost.removeAttribute('data-card-id');
  ghost.inert = true;
  ghost.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;box-sizing:border-box';
  document.body.append(ghost);
  const m = getComputedStyle(ghost);
  ghost.style.width = (card.parentElement?.clientWidth ?? card.clientWidth) - parseFloat(m.marginLeft) - parseFloat(m.marginRight) + 'px';
  const src = card.querySelectorAll('textarea');
  const heights = [...ghost.querySelectorAll('textarea')].map((el, i) => { el.value = src[i].value; autosize(el); return el.style.height; });
  ghost.remove();
  return heights;
}

/**
 * Раскрытая карточка: несохранённый текст и курсор. Задача сменила список (назначили пружиной — уехала наверх, 37_ТЗ, 4.5) —
 * карточка в новом списке берёт их отсюда и продолжает правку без повторного раскрытия.
 */
type LiveCard = { id: string; title: string; notes: string; notesEdit: boolean; saved: SavedText };
/** Текст, который уже в хранилище: пишем только то, что правили в этой карточке. Объект общий у карточки и её продолжения в новом списке. */
type SavedText = { title: string; notes: string };
let liveCard: LiveCard | null = null;

type Caret = { field: 'title' | 'notes'; start: number; end: number };
/**
 * Забрать правку у прежней карточки. Курсор читаем здесь, до изменения разметки: прежняя карточка ещё на экране,
 * даже если уходит вместе с группой и сама не размонтируется.
 */
function takeLiveCard(id: string): (LiveCard & { caret: Caret | null }) | null {
  if (liveCard?.id !== id) return null;
  const a = document.activeElement;
  const mine = a instanceof HTMLTextAreaElement && a.closest(`[data-card-id="${CSS.escape(id)}"]`);
  return { ...liveCard, caret: mine ? { field: a.classList.contains('card-title') ? 'title' : 'notes', start: a.selectionStart, end: a.selectionEnd } : null };
}

/** Записать название и заметки, если их правили; saved — что уже записано. */
function saveText(store: Pick<ReturnType<typeof useStore>, 'patch'>, id: string, now: SavedText, saved: SavedText) {
  const changes: Partial<Task> = {};
  if (now.title.trim() !== saved.title.trim()) changes.title = now.title.trim();
  if (now.notes !== saved.notes) changes.notes = now.notes;
  saved.title = now.title;
  saved.notes = now.notes;
  if (Object.keys(changes).length) store.patch('tasks', id, changes);
}

/** Раскрытая карточка: та же задача на месте строки, или новая (task не задан). */
export type CardPhase = 'open' | 'closing' | 'frozen';

/**
 * phase: open — обычная карточка; closing — сворачивается в строку (пункт 3), frozen — уходит вместе со строкой (пункт 2).
 * В closing и frozen карточка ни на что не реагирует и ничего не сохраняет — всё уже сохранено при закрытии.
 * openMotion — как раскрыться при появлении: none (с клавиатуры, Enter), normal (клик), fast (новая по N / Пробелу).
 */
type CardProps = { task?: Task; phase?: CardPhase; openMotion?: 'none' | 'normal' | 'fast' };
export function TaskCard({ phase = 'open', ...props }: CardProps) {
  // Уходит вся группа («Сегодня», «Планы») — карточка в ней не рабочая: правку продолжает карточка в новом списке.
  const now: CardPhase = useExiting() ? 'frozen' : phase;
  // Вернулась, не успев уйти («Отменить», снова назначили), — новая карточка: текст и курсор берёт у той, что была рабочей.
  const was = useRef({ phase: now, n: 0 });
  if (was.current.phase === 'frozen' && now === 'open') was.current.n++;
  was.current.phase = now;
  return <CardBody key={was.current.n} phase={now} {...props} />;
}

function CardBody({ task, phase = 'open', openMotion = 'none' }: CardProps) {
  const store = useStore();
  const live = useRef(phase === 'open');
  live.current = phase === 'open';
  // Пункт 3: классы движения — в состоянии, чтобы React не стирал их при перерисовке.
  const [moved] = useState(() => (phase === 'open' && task ? takeLiveCard(task.id) : null));
  const [motionCls, setMotionCls] = useState(() => (openMotion !== 'none' && !moved ? 'mo-card-closed' : ''));
  useLayoutEffect(() => {
    if (openMotion === 'none' || moved || !ref.current) return;
    // Состояние «как строка» уже посчитано браузером (чтение размера) — дальше переход к карточке.
    void ref.current.offsetHeight;
    setMotionCls('mo-card-open mo-card-moving' + (openMotion === 'fast' ? ' mo-card-fast' : ''));
    const t = window.setTimeout(() => setMotionCls(''), (openMotion === 'fast' ? 160 : 280) + 40);
    return () => window.clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Сворачивается: фокус из полей уходит сразу (клавиатура iPhone закрывается вместе с карточкой).
  useEffect(() => {
    if (phase === 'open') return;
    const a = document.activeElement;
    if (a instanceof HTMLElement && ref.current?.contains(a)) a.blur();
  }, [phase]);
  const ed = useEditing();
  const act = useTaskActions();
  const today = useToday();
  const phone = useIsPhone();
  const [title, setTitle] = useState(moved?.title ?? task?.title ?? '');
  const [notes, setNotes] = useState(moved?.notes ?? task?.notes ?? '');
  const [notesEdit, setNotesEdit] = useState(moved?.notesEdit ?? false);
  const ref = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const state = useRef({ title, notes });
  const [saved] = useState<SavedText>(() => moved?.saved ?? { title, notes });
  // Задача ушла из списка, пока раскрыта (например, стала шаблоном повтора во «Входящих»), —
  // закрываем правку, иначе на iPhone остаётся висеть нижняя панель без карточки.
  const closeIfRef = useRef(ed.closeIf);
  closeIfRef.current = ed.closeIf;
  useEffect(() => {
    const id = task?.id;
    if (!id) return;
    return () => {
      requestAnimationFrame(() => {
        if (!document.querySelector(`[data-card-id="${CSS.escape(id)}"]`)) closeIfRef.current(id);
      });
    };
  }, [task?.id]);
  // Открыли новую задачу — её точка в «Сегодня» гаснет (п. 9, 17_ТЗ).
  useEffect(() => {
    if (task && phase === 'open' && isNewTask(task, today, store.settings.today_ack_at)) store.patch('tasks', task.id, { new_seen_at: new Date().toISOString() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.id]);
  state.current = { title, notes };
  const cardId = task?.id;
  useLayoutEffect(() => {
    if (phase === 'open' && cardId) liveCard = { id: cardId, title, notes, notesEdit, saved };
  }, [phase, cardId, title, notes, notesEdit, saved]);
  // Уходит из этого списка. Новая карточка появится в этом же кадре и заберёт правку; не появилась (задача не на этом экране,
  // её перенесли с другого устройства, ушли в другой раздел) — набранный текст записать.
  const storeRef = useRef(store);
  storeRef.current = store;
  useLayoutEffect(() => {
    if (phase !== 'open' || !cardId) return;
    return () => {
      const mine = liveCard;
      if (!mine || mine.id !== cardId) return;
      window.setTimeout(() => {
        if (liveCard !== mine) return;
        liveCard = null;
        saveText(storeRef.current, mine.id, mine, mine.saved);
      });
    };
  }, [phase, cardId]);
  const fields = task ?? (ed.draft?.fields as Partial<Task> | undefined) ?? {};

  const commit = () => {
    if (!live.current) return;
    liveCard = null;
    const { title: t, notes: n } = state.current;
    if (task) {
      saveText(store, task.id, state.current, saved);
      ed.close();
    } else {
      ed.saveDraft(t, n);
    }
  };
  const commitRef = useRef(commit);
  commitRef.current = commit;
  /** Записать набранное, не закрывая: дальше действие, после которого задача может уйти с экрана. Отдельной правкой — ⌘Z её не трогает. */
  const saveNow = () => { if (task && live.current) saveText(store, task.id, state.current, saved); };
  const saveNowRef = useRef(saveNow);
  saveNowRef.current = saveNow;
  const { setCommit, releaseCommit } = ed;
  useEffect(() => {
    const fn = Object.assign(() => commitRef.current(), { save: () => saveNowRef.current() });
    setCommit(fn);
    return () => releaseCommit(fn);
  }, [setCommit, releaseCommit]);

  useEffect(() => {
    if (moved) {
      const c = moved.caret, el = c?.field === 'title' ? titleRef.current : c ? notesRef.current : null;
      if (c && el) { el.focus({ preventScroll: true }); el.setSelectionRange(c.start, c.end); }
      ref.current?.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
      return;
    }
    // iPhone, существующая задача: без клавиатуры (как в Things) — видны свойства и панель действий;
    // карточка прокручивается так, чтобы её низ был выше панели. Новая задача — сразу в название.
    if (phone && task) {
      ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return;
    }
    const el = titleRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const card = ref.current;
    if (!card || phase === 'frozen') return;
    // Вернулась сюда, не успев уйти (два быстрых нажатия): обёртка ещё спрятана переездом (flip.ts), ширина — ноль. Сначала показать.
    card.closest('.mo-gone')?.classList.remove('mo-gone');
    const h = cardHeights(card, phase === 'closing' || motionCls === 'mo-card-closed');
    card.querySelectorAll('textarea').forEach((el, i) => { el.style.height = h[i]; });
    void card.offsetHeight; // отсюда высота названия едет к раскрытой
  }, [title, notes, notesEdit, motionCls, phase]);

  // Esc / клик вне карточки — закрыть и сохранить.
  useEffect(() => {
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (!live.current) return;
      const target = e.target as HTMLElement;
      if (ref.current && !ref.current.contains(target) && !target.closest('[data-keep-card]')) commitRef.current();
    };
    const onKey = (e: KeyboardEvent) => { if (live.current && e.key === 'Escape') { e.preventDefault(); commitRef.current(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  // Свойства: у сохранённой задачи — сразу в базу, у новой — в черновик.
  const set = (changes: Partial<Task>) => {
    if (!task) { ed.patchDraft(changes); return; }
    saveNow();
    store.patch('tasks', task.id, changes);
  };
  const [pop, setPop] = useState<{ kind: PropKind; anchor: HTMLElement } | null>(null);
  const [repeatOpen, setRepeatOpen] = useState(() => !!task && ed.takePendingRepeat(task.id));
  const openPop = (kind: PropKind) => (e: React.MouseEvent<HTMLElement>) => setPop({ kind, anchor: e.currentTarget });
  // ⌘S (24_ТЗ, п. 2): окно «Когда» у чипа срока или иконки «Когда»; после выбора / Esc курсор возвращается, где был.
  const refocus = useRef<{ el: HTMLTextAreaElement; start: number; end: number } | null>(null);
  useEffect(() => {
    const on = () => {
      const anchor = ref.current?.querySelector<HTMLElement>('[data-prop="when"]');
      if (!anchor) return; // шаблон повтора — «Когда» нет
      const a = document.activeElement;
      refocus.current = a instanceof HTMLTextAreaElement && ref.current?.contains(a) ? { el: a, start: a.selectionStart, end: a.selectionEnd } : null;
      setPop({ kind: 'when', anchor });
    };
    window.addEventListener(WHEN_CARD_EVENT, on);
    return () => window.removeEventListener(WHEN_CARD_EVENT, on);
  }, []);
  const closePop = () => {
    setPop(null);
    const r = refocus.current;
    refocus.current = null;
    if (!r?.el.isConnected) return;
    // Сразу — чтобы карточка, уезжая в другой список, взяла курсор с собой; и после закрытия окна — если осталась на месте.
    const back = () => { r.el.focus({ preventScroll: true }); r.el.setSelectionRange(r.start, r.end); };
    back();
    requestAnimationFrame(() => { if (r.el.isConnected && !r.el.closest('[inert]')) back(); });
  };
  // Пружина (37_ТЗ, 4.5–4.6): у задачи — сразу, у новой — в черновик (в базу при сохранении).
  const canSpring = !task || canBeSpring(task);
  const springOn = task ? springDay(task, today) : draftSpring(fields, today);
  const setSpring = (day: string | null) => {
    if (task) { saveNow(); store.setSpring(task.id, day); }
    else ed.patchDraft(day ? springFields(day) : { spring_date: null });
  };
  const toggleSpring = (e: React.MouseEvent<HTMLElement>) => {
    const day = springTarget(fields, today);
    if (springOn) { setSpring(null); return; }
    if (day) { setSpring(day); return; }
    const a = document.activeElement;
    refocus.current = a instanceof HTMLTextAreaElement && ref.current?.contains(a) ? { el: a, start: a.selectionStart, end: a.selectionEnd } : null;
    setPop({ kind: 'spring', anchor: e.currentTarget });
  };
  // Приоритет (39_ТЗ, 4.7): так же; задача может уехать в блок или из него — карточка остаётся открытой.
  const canPriority = !task || canBePriority(task);
  const togglePriority = () => {
    if (task) { saveNow(); store.setPriority(task.id, !task.is_priority); }
    else ed.patchDraft({ is_priority: !fields.is_priority });
  };
  const pickSpring = (day: string) => {
    // Курсор вернуть до назначения: карточка может тут же уехать в другой список и взять его с собой.
    const r = refocus.current;
    refocus.current = null;
    if (r?.el.isConnected) { r.el.focus({ preventScroll: true }); r.el.setSelectionRange(r.start, r.end); }
    setPop(null);
    setSpring(day);
  };
  const sk = skillOf(store, { skill_id: fields.skill_id ?? null, project_id: fields.project_id ?? null, no_skill: fields.no_skill });
  const inheritedSkill = skillOf(store, { skill_id: null, project_id: fields.project_id ?? null }).skill;

  const chips: { key: PropKind; cls?: string; label: string; node: React.ReactNode }[] = [];
  if (fields.someday) chips.push({ key: 'when', label: 'Когда', node: <><Icon name="someday" size={14} color="#3E423C" width={1.9} />Когда-нибудь</> });
  else if (fields.when_date) {
    const isTodayDate = fields.when_date <= today;
    chips.push({
      key: 'when', label: 'Когда',
      node: isTodayDate
        ? (fields.when_evening ? <><EveningSquare size={phone ? 20 : 16} />Сегодня вечером</> : <><TodaySquare size={16} />Сегодня</>)
        : <><Icon name="when" size={14} color="#3E423C" width={1.9} />{fields.when_date === addDays(today, 1) ? 'Завтра' : shortDate(fields.when_date)}</>,
    });
  }
  if (fields.estimate_min != null) chips.push({ key: 'est', label: 'Оценка', node: <><Icon name="estimate" size={14} color="#3E423C" width={1.9} />{fmtMin(fields.estimate_min)}</> });
  const tpl = task ? templateOf(store.tasks, task) : null;
  const rule = tpl ? store.rules.find((r) => r.task_id === tpl.id) : undefined;
  if (rule) chips.push({
    key: 'repeat', label: 'Повтор',
    node: <><Icon name="repeat" size={14} color="#3E423C" width={1.9} />{describe(rule)}
      {/* Задача 13: подпись «привычка» — вторая часть плашки, как «из проекта» у навыка. */}
      {rule.is_habit && <span className="sub">· привычка</span>}
      {task?.is_template && <span className="sub">· {rule.next_date ? `следующая ${shortDate(rule.next_date)}` : 'после выполнения копии'}</span>}
      {task?.repeat_template_id && <span className="sub">· копия</span>}</>,
  });
  if (sk.skill) chips.push({
    key: 'skill', cls: 'skill', label: 'Навык',
    node: <><SkillGlyph skill={sk.skill} size={14} color="#3D6A00" />{sk.skill.name}{sk.inherited && <span className="sub">· из проекта</span>}</>,
  });
  // «Без навыка» явно в проекте с навыком — серый пунктирный чип; в проекте без навыка чипа нет, как раньше.
  const noSkillChip = !!fields.no_skill && !!inheritedSkill;
  if (noSkillChip) chips.push({
    key: 'skill', cls: 'no-skill', label: 'Навык',
    node: <><Icon name="noSkill" size={14} color="#8E9289" width={1.9} />Без навыка{!phone && <span className="sub">· в проекте — {inheritedSkill!.name}</span>}</>,
  });
  if (fields.project_id) chips.push({ key: 'proj', label: 'Проект', node: <><Icon name="project" size={14} color="#3E423C" width={1.9} /><span className="chip-name">{projectName(store, fields.project_id)}</span></> });

  const unset: { key: PropKind; icon: IconName; label: string }[] = [];
  if (!fields.when_date && !fields.someday && !fields.is_template) unset.push({ key: 'when', icon: 'when', label: 'Когда' });
  if (fields.estimate_min == null) unset.push({ key: 'est', icon: 'estimate', label: 'Оценка' });
  if (!sk.skill && !noSkillChip) unset.push({ key: 'skill', icon: 'skill', label: 'Навык' });
  if (!fields.project_id) unset.push({ key: 'proj', icon: 'project', label: 'Переместить в проект' });

  return (
    <div className={'card' + (phone ? ' card-phone' : '') + (phase === 'closing' ? ' mo-card-close mo-card-closed mo-card-moving' : motionCls ? ' ' + motionCls : '')}
      ref={ref} data-card-id={phase === 'open' ? task?.id : undefined} inert={phase !== 'open' || undefined}>
      <div className="card-head">
        {task ? <Checkbox task={task} size={phone ? 'phone' : 'mac'} /> : <span className={'cb' + (phone ? ' cb-phone' : '')} aria-hidden="true" />}
        <textarea ref={titleRef} className="card-title" rows={1} value={title} placeholder="Новая задача"
          aria-label="Название задачи"
          onChange={(e) => setTitle(e.target.value.replace(/\n/g, ' '))}
          enterKeyHint="done"
          // Enter в названии — завершить, как клик вне карточки. Заметки — кликом по «Заметки».
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); commitRef.current(); }
          }} />
      </div>
      <div className="card-body"><div className="card-body-in">
      {/* Заметка с адресом — ссылками; клик по тексту — правка (п. 6, 17_ТЗ). */}
      {!notesEdit && hasLink(notes) ? (
        <div className="card-notes notes-view" role="button" tabIndex={0} aria-label="Заметки — изменить"
          onClick={() => setNotesEdit(true)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setNotesEdit(true); } }}>
          <LinkText text={notes} />
        </div>
      ) : (
        <textarea ref={notesRef} className="card-notes" rows={1} value={notes} placeholder="Заметки" autoFocus={notesEdit}
          aria-label="Заметки" onChange={(e) => setNotes(e.target.value)} onBlur={() => setNotesEdit(false)} />
      )}
      <div className="card-foot">
        <div className="card-chips">
          {chips.map((c) => (
            <button key={c.key} type="button" className={'prop-chip' + (c.cls ? ' ' + c.cls : '')} aria-label={`${c.label}: изменить`} data-prop={c.key}
              onClick={openPop(c.key)}>{c.node}</button>
          ))}
        </div>
        <div className="card-buttons">
          {canSpring && <SpringButton on={springOn} open={pop?.kind === 'spring'} onClick={toggleSpring} />}
          {canPriority && <PriorityButton on={!!fields.is_priority} template={fields.is_template} onClick={togglePriority} />}
          {unset.map((u) => (
            <button key={u.key} type="button" className="prop-btn" aria-label={u.label} title={u.label} data-prop={u.key} onClick={openPop(u.key)}>
              <Icon name={u.icon} size={17} color="#3E423C" />
            </button>
          ))}
          {!rule && (
            // Новая задача: как только есть название — повтор доступен (задача сохраняется и открывается «Повторять»).
            <button type="button" className="prop-btn" aria-label="Повтор" title={task || title.trim() ? 'Повтор' : 'Повтор — сначала название'}
              disabled={!task && !title.trim()}
              onClick={() => (task ? setRepeatOpen(true) : ed.saveDraftAndRepeat(state.current.title, state.current.notes))}>
              <Icon name="repeat" size={17} color={!task && !title.trim() ? '#BFC3BA' : '#3E423C'} />
            </button>
          )}
          <button type="button" className="prop-btn" aria-label="Дедлайн" title="Дедлайн — этап 3" disabled>
            <Icon name="deadline" size={17} color="#8E9289" />
          </button>
        </div>
      </div>
      {noSkillChip && phone && (
        <p className="no-skill-note">В проекте навык «{inheritedSkill!.name}», но эта задача — без навыка: часов не даёт.</p>
      )}
      </div></div>
      {pop?.kind === 'when' && (
        <WhenPicker anchor={pop.anchor} onClose={closePop} onPick={set}
          value={{ when_date: fields.when_date ?? null, when_evening: !!fields.when_evening, someday: !!fields.someday }} />
      )}
      {pop?.kind === 'spring' && <SpringDayPicker anchor={pop.anchor} onClose={closePop} onPick={pickSpring} />}
      {pop?.kind === 'est' && (
        <EstimatePicker anchor={pop.anchor} onClose={() => setPop(null)} value={fields.estimate_min ?? null}
          onPick={(v) => set({ estimate_min: v })} />
      )}
      {pop?.kind === 'skill' && (
        <SkillPicker anchor={pop.anchor} onClose={() => setPop(null)} value={fields.skill_id ?? null} noSkill={!!fields.no_skill} inherited={inheritedSkill}
          onPick={(id, none) => set({ skill_id: id, no_skill: !!none })} />
      )}
      {pop?.kind === 'repeat' && task && <RepeatDialog task={task} onClose={() => setPop(null)} />}
      {repeatOpen && task && <RepeatDialog task={task} onClose={() => setRepeatOpen(false)} />}
      {pop?.kind === 'proj' && (
        <MovePicker anchor={pop.anchor} onClose={() => setPop(null)}
          task={{ project_id: fields.project_id ?? null, area_id: fields.area_id ?? null }}
          onPick={(to) => (task ? act.move(task, to) : ed.patchDraft(to))} />
      )}
    </div>
  );
}

type PropKind = 'spring' | 'when' | 'est' | 'skill' | 'proj' | 'repeat';
