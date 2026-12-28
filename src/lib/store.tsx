import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from './supabase';
import { addDays, iso, todayISO } from './dates';
import { repeatFirst, repeatNext, type RepeatRule } from './repeat';
import { copiesCreatedSince } from './newTasks';
import type { Area, Goal, GoalMeasurement, GoalStep, Project, Settings, Skill, TableName, Tables, Task } from './types';
import type { TimeCategory, TimeDirection, TimeSlot, TimeStage, TimeWeekSchedule } from './time/types';
import type { SlotChange } from './time/day';
import { motionOrigin } from './motion/origin.ts';
import { isListed } from './views';
import { canBePriority, keepPriority, prioritySwap } from '../../supabase/functions/_shared/melvl/priority.ts';
import { canBeSpring, isSpring, keepSpring, springChanges, springDay, springOnRestore, springOthers } from '../../supabase/functions/_shared/melvl/spring.ts';

export type Data = {
  areas: Area[]; projects: Project[]; tasks: Task[]; skills: Skill[];
  goals: Goal[]; goal_steps: GoalStep[]; goal_measurements: GoalMeasurement[];
  /** Учёт времени (этап 5): справочники, рабочие дни недели, слоты. */
  time_categories: TimeCategory[]; time_directions: TimeDirection[]; time_stages: TimeStage[];
  time_week_schedules: TimeWeekSchedule[]; time_slots: TimeSlot[];
  /** Удалённые проекты, на которые отмечено время: в отчётах их часы остаются. */
  timeProjects: Project[];
  /** Удалённые копии привычек: в списках их нет, но в сводке главы они — «положено» (решение 13 нояб.). */
  habitGhosts: Task[];
  rules: RepeatRule[];
  settings: Settings;
  loading: boolean;
};

type Store = Data & {
  insert<T extends TableName>(table: T, row: Partial<Tables[T]>): Tables[T];
  patch<T extends TableName>(table: T, id: string, changes: Partial<Tables[T]>): void;
  remove(table: TableName, id: string): void;
  /** Действие, которое можно отменить («Отменить» в плашке или ⌘Z). */
  withUndo(message: string, fn: () => void, onUndo?: () => void, quiet?: boolean): void;
  /** Отменить последнее такое действие. false — отменять нечего. */
  undo(): boolean;
  toast: (msg: string, action?: ToastAction) => void;
  /** Настройки аккаунта (одна строка на владельца; RLS ограничивает своей). */
  patchSettings(changes: Partial<Settings>): void;
  /** Включить или изменить повтор: задача становится шаблоном, копии создаются по правилу (в базе). */
  setRepeat(taskId: string, r: RepeatInput): Promise<void>;
  /** Остановить повтор: шаблон становится обычной задачей. */
  stopRepeat(taskId: string): Promise<void>;
  /** Поставить / очистить слоты дня (одна правка — одна отмена). value: null — очистить. */
  setSlots(date: string, changes: SlotChange[]): void;
  /** Назначить задачу пружиной на day (сегодня или завтра) или снять (null). Одна отмена на всё действие (37_ТЗ). */
  setSpring(id: string, day: string | null): void;
  /** Сделать задачу приоритетной или снять приоритет. Одна отмена на действие (39_ТЗ). */
  setPriority(id: string, on: boolean): void;
  /** Перечитать данные (например, после отметки копии «после выполнения»). */
  reload(): Promise<void>;
};

type ToastAction = { label: string; run: () => void };
export type RepeatInput = Pick<RepeatRule, 'kind' | 'every' | 'unit' | 'weekdays' | 'month_day' | 'end_date' | 'is_habit'> & { start: string };
type UndoStep =
  | { kind: 'insert'; table: TableName; id: string }
  | { kind: 'remove'; table: TableName; row: { id: string } }
  | { kind: 'patch'; table: TableName; id: string; prev: Record<string, unknown> }
  | { kind: 'slots'; date: string; prev: SlotChange[] };

const Ctx = createContext<Store | null>(null);

export function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error('Store not mounted');
  return s;
}

export const DEFAULT_SETTINGS: Settings = {
  log_mode: 'manual', today_view: 'projects', last_auto_log: null, character_seen_at: null, tree_layout: null, today_ack_at: null,
  time_summary_tables: null, time_projects_pick: null, spring_place: 'top', priority_place: 'top',
};
const SETTINGS_KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[];
const SETTINGS_COLS = SETTINGS_KEYS.join(',');
const TIME_TABLES = ['time_categories', 'time_directions', 'time_stages', 'time_week_schedules'] as const;
const TABLES = ['areas', 'projects', 'tasks', 'skills', 'goals', 'goal_steps', 'goal_measurements', ...TIME_TABLES] as const;
const SLOT_COLS = 'date,slot,category_id,direction_id,project_id,stage_id,updated_at';
const slotKey = (date: string, slot: number) => `slot:${date}:${slot}`;

const now = () => new Date().toISOString();

/** Плашка, когда вместе с приоритетом поменялось время дня (39_ТЗ, правило 4). */
const SWAP_TOAST = { day: 'Теперь дневная и приоритетная', evening: 'Теперь вечерняя, приоритет снят' };

