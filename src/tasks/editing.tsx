import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../lib/store';
import { orderAfter } from '../lib/views';
import type { Task } from '../lib/types';
import { keepPriority } from '../../supabase/functions/_shared/melvl/priority.ts';
import { keepSpring } from '../../supabase/functions/_shared/melvl/spring.ts';

/** Контекст текущего раздела: что получает новая задача и в каком списке она встаёт. */
export type NewTaskContext = {
  defaults: Partial<Task>;
  list: Task[];
  /** В «Сегодня» новая задача встаёт в группу выделенной (тот же проект/область/вечер). */
  inheritFromSelected?: (keyof Task)[];
  orderKey?: 'sort_order' | 'today_order';
  /** Своё действие для «+» / ⌘N (в области — новый проект). */
  onNew?: () => void;
};

export type Draft = { afterId: string | null; fields: Partial<Task> };

/** Сохранить и закрыть карточку; save — только записать текст. */
type Commit = (() => void) & { save?: () => void };

type Editing = {
  selectedId: string | null;
  editingId: string | null;
  draft: Draft | null;
  select: (id: string | null) => void;
  open: (id: string) => void;
  close: () => void;
  /** Закрыть, только если раскрыта именно эта задача. */
  closeIf: (id: string) => void;
  requestNew: () => void;
  /** Сохранить новую задачу; возвращает её (пустая не создаётся — null). */
  saveDraft: (title: string, notes: string) => Task | null;
  /** Новую задачу — сохранить, раскрыть как обычную и сразу открыть «Повторять» (п. 1, 17_ТЗ). */
  saveDraftAndRepeat: (title: string, notes: string) => void;
  /** Задача, у которой при раскрытии нужно открыть «Повторять»; карточка забирает флажок один раз. */
  takePendingRepeat: (id: string) => boolean;
  /** Поменять свойства новой (ещё не сохранённой) задачи. */
  patchDraft: (changes: Partial<Task>) => void;
  register: (ctx: NewTaskContext | null) => void;
  /** Раскрытая карточка сообщает, как сохранить свои правки (для действий панели). */
  setCommit: (fn: Commit | null) => void;
  /** Снять свою функцию сохранения — только если зарегистрирована именно она (уходящая карточка не снимает чужую, 34_ТЗ). */
  releaseCommit: (fn: () => void) => void;
  /** Записать набранный текст раскрытой карточки, не закрывая её. */
  saveOpen: () => void;
  /** Сохранить и закрыть раскрытую карточку. */
  commitOpen: () => void;
};

const Ctx = createContext<Editing | null>(null);
export const useEditing = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('EditingProvider missing');
  return c;
};

export function EditingProvider({ children }: { children: React.ReactNode }) {
  const store = useStore();
  const [selectedId, setSelected] = useState<string | null>(null);
  const [editingId, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const ctxRef = useRef<NewTaskContext | null>(null);

  const register = useCallback((ctx: NewTaskContext | null) => { ctxRef.current = ctx; }, []);
  const commitRef = useRef<Commit | null>(null);
  const setCommit = useCallback((fn: Commit | null) => { commitRef.current = fn; }, []);
  const releaseCommit = useCallback((fn: () => void) => { if (commitRef.current === fn) commitRef.current = null; }, []);
  const saveOpen = useCallback(() => { commitRef.current?.save?.(); }, []);
  const commitOpen = useCallback(() => { commitRef.current?.(); }, []);

  const requestNew = useCallback(() => {
    // Без раздела (экран меню на iPhone) — новая задача во Входящие.
    const ctx = ctxRef.current ?? { defaults: {}, list: [] };
    if (ctx.onNew) { ctx.onNew(); return; }
    const sel = ctx.list.find((t) => t.id === selectedId);
    // id — заранее: карточка новой задачи и строка после сохранения — один и тот же элемент (34_ТЗ, пункт 3: карточка сворачивается в строку).
    const fields: Partial<Task> = { ...ctx.defaults, id: crypto.randomUUID() };
    if (sel) for (const k of ctx.inheritFromSelected ?? []) (fields as Record<string, unknown>)[k] = sel[k];
    fields.sort_order = orderAfter(ctx.list, sel, 'sort_order');
    fields.today_order = orderAfter(ctx.list, sel, 'today_order');
    setEditing(null);
    setDraft({ afterId: sel?.id ?? null, fields });
  }, [selectedId]);

  const draftRef = useRef(draft);
  draftRef.current = draft;
  const { insert, setSpring } = store;
  const saveDraft = useCallback((title: string, notes: string): Task | null => {
    const d = draftRef.current;
    if (!d) return null;
    draftRef.current = null;
    setDraft(null);
    // Пустая новая задача при закрытии не создаётся.
    if (title.trim() || notes.trim()) {
      // Сначала задача без пометки, потом пружина отдельным шагом: «Отменить» в «Пружина заменена» не удалит новую задачу (37_ТЗ).
      const { spring_date: spring, ...fields } = d.fields;
      const t = insert('tasks', { ...fields, title: title.trim(), notes });
      if (spring) setSpring(t.id, spring);
      setSelected(t.id);
      return t;
    }
    return null;
  }, [insert, setSpring]);
  const pendingRepeat = useRef<string | null>(null);
  const saveDraftAndRepeat = useCallback((title: string, notes: string) => {
    const t = saveDraft(title, notes);
    if (!t) return;
    pendingRepeat.current = t.id;
    setSelected(t.id);
    setEditing(t.id);
  }, [saveDraft]);
  const takePendingRepeat = useCallback((id: string) => {
    if (pendingRepeat.current !== id) return false;
    pendingRepeat.current = null;
    return true;
  }, []);

  const value = useMemo<Editing>(() => ({
    selectedId, editingId, draft,
    select: (id) => setSelected(id),
    open: (id) => { setDraft(null); setSelected(id); setEditing(id); },
    close: () => setEditing(null),
    closeIf: (id) => setEditing((cur) => (cur === id ? null : cur)),
    requestNew, saveDraft, saveDraftAndRepeat, takePendingRepeat, register, setCommit, releaseCommit, saveOpen, commitOpen,
    patchDraft: (changes) => setDraft((d) => (d ? { ...d, fields: { ...d.fields, ...keepSpring(d.fields, keepPriority(d.fields, changes)) } } : d)),
  }), [selectedId, editingId, draft, requestNew, saveDraft, saveDraftAndRepeat, takePendingRepeat, register, setCommit, releaseCommit, saveOpen, commitOpen]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** ⌘S (24_ТЗ, п. 2): открыть окно «Когда» у поля карточки / у строки выделенной задачи (detail — id задачи). */
export const WHEN_CARD_EVENT = 'melvl:when-card';
export const WHEN_ROW_EVENT = 'melvl:when-row';

/** Раздел сообщает, куда и с чем создавать новую задачу. */
export function useNewTaskContext(ctx: NewTaskContext) {
  const { register } = useEditing();
  useEffect(() => { register(ctx); });
  useEffect(() => () => register(null), [register]);
}
