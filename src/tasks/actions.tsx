import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore, useToday } from '../lib/store';
import { orderAfter, skillOf, sortedAreas } from '../lib/views';
import { EstimatePicker, SkillPicker, WhenPicker } from './pickers';
import { RepeatDialog } from './repeat';
import type { Task } from '../lib/types';
import { Icon, Ring } from '../ui/icons';
import { Pop, PopItem, PopSep, type Anchor } from '../ui/Pop';
import { menuProjects } from '../shell/Sidebar';
import { useEditing } from './editing';
import { SpringDayPicker } from './spring';
import { canBePriority } from '../../supabase/functions/_shared/melvl/priority.ts';
import { canBeSpring, springDay, springTarget } from '../../supabase/functions/_shared/melvl/spring.ts';

/** Действия с задачей — общие для панели, меню «…» и меню правого клика. */
export function useTaskActions() {
  const store = useStore();
  const ed = useEditing();
  const nav = useNavigate();
  return {
    remove(t: Task) {
      // Сначала записать набранное: «Отменить» вернёт задачу с ним.
      if (ed.editingId === t.id) { ed.saveOpen(); ed.close(); }
      if (ed.selectedId === t.id) ed.select(null);
      store.withUndo('Задача удалена', () => store.remove('tasks', t.id));
    },
    move(t: Task, to: { project_id: string | null; area_id: string | null }) {
      ed.commitOpen();
      store.withUndo('Задача перемещена', () => store.patch('tasks', t.id, to));
    },
    duplicate(t: Task) {
      ed.commitOpen();
      const fresh = store.tasks.find((x) => x.id === t.id) ?? t;
      const siblings = store.tasks.filter((x) => x.project_id === fresh.project_id && !x.deleted_at);
      let copyId = '';
      store.withUndo('Задача продублирована', () => {
        // Дубликат пружины — обычная задача (37_ТЗ, правило 11); приоритет (в rest) у дубликата остаётся (39_ТЗ, правило 10).
        // no_skill сохраняется (в rest); дата дубликата поставлена руками сейчас — не «новая» (п. 9).
        const { id: _id, created_at: _c, completed_at: _d, logged_at: _l, repeat_template_id: _r, repeat_date: _rd, when_set_at: _w, new_seen_at: _n, spring_date: _sp, ...rest } = fresh;
        void _id; void _c; void _d; void _l; void _r; void _rd; void _w; void _n; void _sp;
        copyId = store.insert('tasks', {
          ...rest, status: 'open',
          sort_order: orderAfter(siblings, fresh, 'sort_order'),
          today_order: orderAfter(store.tasks.filter((x) => !x.deleted_at), fresh, 'today_order'),
        }).id;
      });
      ed.select(copyId);
    },
    /** Новый проект в той же области с названием и заметками задачи; задача удаляется. */
    makeProject(t: Task) {
      ed.commitOpen();
      const fresh = store.tasks.find((x) => x.id === t.id) ?? t;
      const area = fresh.area_id ?? store.projects.find((p) => p.id === fresh.project_id)?.area_id ?? null;
      const siblings = store.projects.filter((p) => p.area_id === area);
      let pid = '';
      store.withUndo('Задача стала проектом', () => {
        pid = store.insert('projects', {
          area_id: area, name: fresh.title, notes: fresh.notes,
          sort_order: Math.max(0, ...siblings.map((p) => p.sort_order)) + 1,
        }).id;
        store.remove('tasks', fresh.id);
      });
      ed.close();
      nav(`/project/${pid}`);
    },
  };
}