function defaults<T extends TableName>(table: T, row: Partial<Tables[T]>): Tables[T] {
  const id = row.id ?? crypto.randomUUID();
  const base = { id, deleted_at: null, sort_order: Date.now() / 1000 };
  if (table === 'areas') return { ...base, name: '', ...row } as Tables[T];
  if (table === 'projects') return {
    ...base, area_id: null, name: '', notes: '', default_skill_id: null, is_quest: false,
    quest_estimate_min: null, status: 'open', completed_at: null, logged_at: null, priority_place: 'list', ...row,
  } as Tables[T];
  if (table === 'tasks') return {
    ...base, project_id: null, area_id: null, title: '', notes: '', when_date: null, when_evening: false,
    someday: false, estimate_min: null, skill_id: null, deadline: null, status: 'open', completed_at: null,
    logged_at: null, today_order: Date.now() / 1000, repeat_template_id: null, repeat_date: null, is_template: false, is_habit: false,
    no_skill: false, new_seen_at: null, spring_date: null, is_priority: false, created_at: now(), ...row,
    // Дата «Когда» поставлена сейчас (руками) — для правила «новых» (в базе то же делает триггер).
    when_set_at: (row as Partial<Task>).when_set_at ?? ((row as Partial<Task>).when_date ? now() : null),
  } as Tables[T];
  if (table === 'goals') return {
    ...base, title: '', metric: '', start_value: 0, target_value: 0, criterion: '', calc: 'once', period_n: 3,
    period_unit: 'month', due_date: null, review_date: null, status: 'active', achieved_at: null, ...row,
  } as Tables[T];
  if (table === 'goal_steps') return {
    ...base, goal_id: '', title: '', threshold: 0, calc: 'goal', taken_at: null, taken_manual: false, ...row,
  } as Tables[T];
  if (table === 'goal_measurements') {
    // Дата замера — всегда из формы (локальный день); в базе значения по умолчанию нет.
    const { sort_order: _s, ...rest } = base;
    return { ...rest, goal_id: '', date: todayISO(), value: 0, comment: '', ...row } as Tables[T];
  }
  if (table === 'time_categories') return { ...base, name: '', color: 'graphite', status: 'active', ...row } as Tables[T];
  if (table === 'time_directions') return {
    ...base, category_id: '', name: '', status: 'active', norm_type: 'none', norm_min: 0, area_id: null, ...row,
  } as Tables[T];
  if (table === 'time_stages') return { ...base, direction_id: '', name: '', status: 'active', ...row } as Tables[T];
  if (table === 'time_week_schedules') {
    const { sort_order: _s, deleted_at: _d, ...rest } = base;
    return { ...rest, direction_id: '', week_start: '', days: 0, ...row } as Tables[T];
  }
  return { ...base, name: '', branch: 'creator', icon: '', active: true, created_at: now(), ...row } as Tables[T];
}

/**
 * Данные в памяти + запись в Supabase.
 * Правка применяется сразу; при ошибке сервера — откат и тихое сообщение.
 * `offline` — локальный просмотр без входа (только dev, ?preview): в базу ничего не пишется.
 */
export function StoreProvider({ children, offline, seed }: { children: React.ReactNode; offline?: boolean; seed?: Partial<Data> }) {
  const [data, setData] = useState<Data>({
    areas: [], projects: [], tasks: [], skills: [], goals: [], goal_steps: [], goal_measurements: [], habitGhosts: [],
    time_categories: [], time_directions: [], time_stages: [], time_week_schedules: [], time_slots: [], timeProjects: [],
    rules: [], settings: DEFAULT_SETTINGS, loading: !offline, ...seed,
  });
  const [toastMsg, setToastMsg] = useState<{ msg: string; action?: ToastAction; id: number } | null>(null);
  const recorder = useRef<UndoStep[] | null>(null);
  /** Идёт отмена: её правки сами в отмену не пишутся. */
  const undoing = useRef(false);
  /** Плашка про время дня из правки внутри withUndo — вместо сообщения самого действия (39_ТЗ). */
  const swapToast = useRef<string | null>(null);
  const withUndoRef = useRef<Store['withUndo']>(() => {});
  const undoStack = useRef<{ message: string; steps: UndoStep[]; onUndo?: () => void }[]>([]);
  const toastTimer = useRef<number | undefined>(undefined);
  const dataRef = useRef(data);
  dataRef.current = data;

  const toast = useCallback((msg: string, action?: ToastAction) => {
    setToastMsg({ msg, action, id: Date.now() }); // новый тост — новый узел: старый уходит вверх (пункт 15)
    window.clearTimeout(toastTimer.current);
    // С кнопкой «Отменить» плашка держится 6 секунд (п. 6.8), иначе 3,5.
    toastTimer.current = window.setTimeout(() => setToastMsg(null), action ? 6000 : 3500);
  }, []);

  const load = useCallback(async () => {
    if (!supabase || offline) return;
    const init = await supabase.rpc('init_user');
    // Копии повторов на сегодня (по дате устройства); расписание в базе делает то же в 00:05 по Москве.
    const gen = await supabase.rpc('generate_my_repeats', { p_today: todayISO() });
    if (gen.error) console.warn('generate_my_repeats', gen.error.message);
    const [a, p, t, s, st, rr, g, gs, gm, hg] = await Promise.all([
      supabase.from('areas').select('*').is('deleted_at', null).order('sort_order'),
      supabase.from('projects').select('*').is('deleted_at', null).order('sort_order'),
      supabase.from('tasks').select('*').is('deleted_at', null).order('sort_order'),
      supabase.from('skills').select('*').is('deleted_at', null).order('sort_order'),
      supabase.from('settings').select(SETTINGS_COLS).maybeSingle(),
      supabase.from('repeat_rules').select('task_id,kind,every,unit,weekdays,month_day,anchor_date,next_date,end_date,is_habit'),
      supabase.from('goals').select('*').is('deleted_at', null).order('sort_order'),
      supabase.from('goal_steps').select('*').is('deleted_at', null).order('sort_order'),
      supabase.from('goal_measurements').select('*').is('deleted_at', null).order('date'),
      supabase.from('tasks').select('*').eq('is_habit', true).not('repeat_template_id', 'is', null).not('deleted_at', 'is', null),
    ]);
    const time = await loadTime(supabase);
    const err = init.error || a.error || p.error || t.error || s.error || st.error || g.error || gs.error || gm.error || time.error;
    if (err) { toast('Не удалось загрузить данные'); console.error(err); }
    // Загрузка (и перезагрузка после отметки, возврата на экран, переподключения) — не моё действие: без анимации.
    motionOrigin.markRemote();
    setData((d) => ({
      areas: (a.data as Area[]) ?? d.areas,
      projects: (p.data as Project[]) ?? d.projects,
      tasks: (t.data as Task[]) ?? d.tasks,
      skills: (s.data as Skill[]) ?? d.skills,
      goals: num(g.data as Goal[] | null, ['start_value', 'target_value']) ?? d.goals,
      goal_steps: num(gs.data as GoalStep[] | null, ['threshold']) ?? d.goal_steps,
      goal_measurements: num(gm.data as GoalMeasurement[] | null, ['value']) ?? d.goal_measurements,
      habitGhosts: (hg.data as Task[]) ?? d.habitGhosts,
      settings: (st.data as unknown as Settings) ?? d.settings,
      rules: (rr.data as RepeatRule[]) ?? d.rules,
      // Ошибка загрузки времени — оставляем то, что было в памяти .
      ...(time.error ? pickTime(d) : time.data),
      loading: false,
    }));
  }, [offline, toast]);

  // После полуночи — копии повторов на новый день.
  const today = useToday();
  const firstDay = useRef(today);
  useEffect(() => {
    if (today === firstDay.current) return;
    firstDay.current = today;
    if (offline) { motionOrigin.markRemote(); setData((d) => generateLocal(d, today)); }
    else void load();
  }, [today, load, offline]);

  useEffect(() => { void load(); }, [load]);
  const loadRef = useRef(load);
  loadRef.current = load;

  // Realtime (п. 6.6): изменения с других устройств приходят сразу.
  // Пока своя запись по строке не подтверждена сервером, события по ней не применяются —
  // иначе эхо предыдущей правки на миг откатило бы более новую.
  useEffect(() => {
    const sb = supabase;
    if (!sb || offline) return;
    let channel: ReturnType<typeof sb.channel> | null = null;
    let dropped = false;
    let alive = true;
    void sb.auth.getSession().then(({ data: s }) => {
      const uid = s.session?.user.id;
      if (!alive || !uid) return;
      channel = sb.channel('melvl-' + uid);
      for (const table of [...TABLES, 'repeat_rules', 'settings', 'time_slots'] as const) {
        channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `owner=eq.${uid}` },
          (e) => applyRemote(table, e.eventType, e.new as Record<string, unknown>, e.old as Record<string, unknown>));
      }
      // На события DELETE фильтр по owner не действует — подписка на них отдельно, без фильтра (ключи — uuid, чужих строк в данных нет).
      for (const table of ['repeat_rules'] as const) {
        channel.on('postgres_changes', { event: 'DELETE', schema: 'public', table },
          (e) => applyRemote(table, 'DELETE', {}, e.old as Record<string, unknown>));
      }
      // Слоты удаляются по-настоящему: в событии — ключ (owner, date, slot), чужие отбрасываем по owner.
      channel.on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'time_slots' }, (e) => {
        const old = e.old as Record<string, unknown>;
        if (old.owner === uid) applyRemote('time_slots', 'DELETE', {}, old);
      });
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          // Переподключились после обрыва — подтянуть то, что пропустили.
          if (dropped) void loadRef.current();
          dropped = false;
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          dropped = true;
        }
      });
    });
    return () => { alive = false; if (channel) void sb.removeChannel(channel); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offline]);

  // iPhone усыпляет соединение, когда приложение свёрнуто, — при возврате на экран подтягиваем пропущенное.
  useEffect(() => {
    let last = 0;
    const on = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 5000) return;
      last = Date.now();
      void load();
    };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, [load]);

  /** Строки, по которым своя запись ещё в пути (id → сколько запросов). */
  const pending = useRef(new Map<string, number>());
  const track = useCallback(<R,>(id: string, p: PromiseLike<R>) => {
    pending.current.set(id, (pending.current.get(id) ?? 0) + 1);
    const done = () => {
      const n = (pending.current.get(id) ?? 1) - 1;
      if (n <= 0) pending.current.delete(id); else pending.current.set(id, n);
    };
    return Promise.resolve(p).then((r) => { done(); return r; }, (e) => { done(); throw e; });
  }, []);

  const applyRemote = (table: TableName | 'repeat_rules' | 'settings' | 'time_slots', type: string, row: Record<string, unknown>, old: Record<string, unknown>) => {
    // Пришло с другого устройства или от Claude — встаёт сразу (34_ТЗ, раздел 2).
    motionOrigin.markRemote();
    if (table === 'settings') {
      if (type === 'DELETE' || pending.current.has('settings')) return;
      const next = {} as Record<string, unknown>;
      for (const k of SETTINGS_KEYS) next[k] = row[k] ?? null;
      setData((d) => ({ ...d, settings: next as Settings }));
      return;
    }
    if (table === 'time_slots') {
      const date = (row.date ?? old.date) as string | undefined;
      const slot = (row.slot ?? old.slot) as number | undefined;
      if (!date || slot === undefined || pending.current.has(slotKey(date, slot))) return;
      setData((d) => {
        const rest = d.time_slots.filter((x) => !(x.date === date && x.slot === slot));
        if (type === 'DELETE') return rest.length === d.time_slots.length ? d : { ...d, time_slots: rest };
        const r = row as unknown as TimeSlot;
        return { ...d, time_slots: [...rest, { date, slot, category_id: r.category_id, direction_id: r.direction_id, project_id: r.project_id, stage_id: r.stage_id, updated_at: r.updated_at }] };
      });
      // Проект, которого нет в списках (удалён мягко), — подтянуть для отчётов.
      const pid = row.project_id as string | null | undefined;
      if (pid && !dataRef.current.projects.some((x) => x.id === pid) && !dataRef.current.timeProjects.some((x) => x.id === pid)) void loadRef.current();
      return;
    }
    if (table === 'repeat_rules') {
      const key = (row.task_id ?? old.task_id) as string | undefined;
      if (!key) return;
      setData((d) => {
        const rest = d.rules.filter((r) => r.task_id !== key);
        return { ...d, rules: type === 'DELETE' ? rest : [...rest, row as unknown as RepeatRule] };
      });
      return;
    }
    const id = (row.id ?? old.id) as string | undefined;
    if (!id || pending.current.has(id)) return;
    setData((d) => {
      const rows = d[table] as { id: string }[];
      const rest = rows.filter((r) => r.id !== id);
      const gone = type === 'DELETE' || row.deleted_at;
      if (table === 'tasks') {
        const ghost = isHabitCopy(row) && !!row.deleted_at;
        const ghosts = d.habitGhosts.filter((x) => x.id !== id);
        d = { ...d, habitGhosts: ghost ? [...ghosts, row as unknown as Task] : ghosts };
      }
      if (gone) return rest.length === rows.length ? d : { ...d, [table]: rest };
      const i = rows.findIndex((r) => r.id === id);
      const fixed = num([row as never], NUMERIC[table as TableName] ?? [])![0] as Record<string, unknown>;
      const next = i < 0 ? [...rows, fixed] : rows.map((r, j) => (j === i ? { ...r, ...fixed } : r));
      return { ...d, [table]: next };
    });
  };

  const setTable = useCallback(<T extends TableName>(table: T, fn: (rows: Tables[T][]) => Tables[T][]) => {
    setData((d) => ({ ...d, [table]: fn(d[table] as Tables[T][]) }));
  }, []);

  /** Новая пружина снимает пометку у другой задачи на этот день (в базе — триггер). Возвращает функцию отката. */
  const displaceSpring = useCallback((id: string, day: string | null | undefined) => {
    const others = springOthers(dataRef.current.tasks, id, day);
    if (!others.length) return () => {};
    const ids = new Set(others.map((t) => t.id));
    for (const t of others) recorder.current?.push({ kind: 'patch', table: 'tasks', id: t.id, prev: { spring_date: day } });
    const mark = (v: string | null) => setTable('tasks', (rows) => rows.map((r) => (ids.has(r.id) ? { ...r, spring_date: v } : r)));
    mark(null);
    return () => mark(day!);
  }, [setTable]);

  /** Создания, которые ещё в пути (id → успех): правка новой строки ждёт, пока строка появится в базе. */
  const inserting = useRef(new Map<string, Promise<boolean>>());

  const insert = useCallback(<T extends TableName>(table: T, row: Partial<Tables[T]>) => {
    let full = defaults(table, row);
    if (table === 'tasks') {
      const t = keepPriority({}, full as Task); // новая: приоритет главнее вечера; пружина — после (39_ТЗ)
      full = keepSpring(t, t) as Tables[T];
    }
    recorder.current?.push({ kind: 'insert', table, id: full.id });
    motionOrigin.markLocal();
    const undisplace = displaceSpring(full.id, table === 'tasks' ? (full as Task).spring_date : null);
    setTable(table, (rows) => [...rows, full]);
    // Сразу видна и следующему действию в том же обработчике (новая задача → setSpring).
    dataRef.current = { ...dataRef.current, [table]: [...dataRef.current[table], full] };
    if (supabase && !offline) {
      const payload = { ...full } as Record<string, unknown>;
      delete payload.created_at;
      const sent = track(full.id, supabase.from(table).insert(payload));
      inserting.current.set(full.id, sent.then(({ error }) => !error, () => false).finally(() => inserting.current.delete(full.id)));
      sent.then(({ error }) => {
        if (error) {
          console.error(error);
          setTable(table, (rows) => rows.filter((r) => r.id !== full.id));
          undisplace();
          toast('Не сохранилось — проверьте связь');
        }
      });
    }
    return full;
  }, [displaceSpring, offline, setTable, toast, track]);

  const patch = useCallback(<T extends TableName>(table: T, id: string, input: Partial<Tables[T]>) => {
    const prev = (dataRef.current[table] as Tables[T][]).find((r) => r.id === id);
    if (!prev) return;
    // Пружина (37_ТЗ, правило 3): перенос, вечер, «Когда-нибудь» снимают пометку — до записи отмены, чтобы ⌘Z вернул и дату, и её.
    // До неё — «либо приоритетная, либо вечерняя» (39_ТЗ, правило 4): так правило работает из всех мест сразу.
    const changes = (table === 'tasks' ? keepSpring(prev as Task, keepPriority(prev as Task, input as Partial<Task>)) : input) as Partial<Tables[T]>;
    // Поменялось время дня — плашка с «Отменить», откуда бы ни пришла правка; у перетаскивания — вместо его сообщения.
    const swap = table === 'tasks' && !undoing.current ? prioritySwap(prev as Task, changes as Partial<Task>) : null;
    if (swap && !recorder.current) {
      withUndoRef.current(SWAP_TOAST[swap], () => patch(table, id, input));
      return;
    }
    if (swap) swapToast.current = SWAP_TOAST[swap];
    // «Когда» из карточки, меню и ⌘S в отмену не пишется; если такой правкой сняли пружину (или приоритет у выполненной) —
    // ⌘Z должен вернуть; без плашки.
    if (table === 'tasks' && changes !== input && !recorder.current && !undoing.current
      && (springDay(prev as Task, todayISO()) || (prev as Task).is_priority)) {
      withUndoRef.current('Дата изменена', () => patch(table, id, input), undefined, true);
      return;
    }
    const spring = table === 'tasks' && 'spring_date' in changes;
    const undisplace = spring ? displaceSpring(id, (changes as Partial<Task>).spring_date) : () => {};
    if (recorder.current) {
      const before: Record<string, unknown> = {};
      for (const k of Object.keys(changes)) before[k] = (prev as Record<string, unknown>)[k];
      recorder.current.push({ kind: 'patch', table, id, prev: before });
    }
    // Сменили дату «Когда» — запоминаем момент (п. 9: поставлена руками сегодня — не «новая»).
    if (table === 'tasks' && 'when_date' in changes && (changes as Partial<Task>).when_date !== (prev as Task).when_date && !('when_set_at' in changes)) {
      (changes as Partial<Task>).when_set_at = (changes as Partial<Task>).when_date ? now() : null;
    }
    motionOrigin.markLocal();
    setTable(table, (rows) => rows.map((r) => (r.id === id ? { ...r, ...changes } : r)));
    // Сразу видна и следующему действию в том же обработчике (текст карточки → пружина, удаление).
    dataRef.current = { ...dataRef.current, [table]: (dataRef.current[table] as Tables[T][]).map((r) => (r.id === id ? { ...r, ...changes } : r)) };
    // Направление перенесли в другую категорию — его слоты тоже (в базе — on update cascade).
    if (table === 'time_directions' && 'category_id' in changes) {
      const cat = (changes as Partial<TimeDirection>).category_id!;
      setData((d) => ({ ...d, time_slots: d.time_slots.map((x) => (x.direction_id === id ? { ...x, category_id: cat } : x)) }));
    }
    // Отметили копию повтора «после выполнения» — в базе следующую дату ставит триггер; без входа — то же здесь.
    const copyDone = table === 'tasks' && (changes as Partial<Task>).status === 'completed' && (prev as Task).repeat_template_id;
    if (copyDone && (!supabase || offline)) setData((d) => afterCompletionLocal(d, prev as Task));
    if (supabase && !offline) {
      const sb = supabase;
      const send = () => sb.from(table).update(changes as Record<string, unknown>).eq('id', id);
      const created = inserting.current.get(id);
      const sent: PromiseLike<{ error: unknown }> = created
        ? created.then(async (ok): Promise<{ error: unknown }> => (ok ? send() : { error: 'строка не создана' })) : send();
      track(id, sent).then(({ error }) => {
        if (!error && copyDone) void loadRef.current();
        if (error) {
          console.error(error);
          // Только поля этой правки: соседняя (текст и пружина уходят двумя) могла записаться.
          const back = Object.fromEntries(Object.keys(changes).map((k) => [k, (prev as Record<string, unknown>)[k]]));
          setTable(table, (rows) => rows.map((r) => (r.id === id ? { ...r, ...back } : r)));
          undisplace();
          toast('Не сохранилось — проверьте связь');
          // Пружина — это две строки сразу: перечитать, чтобы не осталось двух или ни одной.
          if (spring) void loadRef.current();
        }
      });
    }
  }, [displaceSpring, offline, setTable, toast, track]);

  /** Мягкое удаление: строка пропадает из интерфейса, в базе — пометка deleted_at. */
  const remove = useCallback((table: TableName, id: string) => {
    const prev = (dataRef.current[table] as { id: string }[]).find((r) => r.id === id);
    if (!prev) return;
    recorder.current?.push({ kind: 'remove', table, row: prev });
    motionOrigin.markLocal();
    setTable(table, (rows) => rows.filter((r) => r.id !== id));
    if (table === 'tasks' && isHabitCopy(prev as never)) {
      setData((d) => ({ ...d, habitGhosts: [...d.habitGhosts.filter((x) => x.id !== id), { ...(prev as Task), deleted_at: now() }] }));
    }
    if (supabase && !offline) {
      track(id, supabase.from(table).update({ deleted_at: now() }).eq('id', id)).then(({ error }) => {
        if (error) {
          console.error(error);
          setTable(table, (rows) => [...rows, prev as never]);
          toast('Не удалилось — проверьте связь');
        }
      });
    }
  }, [offline, setTable, toast, track]);

  /**
   * Слоты дня: сразу в памяти, в базу — upsert по (owner, date, slot) и delete для очищенных.
   * Ошибка сервера — прежние значения обратно.
   */
  const setSlots = useCallback((date: string, changes: SlotChange[]) => {
    if (!changes.length) return;
    const before = new Map(dataRef.current.time_slots.filter((x) => x.date === date).map((x) => [x.slot, x]));
    const prev: SlotChange[] = changes.map((c) => {
      const b = before.get(c.slot);
      return { slot: c.slot, value: b ? { category_id: b.category_id, direction_id: b.direction_id, project_id: b.project_id, stage_id: b.stage_id } : null };
    });
    recorder.current?.push({ kind: 'slots', date, prev });
    motionOrigin.markLocal();
    const stamp = now();
    const touched = new Set(changes.map((c) => c.slot));
    const apply = (list: SlotChange[], at: string) => setData((d) => ({
      ...d,
      time_slots: [
        ...d.time_slots.filter((x) => !(x.date === date && list.some((c) => c.slot === x.slot))),
        ...list.flatMap((c) => (c.value ? [{ ...c.value, date, slot: c.slot, updated_at: at }] : [])),
      ],
    }));
    apply(changes, stamp);
    if (!supabase || offline) return;
    const sb = supabase;
    const put = changes.filter((c) => c.value).map((c) => ({ date, slot: c.slot, ...c.value! }));
    const del = changes.filter((c) => !c.value).map((c) => c.slot);
    const reqs: PromiseLike<{ error: unknown }>[] = [];
    if (put.length) reqs.push(sb.from('time_slots').upsert(put, { onConflict: 'owner,date,slot' }));
    if (del.length) reqs.push(sb.from('time_slots').delete().eq('date', date).in('slot', del));
    const all = Promise.all(reqs);
    for (const sl of touched) void track(slotKey(date, sl), all).catch(() => {});
    all.then((res) => {
      const error = res.find((r) => r.error)?.error;
      if (!error) return;
      console.error(error);
      setData((d) => ({
        ...d,
        time_slots: [
          ...d.time_slots.filter((x) => !(x.date === date && touched.has(x.slot))),
          ...[...touched].flatMap((sl) => { const b = before.get(sl); return b ? [b] : []; }),
        ],
      }));
      toast('Не сохранилось — проверьте связь');
    }, (e) => { console.error(e); toast('Не сохранилось — проверьте связь'); });
  }, [offline, toast, track]);

  /** Вернуть удалённые строки (deleted_at = null) и прежние значения полей — в обратном порядке. */
  const undo = useCallback(() => {
    const entry = undoStack.current.pop();
    if (!entry) return false;
    undoing.current = true;
    try {
      for (const step of [...entry.steps].reverse()) {
        if (step.kind === 'slots') {
          setSlots(step.date, step.prev);
        } else if (step.kind === 'insert') {
          remove(step.table, step.id);
        } else if (step.kind === 'remove') {
          const row = { ...step.row, deleted_at: null };
          // Удалённая пружина возвращается с пометкой, если на её день не назначили другую (правило 11).
          const back: Partial<Task> = {};
          if (step.table === 'tasks' && (step.row as Task).spring_date) {
            back.spring_date = springOnRestore(dataRef.current.tasks, step.row as Task);
            Object.assign(row, back);
            displaceSpring(row.id, back.spring_date);
          }
          motionOrigin.markLocal();
          setTable(step.table, (rows) => (rows.some((r) => r.id === row.id) ? rows : [...rows, row as never]));
          if (step.table === 'tasks') setData((d) => ({ ...d, habitGhosts: d.habitGhosts.filter((x) => x.id !== row.id) }));
          if (supabase && !offline) {
            track(row.id, supabase.from(step.table).update({ deleted_at: null, ...back }).eq('id', row.id)).then(({ error }) => {
              if (error) { console.error(error); toast('Не удалось вернуть — проверьте связь'); if ('spring_date' in back) void loadRef.current(); }
            });
          }
        } else {
          patch(step.table, step.id, step.prev as never);
        }
      }
    } finally { undoing.current = false; }
    setToastMsg(null);
    // Например, вернуть на страницу восстановленного проекта — чтобы было видно, что отмена сработала.
    entry.onUndo?.();
    return true;
  }, [displaceSpring, offline, patch, remove, setSlots, setTable, toast, track]);

  // quiet — без плашки «Отменить» (перестановка перетаскиванием): ⌘Z всё равно отменяет.
  const withUndo = useCallback((message: string, fn: () => void, onUndo?: () => void, quiet?: boolean) => {
    recorder.current = [];
    swapToast.current = null;
    try { fn(); } finally {
      const steps = recorder.current;
      recorder.current = null;
      if (steps.length) {
        const swapped = swapToast.current;
        undoStack.current.push({ message: swapped ?? message, steps, onUndo });
        if (undoStack.current.length > 20) undoStack.current.shift();
        if (swapped || !quiet) toast(swapped ?? message, { label: 'Отменить', run: () => { undo(); } });
        // «Отменить» отменяет последнее действие: висящая плашка прошлого действия отменила бы уже это.
        else setToastMsg((m) => (m?.action ? null : m));
      }
    }
  }, [toast, undo]);

  withUndoRef.current = withUndo;

  const setSpring = useCallback((id: string, day: string | null) => {
    const t = dataRef.current.tasks.find((x) => x.id === id);
    if (!t) return;
    const today = todayISO();
    if (day === null) {
      if (t.spring_date) withUndo('Пружина снята', () => patch('tasks', id, { spring_date: null }), undefined, true);
      return;
    }
    if ((day !== today && day !== addDays(today, 1)) || !canBeSpring(t) || isSpring(t, day)) return;
    const replaced = springOthers(dataRef.current.tasks, id, day).some((x) => isSpring(x, day) && isListed(x));
    withUndo(replaced ? 'Пружина заменена' : 'Пружина назначена', () => patch('tasks', id, springChanges(t, day)), undefined, !replaced);
  }, [patch, withUndo]);

  const setPriority = useCallback((id: string, on: boolean) => {
    const t = dataRef.current.tasks.find((x) => x.id === id);
    if (!t || !canBePriority(t) || !!t.is_priority === on) return;
    // Без плашки; вечерняя становится дневной — плашку поставит patch.
    withUndo(on ? 'Задача приоритетная' : 'Приоритет снят', () => patch('tasks', id, { is_priority: on }), undefined, true);
  }, [patch, withUndo]);

  const patchSettings = useCallback((changes: Partial<Settings>) => {
    const prev = dataRef.current.settings;
    motionOrigin.markLocal();
    setData((d) => ({ ...d, settings: { ...d.settings, ...changes } }));
    if (supabase && !offline) {
      track('settings', supabase.from('settings').update(changes).not('owner', 'is', null)).then(({ error }) => {
        if (error) {
          console.error(error);
          setData((d) => ({ ...d, settings: prev }));
          toast('Не сохранилось — проверьте связь');
        }
      });
    }
  }, [offline, toast, track]);

  const setRepeat = useCallback(async (taskId: string, r: RepeatInput) => {
    // Копия, которую приложение создаёт сразу при включении повтора, — ручное действие, не «новая» (п. 9):
    // ставим ей new_seen_at. Запас 30 с — на разницу часов устройства и базы.
    const since = Date.now() - 30_000;
    const seenAt = new Date().toISOString();
    if (!supabase || offline) {
      setData((d) => {
        const next = generateLocal(setRuleLocal(d, taskId, r), todayISO());
        const mark = new Set(copiesCreatedSince(next.tasks, taskId, since).map((t) => t.id));
        return { ...next, tasks: next.tasks.map((t) => (mark.has(t.id) ? { ...t, new_seen_at: seenAt } : t)) };
      });
      return;
    }
    const { error } = await supabase.rpc('set_repeat', {
      p_task: taskId, p_kind: r.kind, p_every: r.every, p_unit: r.unit, p_weekdays: r.weekdays,
      p_month_day: r.month_day, p_start: r.start, p_end: r.end_date, p_today: todayISO(), p_habit: r.is_habit,
    });
    if (error) { console.error(error); toast('Повтор не сохранился — проверьте связь'); }
    else {
      const seen = await supabase.from('tasks').update({ new_seen_at: seenAt })
        .eq('repeat_template_id', taskId).is('new_seen_at', null).gte('created_at', new Date(since).toISOString());
      if (seen.error) console.warn('new_seen_at', seen.error.message);
    }
    await load();
  }, [offline, load, toast]);

  const stopRepeat = useCallback(async (taskId: string) => {
    if (!supabase || offline) {
      setData((d) => ({ ...d, rules: d.rules.filter((r) => r.task_id !== taskId),
        tasks: d.tasks.map((t) => (t.id === taskId ? { ...t, is_template: false, is_habit: false } : t)) }));
      return;
    }
    const { error } = await supabase.rpc('stop_repeat', { p_task: taskId });
    if (error) { console.error(error); toast('Не получилось — проверьте связь'); }
    await load();
  }, [offline, load, toast]);

  const reload = useCallback(async () => {
    if (offline) { motionOrigin.markRemote(); setData((d) => generateLocal(d, todayISO())); return; }
    await load();
  }, [offline, load]);

  const value = useMemo(() => ({ ...data, insert, patch, remove, withUndo, undo, toast, patchSettings, setRepeat, stopRepeat, reload, setSlots, setSpring, setPriority }),
    [data, insert, patch, remove, withUndo, undo, toast, patchSettings, setRepeat, stopRepeat, reload, setSlots, setSpring, setPriority]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {toastMsg && (
        <div key={toastMsg.id} className="toast" role="status">
          <span>{toastMsg.msg}</span>
          {toastMsg.action && (
            <button type="button" className="toast-action" onClick={toastMsg.action.run}>{toastMsg.action.label}</button>
          )}
        </div>
      )}
    </Ctx.Provider>
  );
}