/** Окно «Переместить»: Входящие, проекты без области, области с проектами. */
type Place = { project_id: string | null; area_id: string | null };
export function MovePicker({ task, anchor, onClose, onPick }: {
  task: Place; anchor: Anchor | null; onClose: () => void; onPick: (to: Place) => void;
}) {
  const store = useStore();
  const projects = menuProjects(store.projects).filter((p) => p.status === 'open');
  const go = (to: Place) => { onClose(); onPick(to); };
  const inInbox = !task.project_id && !task.area_id;
  return (
    <Pop anchor={anchor} onClose={onClose} title="Переместить" width={280}>
      <PopItem icon="inbox" label="Входящие" selected={inInbox} onClick={() => go({ project_id: null, area_id: null })} />
      {projects.filter((p) => !p.area_id).map((p) => (
        <ProjectItem key={p.id} name={p.name} selected={task.project_id === p.id} onClick={() => go({ project_id: p.id, area_id: null })} />
      ))}
      {sortedAreas(store).map((a) => (
        <div key={a.id} style={{ display: 'contents' }}>
          <PopSep />
          <PopItem icon="area" label={a.name || 'Новая область'} selected={!task.project_id && task.area_id === a.id}
            onClick={() => go({ project_id: null, area_id: a.id })} />
          {projects.filter((p) => p.area_id === a.id).map((p) => (
            <ProjectItem key={p.id} name={p.name} selected={task.project_id === p.id} onClick={() => go({ project_id: p.id, area_id: null })} />
          ))}
        </div>
      ))}
    </Pop>
  );
}

function ProjectItem({ name, selected, onClick }: { name: string; selected: boolean; onClick: () => void }) {
  return (
    <button type="button" className={'pop-item' + (selected ? ' selected' : '')} aria-pressed={selected} onClick={onClick} title={name}>
      <span style={{ display: 'flex', width: 17, justifyContent: 'center' }}><Ring size={16} progress={0} /></span>
      <span className="pop-label" style={{ fontWeight: 600 }}>{name || 'Новый проект'}</span>
      {selected && <Icon name="check" size={15} color="#C5F25A" width={2.4} />}
    </button>
  );
}

/** Меню «…» раскрытой задачи. */
export function TaskMoreMenu({ task, anchor, onClose, onRepeat }: { task: Task; anchor: Anchor | null; onClose: () => void; onRepeat: () => void }) {
  const act = useTaskActions();
  return (
    <Pop anchor={anchor} onClose={onClose} title="Действия с задачей" width={240}>
      <PopItem icon="duplicate" label="Дублировать" onClick={() => { onClose(); act.duplicate(task); }} />
      <PopItem icon="project" label="Сделать проектом" onClick={() => { onClose(); act.makeProject(task); }} />
      <PopItem icon="repeat" label="Повторять…" onClick={() => { onClose(); onRepeat(); }} />
    </Pop>
  );
}

/**
 * Панель действий раскрытой задачи: Переместить · корзина · «…».
 * Mac — в нижней панели (52), iPhone — плавающая тёмная панель над низом экрана.
 */
export function TaskActionBar({ task, floating }: { task: Task; floating?: boolean }) {
  const act = useTaskActions();
  const [open, setOpen] = useState<'move' | 'more' | 'repeat' | null>(null);
  const moveRef = useRef<HTMLButtonElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const color = floating ? '#FFFFFF' : '#3E423C';
  return (
    <div className={floating ? 'float-bar' : 'action-bar'} data-keep-card role="toolbar" aria-label="Действия с задачей">
      <button ref={moveRef} type="button" className="action-btn" aria-expanded={open === 'move'}
        onClick={() => setOpen(open === 'move' ? null : 'move')}>
        <Icon name="move" size={floating ? 22 : 18} color={color} />Переместить
      </button>
      <button type="button" className="action-btn icon-only" aria-label="Удалить задачу" title="Удалить задачу"
        onClick={() => act.remove(task)}>
        <Icon name="trash" size={floating ? 22 : 18} color={color} />
      </button>
      <button ref={moreRef} type="button" className="action-btn icon-only" aria-label="Ещё" title="Ещё" aria-expanded={open === 'more'}
        onClick={() => setOpen(open === 'more' ? null : 'more')}>
        <Icon name="more" size={floating ? 22 : 18} color={color} width={3} />
      </button>
      {open === 'move' && <MovePicker task={task} anchor={moveRef.current} onClose={() => setOpen(null)} onPick={(to) => act.move(task, to)} />}
      {open === 'more' && <TaskMoreMenu task={task} anchor={moreRef.current} onClose={() => setOpen(null)} onRepeat={() => setOpen('repeat')} />}
      {open === 'repeat' && <RepeatDialog task={task} onClose={() => setOpen(null)} />}
    </div>
  );
}