/**
 * Учёт времени: справочники (без удалённых), рабочие дни, все слоты (по 1000 за запрос — у Data API предел строк)
 * и удалённые проекты, на которые отмечено время.
 */
async function loadTime(sb: NonNullable<typeof supabase>): Promise<{ error: unknown; data: Pick<Data, 'time_categories' | 'time_directions' | 'time_stages' | 'time_week_schedules' | 'time_slots' | 'timeProjects'> }> {
  const [c, d, st, w] = await Promise.all([
    sb.from('time_categories').select('*').is('deleted_at', null).order('sort_order'),
    sb.from('time_directions').select('*').is('deleted_at', null).order('sort_order'),
    sb.from('time_stages').select('*').is('deleted_at', null).order('sort_order'),
    sb.from('time_week_schedules').select('id,direction_id,week_start,days'),
  ]);
  const slots: TimeSlot[] = [];
  let slotErr: unknown = null;
  for (let from = 0; ; from += 1000) {
    const r = await sb.from('time_slots').select(SLOT_COLS).order('date').order('slot').range(from, from + 999);
    if (r.error) { slotErr = r.error; break; }
    slots.push(...(r.data as unknown as TimeSlot[]));
    if (r.data.length < 1000) break;
  }
  const pids = [...new Set(slots.map((x) => x.project_id).filter((x): x is string => !!x))];
  let timeProjects: Project[] = [];
  if (pids.length) {
    const r = await sb.from('projects').select('*').not('deleted_at', 'is', null).in('id', pids);
    if (!r.error) timeProjects = r.data as Project[];
  }
  return {
    error: c.error || d.error || st.error || w.error || slotErr,
    data: {
      time_categories: (c.data ?? []) as TimeCategory[], time_directions: (d.data ?? []) as TimeDirection[],
      time_stages: (st.data ?? []) as TimeStage[], time_week_schedules: (w.data ?? []) as TimeWeekSchedule[],
      time_slots: slots, timeProjects,
    },
  };
}

const pickTime = (d: Data) => ({
  time_categories: d.time_categories, time_directions: d.time_directions, time_stages: d.time_stages,
  time_week_schedules: d.time_week_schedules, time_slots: d.time_slots, timeProjects: d.timeProjects,
});

const isHabitCopy = (r: Record<string, unknown>) => !!r.is_habit && !!r.repeat_template_id && !r.is_template;

/** Данные для расчётов роста: задачи вместе с удалёнными копиями привычек. */
export function useGrowthData() {
  const { tasks, projects, skills, habitGhosts } = useStore();
  return useMemo(() => ({ tasks: habitGhosts.length ? [...tasks, ...habitGhosts] : tasks, projects, skills }), [tasks, projects, skills, habitGhosts]);
}

/** Postgres numeric приходит строкой — приводим к числу. */
const NUMERIC: Partial<Record<TableName, string[]>> = {
  goals: ['start_value', 'target_value'], goal_steps: ['threshold'], goal_measurements: ['value'],
};
function num<T>(rows: T[] | null, keys: string[]): T[] | null {
  if (!rows || !keys.length) return rows;
  return rows.map((r) => {
    const o = { ...r } as Record<string, unknown>;
    for (const k of keys) if (o[k] !== null && o[k] !== undefined) o[k] = Number(o[k]);
    return o as T;
  });
}