type Sub = 'when' | 'move' | 'est' | 'skill' | 'repeat' | 'spring' | null;

/** Окна свойств для задачи вне карточки (меню правого клика, нижняя панель Mac). */
export function TaskPropPicker({ task, kind, anchor, onClose }: { task: Task; kind: Exclude<Sub, null | 'repeat' | 'spring'>; anchor: Anchor; onClose: () => void }) {
  const store = useStore();
  const act = useTaskActions();
  const patch = (c: Partial<Task>) => store.patch('tasks', task.id, c);
  if (kind === 'when') return <WhenPicker anchor={anchor} onClose={onClose} onPick={patch} value={task} />;
  if (kind === 'est') return <EstimatePicker anchor={anchor} onClose={onClose} value={task.estimate_min} onPick={(v) => patch({ estimate_min: v })} />;
  if (kind === 'skill') {
    const inherited = skillOf(store, { skill_id: null, project_id: task.project_id }).skill;
    return <SkillPicker anchor={anchor} onClose={onClose} value={task.skill_id} noSkill={task.no_skill} inherited={inherited}
      onPick={(id, none) => patch({ skill_id: id, no_skill: !!none })} />;
  }
  return <MovePicker task={task} anchor={anchor} onClose={onClose} onPick={(to) => act.move(task, to)} />;
}

/** Меню по правому клику: Когда · Переместить · Оценка · Навык · Повторять · Пружина · Приоритет · Дублировать · Сделать проектом · Удалить. */
export function TaskContextMenu({ task, at, onClose }: { task: Task; at: { x: number; y: number }; onClose: () => void }) {
  const act = useTaskActions();
  const store = useStore();
  const today = useToday();
  const [sub, setSub] = useState<Sub>(null);
  const setSpring = (day: string | null) => { onClose(); store.setSpring(task.id, day); };
  if (sub === 'spring') return <SpringDayPicker anchor={at} onClose={onClose} onPick={setSpring} />;
  if (sub === 'repeat') return <RepeatDialog task={task} onClose={onClose} />;
  if (sub) return <TaskPropPicker task={task} kind={sub} anchor={at} onClose={onClose} />;
  // Пружина (37_ТЗ, 4.7): назначена — снять; день известен — сразу; иначе выбор дня на месте меню.
  const day = springTarget(task, today);
  const item = (icon: React.ComponentProps<typeof PopItem>['icon'], label: string, run: () => void, disabled?: boolean) => (
    <PopItem icon={icon} label={label} disabled={disabled} onClick={run} />
  );
  return (
    <Pop anchor={at} onClose={onClose} variant="light" width={240} title="Действия с задачей">
      {item('when', 'Когда…', () => setSub('when'))}
      {item('move', 'Переместить…', () => setSub('move'))}
      {item('estimate', 'Оценка…', () => setSub('est'))}
      {item('skill', 'Навык…', () => setSub('skill'))}
      {item('repeat', 'Повторять…', () => setSub('repeat'))}
      {canBeSpring(task) && (springDay(task, today)
        ? item('spring', 'Снять пружину', () => setSpring(null))
        : day ? item('spring', 'Назначить пружину', () => setSpring(day)) : item('spring', 'Назначить пружину…', () => setSub('spring')))}
      {canBePriority(task) && item('priority', task.is_priority ? 'Снять приоритет' : 'Сделать приоритетной', () => { onClose(); store.setPriority(task.id, !task.is_priority); })}
      <PopSep />
      {item('duplicate', 'Дублировать', () => { onClose(); act.duplicate(task); })}
      {item('project', 'Сделать проектом…', () => { onClose(); act.makeProject(task); })}
      <PopSep />
      {item('trash', 'Удалить', () => { onClose(); act.remove(task); })}
    </Pop>
  );
}