/** Хук «сегодня», который обновляется после полуночи. */
export function useToday() {
  const [t, setT] = useState(todayISO);
  useEffect(() => {
    const id = window.setInterval(() => setT(todayISO()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return t;
}

/* ───────── Повторы без входа (только ?preview): тот же алгоритм, что в базе ───────── */

function setRuleLocal(d: Data, taskId: string, r: RepeatInput): Data {
  const rule: RepeatRule = {
    task_id: taskId, kind: r.kind, every: Math.max(r.every, 1), unit: r.unit, weekdays: r.weekdays, month_day: r.month_day,
    anchor_date: r.start, next_date: repeatFirst(r.kind, r.every, r.weekdays, r.month_day, r.start), end_date: r.end_date,
    is_habit: r.is_habit,
  };
  return {
    ...d,
    rules: [...d.rules.filter((x) => x.task_id !== taskId), rule],
    // Флажок привычки — у шаблона и у ещё не выполненных копий; выполненные не трогаем.
    tasks: d.tasks.map((t) => (t.id === taskId
      ? { ...t, is_template: true, is_habit: r.is_habit, when_date: null, spring_date: null, someday: false, status: 'open', completed_at: null, logged_at: null }
      : t.repeat_template_id === taskId && t.status === 'open' ? { ...t, is_habit: r.is_habit } : t)),
  };
}

function generateLocal(d: Data, today: string): Data {
  let tasks = d.tasks;
  const rules = d.rules.map((r) => {
    if (!r.next_date || r.next_date > today) return r;
    const t = tasks.find((x) => x.id === r.task_id && x.is_template && !x.deleted_at);
    if (!t) return r;
    let nd = r.next_date;
    if (r.end_date && nd > r.end_date) return { ...r, next_date: null };
    if (r.kind !== 'after_completion') {
      for (;;) {
        const nx = repeatNext(r.kind, r.every, r.weekdays, r.month_day, r.anchor_date, nd);
        if (!nx || nx > today || (r.end_date && nx > r.end_date)) break;
        nd = nx;
      }
    }
    if (!tasks.some((x) => x.repeat_template_id === t.id && x.repeat_date === nd)) {
      tasks = [...tasks, { ...t, id: crypto.randomUUID(), is_template: false, when_date: nd, someday: false,
        status: 'open', completed_at: null, logged_at: null, deadline: null, today_order: Date.now() / 1000,
        repeat_template_id: t.id, repeat_date: nd, is_habit: r.is_habit, created_at: new Date().toISOString(),
        // no_skill и is_priority — от шаблона (через ...t); дата копии поставлена сейчас, «видел» — нет (как в базе).
        when_set_at: new Date().toISOString(), new_seen_at: null }];
    }
    let next: string | null = r.kind === 'after_completion' ? null : repeatNext(r.kind, r.every, r.weekdays, r.month_day, r.anchor_date, nd);
    if (next && r.end_date && next > r.end_date) next = null;
    return { ...r, next_date: next };
  });
  return { ...d, rules, tasks };
}

/** «После выполнения» без входа: то, что в базе делает триггер. */
export function afterCompletionLocal(d: Data, copy: Task): Data {
  const r = d.rules.find((x) => x.task_id === copy.repeat_template_id);
  if (!r || r.kind !== 'after_completion') return d;
  const done = iso(new Date());
  const e = r.every;
  const nd = r.unit === 'week' ? addDays(done, 7 * e)
    : r.unit === 'month' ? (() => { const x = new Date(); x.setMonth(x.getMonth() + e); return iso(x); })()
    : addDays(done, e);
  return { ...d, rules: d.rules.map((x) => (x === r ? { ...x, next_date: r.end_date && nd > r.end_date ? null : nd } : x)) };
}
