// melvl_apply без сети (30_ТЗ, 2.3; 35_ТЗ — заметки, update_repeat, завершение проекта): проверка пакета, разрешение ref, записи для каждой операции,
// предпросмотр строками и предупреждения. На вход — снимок данных, на выход — список вставок, изменений и RPC.
// Запись в базу здесь не делается: при dry_run сервер возвращает только preview / warnings.
import type { Area, Project, RepeatKind, RepeatRule, RepeatUnit, Snapshot, Task } from './types.ts';
import { addDays, dayLabel, doneDayMoscow, fmtMin, shortDate, todayMoscow, weekdayDate } from './dates.ts';
import { LONG_TASK_MIN, REPEAT_EVERY_MAX } from './constants.ts';
import { completeFields, logNowTargets } from './logbook.ts';
import { areaTasksOf, isOver, projectLimit, projectTasksOf } from './limits.ts';
import { daySum, orderAfter } from './views.ts';
import { describe, periodStart, repeatFirst, repeatNext, resumeDate } from './repeat.ts';
import { applyNotesEdit, NOTE_FIELDS, NOTES_CHANGED, notesPreview, notesVersion, parseNotesEdit, type NotesEdit } from './notes.ts';
import { canBePriority, keepPriority } from './priority.ts';
import { canBeSpring, isSpring, keepSpring, springDay, springFields, springOthers, springTarget } from './spring.ts';
import { sortedAs, sortedBy, type SortBy } from './order.ts';
import {
  byProjects, changedGroups, moveIn, screenGroups, SORT_VIEWS, sortAll, sortGroups, undoOrders, type ListOf, type OrderFields, type SortGroup, type SortView,
} from './sorting.ts';
import {
  parseDate, parseDefaultSkill, parseEstimate, parseLimit, parseNotes, parseQuestEstimate, parseSkill, parseTitle, parseWhen,
  type Parsed,
} from './parse.ts';

// ───────────── Типы ─────────────

export type Operation = { op: string } & Record<string, unknown>;
export type TableName = 'tasks' | 'projects' | 'areas';
/** Что можно менять: у repeat_rules ключ — task_id, а не id. */
export type UpdateTable = TableName | 'repeat_rules';

/**
 * Заметка в записи посчитана от текста base. Перед записью текст перечитывается; если он уже другой:
 * reapply — применить правку к свежему тексту, fail — остановиться (замена целиком),
 * skip — не трогать заметку (открытая копия повтора: её только что поправили руками).
 */
export type NotesGuard = { base: string; on_change: 'reapply'; edit: NotesEdit } | { base: string; on_change: 'fail' | 'skip' };

export type SetRepeatArgs = {
  p_task: string; p_kind: RepeatKind; p_every: number; p_unit: RepeatUnit | null; p_weekdays: number[] | null;
  p_month_day: number | null; p_start: string; p_end: string | null; p_today: string; p_habit: boolean;
};

/** Одна запись в базу. op — номер операции (с 1). */
export type Write =
  | { op: number; kind: 'insert'; table: TableName; row: Record<string, unknown> }
  | { op: number; kind: 'update'; table: UpdateTable; id: string; changes: Record<string, unknown>; notes?: NotesGuard }
  /** set_repeat: после RPC копиям, созданным этим вызовом, ставится new_seen_at — как в приложении (не «новые»). */
  | { op: number; kind: 'rpc'; fn: 'set_repeat'; args: SetRepeatArgs; mark_seen: true }
  | { op: number; kind: 'rpc'; fn: 'stop_repeat'; args: { p_task: string } };

export type PlanError = { op: number; message: string };

export type Plan =
  | { ok: true; preview: string[]; warnings: string[]; writes: Write[]; refs: Record<string, string>;
    /** Как вернуть порядок до sort_tasks (40_ТЗ, 3.5): готовые операции; op — номер сортировки, которую отменяет. */
    undo: { op: number; operation: Operation }[] }
  | { ok: false; errors: PlanError[] };

export type PlanContext = { now: Date; newId?: () => string };

// ───────────── Справочник операций и их полей ─────────────

const TASK_FIELDS = ['title', 'notes', 'when', 'estimate', 'skill', 'project', 'area', 'inbox', 'priority'];
const PROJECT_FIELDS = ['name', 'area', 'notes', 'default_skill', 'is_quest', 'quest_estimate', 'daily_limit'];
const RULE_FIELDS = ['kind', 'every', 'unit', 'weekdays', 'month_day', 'start', 'end', 'habit'];
const FIELDS: Record<string, string[]> = {
  create_task: [...TASK_FIELDS, 'ref'],
  update_task: ['task', ...TASK_FIELDS, ...NOTE_FIELDS],
  complete_task: ['task'],
  cancel_task: ['task'],
  reopen_task: ['task'],
  delete_task: ['task'],
  move_to_logbook: [],
  make_project: ['task', ...PROJECT_FIELDS, 'ref'],
  create_project: [...PROJECT_FIELDS, 'ref'],
  update_project: ['project', ...PROJECT_FIELDS, ...NOTE_FIELDS],
  complete_project: ['project', 'open_tasks'],
  reopen_project: ['project'],
  create_area: ['name', 'daily_limit', 'ref'],
  update_area: ['area', 'name', 'daily_limit'],
  set_repeat: ['task', ...RULE_FIELDS],
  update_repeat: ['task', 'title', 'estimate', 'skill', 'project', 'area', 'inbox', 'evening', 'priority', ...NOTE_FIELDS, ...RULE_FIELDS, 'open_copy'],
  stop_repeat: ['task'],
  set_spring: ['task', 'day'],
  clear_spring: ['task'],
  sort_tasks: ['view', 'project', 'date', 'by', 'order', 'desc'],
  move_task: ['task', 'view', 'project', 'to', 'before', 'after'],
};
export const OPERATIONS = Object.keys(FIELDS);

type RefKind = 'task' | 'project' | 'area';
const REF_KIND: Record<string, RefKind> = { create_task: 'task', make_project: 'project', create_project: 'project', create_area: 'area' };
const KIND_WORD: Record<RefKind, string> = { task: 'задачу', project: 'проект', area: 'область' };

// ───────────── Подписи ─────────────

const q = (s: string) => `„${s}“`;
const plural = (n: number, one: string, few: string, many: string) => {
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
};

function whenText(t: Pick<Task, 'when_date' | 'when_evening' | 'someday'>, today: string) {
  if (t.someday) return 'когда-нибудь';
  if (!t.when_date) return 'без срока';
  if (t.when_date === today && t.when_evening) return 'сегодня вечером';
  return dayLabel(t.when_date, today);
}

/** Поля содержимого, которые правка повтора переносит в открытую копию (35_ТЗ, 3.3): группа меняется целиком. */
const COPY_GROUPS: { fields: (keyof Task)[]; name: string; except: string; own: string }[] = [
  { fields: ['title'], name: 'название', except: 'названия', own: 'своё' },
  { fields: ['notes'], name: 'заметка', except: 'заметки', own: 'своя' },
  { fields: ['estimate_min'], name: 'оценка', except: 'оценки', own: 'своя' },
  { fields: ['skill_id', 'no_skill'], name: 'навык', except: 'навыка', own: 'свой' },
  { fields: ['project_id', 'area_id'], name: 'место', except: 'места', own: 'своё' },
  { fields: ['when_evening'], name: '«Вечером»', except: '«Вечером»', own: 'своё' },
  { fields: ['is_priority'], name: 'приоритет', except: 'приоритета', own: 'свой' },
];
/** В копии руками поставили другое из пары «приоритет — вечер»: её выбор главнее правки шаблона (39_ТЗ, правило 4). */
const OWN_EVENING = { name: '', except: 'приоритета', own: 'вечер' };
const OWN_PRIORITY = { name: '', except: '«Вечером»', own: 'приоритет' };

/** Копия, которую создаст RPC в этом же пакете: настоящего id у неё ещё нет, менять её по id нельзя. */
const SIM_COPY = 'copy:';
const isSimulated = (t: Task) => t.id.startsWith(SIM_COPY);
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

// ───────────── Планировщик ─────────────

type State = Snapshot;
type RefEntry = { kind: RefKind; op: number; id: string | null };

/**
 * Проверить пакет и построить записи. Любая ошибка — ok: false и все ошибки с номерами операций; записей нет.
 * Операции применяются к копии снимка по порядку: следующие видят результат предыдущих (ref, порядок «в конец», удалённое).
 */
export function planBatch(snap: Snapshot, input: unknown, ctx: PlanContext): Plan {
  const now = ctx.now.toISOString();
  const today = todayMoscow(ctx.now);
  const newId = ctx.newId ?? (() => crypto.randomUUID());
  const errors: PlanError[] = [];

  if (!Array.isArray(input) || input.length === 0) {
    return { ok: false, errors: [{ op: 0, message: 'operations: нужен непустой список операций' }] };
  }

  const st: State = {
    tasks: snap.tasks.map((t) => ({ ...t })), projects: snap.projects.map((p) => ({ ...p })),
    areas: snap.areas.map((a) => ({ ...a })), skills: snap.skills, rules: snap.rules.map((r) => ({ ...r })), log_mode: snap.log_mode,
    today_view: snap.today_view, priority_place: snap.priority_place, spring_place: snap.spring_place,
  };
  const before = { tasks: snap.tasks, projects: snap.projects, areas: snap.areas };

  // Объявленные ref — заранее, чтобы отличать «до объявления» от «неизвестной ссылки».
  const declared = new Map<string, { kind: RefKind; op: number }>();
  for (let i = 0; i < input.length; i++) {
    const o = input[i] as Record<string, unknown> | null;
    if (!o || typeof o !== 'object' || !('ref' in o)) continue;
    const kind = REF_KIND[String(o.op)];
    const ref = o.ref;
    if (!kind) continue; // ошибка «нет поля ref» — при разборе операции
    if (typeof ref !== 'string' || !ref.trim()) { errors.push({ op: i + 1, message: 'ref: нужна непустая строка, например "p1"' }); continue; }
    const prev = declared.get(ref);
    if (prev) { errors.push({ op: i + 1, message: `ref «${ref}» уже объявлен в операции №${prev.op}` }); continue; }
    declared.set(ref, { kind, op: i + 1 });
  }
  const refs = new Map<string, RefEntry>();

  const writes: Write[] = [];
  const preview: string[] = [];
  const warnings: string[] = [];
  const undo: { op: number; list: ListOf; order: string[] }[] = [];
  /** Задачи, у которых в пакете задана оценка, — для предупреждения «длиннее 0:30». */
  const estimated = new Set<string>();
  /** Даты, которые трогает пакет, — для предупреждений о лимите. */
  const touchedDays = new Set<string>([today, addDays(today, 1)]);

  for (let i = 0; i < input.length; i++) {
    const n = i + 1;
    const opErrors: string[] = [];
    const err = (m: string) => { opErrors.push(m); };
    const raw = input[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { errors.push({ op: n, message: 'операция должна быть объектом с полем op' }); continue; }
    const o = raw as Record<string, unknown>;
    const name = typeof o.op === 'string' ? o.op : '';
    const allowed = FIELDS[name];
    if (!allowed) { errors.push({ op: n, message: `неизвестная операция ${JSON.stringify(o.op)}. Можно: ${OPERATIONS.join(', ')}` }); continue; }
    for (const k of Object.keys(o)) {
      if (k !== 'op' && !allowed.includes(k)) err(k === 'ref' ? `у операции ${name} не бывает ref`
        : k === 'when' && name === 'update_repeat' ? 'у шаблона повтора нет when: следующую дату меняет start («Следующий раз»)' : `неизвестное поле «${k}»`);
    }
    const has = (k: string) => k in o && o[k] !== undefined;
    const take = <T,>(p: Parsed<T>): T | undefined => { if (p.ok) return p.value; err(p.error); return undefined; };

    // ── Разрешение id / ref ──
    const lookup = <K extends RefKind>(v: unknown, kind: K, field: string): (K extends 'task' ? Task : K extends 'project' ? Project : Area) | undefined => {
      type R = K extends 'task' ? Task : K extends 'project' ? Project : Area;
      if (typeof v !== 'string' || !v) { err(`${field}: нужен id или ref`); return undefined; }
      const list = (kind === 'task' ? st.tasks : kind === 'project' ? st.projects : st.areas) as (Task | Project | Area)[];
      let id = v;
      const d = declared.get(v);
      if (d) {
        if (d.op >= n) { err(`${field}: ref «${v}» используется до объявления (объявлен в операции №${d.op})`); return undefined; }
        const e = refs.get(v);
        if (!e || e.id === null) { err(`${field}: ref «${v}» ведёт на операцию №${d.op} с ошибкой`); return undefined; }
        if (e.kind !== kind) { err(`${field}: ref «${v}» — это ${KIND_WORD[e.kind]}, а нужен${kind === 'area' ? 'а' : ''} ${KIND_WORD[kind]}`); return undefined; }
        id = e.id;
      }
      const row = list.find((x) => x.id === id);
      const what = kind === 'task' ? 'Задача' : kind === 'project' ? 'Проект' : 'Область';
      if (!row) { err(`${field}: ${what.toLowerCase()} не найден${kind === 'project' ? '' : 'а'}: ${v}`); return undefined; }
      if (row.deleted_at) {
        const title = 'title' in row ? row.title : row.name;
        err(`${field}: ${what.toLowerCase()} ${q(title)} удален${kind === 'project' ? '' : 'а'}`);
        return undefined;
      }
      return row as R;
    };

    const projectName = (id: string | null) => (id ? st.projects.find((p) => p.id === id)?.name ?? '?' : '');
    const areaName = (id: string | null) => (id ? st.areas.find((a) => a.id === id)?.name ?? '?' : '');
    const skillName = (id: string | null) => (id ? st.skills.find((s) => s.id === id)?.name ?? '?' : '');

    /** Место задачи: project · area · inbox: true. Как «Переместить» в приложении: у задачи проекта area_id пустой. */
    const parsePlace = (): { project_id: string | null; area_id: string | null } | undefined => {
      const p = has('project'), a = has('area'), inbox = has('inbox');
      if (!p && !a && !inbox) return undefined;
      if (p && a) { err('нельзя одновременно project и area'); return undefined; }
      if (inbox && o.inbox !== true) { err('inbox: только true'); return undefined; }
      if (inbox && (p || a)) { err('inbox: true нельзя вместе с project или area'); return undefined; }
      if (inbox) return { project_id: null, area_id: null };
      if (p) {
        const pr = lookup(o.project, 'project', 'project');
        if (!pr) return undefined;
        if (pr.status !== 'open' || pr.logged_at) { err(`проект ${q(pr.name)} завершён — задачи в него не добавляются`); return undefined; }
        return { project_id: pr.id, area_id: null };
      }
      const ar = lookup(o.area, 'area', 'area');
      return ar ? { project_id: null, area_id: ar.id } : undefined;
    };

    const placeText = (pl: { project_id: string | null; area_id: string | null }) =>
      pl.project_id ? q(projectName(pl.project_id)) : pl.area_id ? `область ${q(areaName(pl.area_id))}` : 'Входящие';

    const skillText = (f: { skill_id: string | null; no_skill: boolean }, projectId: string | null) => {
      if (f.no_skill) return 'без навыка';
      if (f.skill_id) return `навык: ${skillName(f.skill_id)}`;
      const p = projectId ? st.projects.find((x) => x.id === projectId) : undefined;
      return p?.default_skill_id ? `навык: из проекта (${skillName(p.default_skill_id)})` : 'навык: из проекта (у проекта нет)';
    };

    /** Правка заметки существующей строки (35_ТЗ, 2.2): новый текст, строки предпросмотра и сверка при записи. */
    const notesChange = (table: 'tasks' | 'projects', row: Task | Project) => {
      const e = take(parseNotesEdit(o));
      if (!e) return undefined;
      if (e.mode === 'full') {
        // Версия — от заметки из снимка, а не от результата прошлых операций. Строка создана в этом же пакете — сверять не с чем.
        const read = (snap[table] as (Task | Project)[]).find((x) => x.id === row.id);
        if (read && o.notes_version === undefined && read.notes) {
          err('notes заменяет заметку целиком, а старая не пустая: нужен notes_version из последнего чтения (или notes_append / notes_prepend / notes_replace)');
          return undefined;
        }
        if (read && o.notes_version !== undefined && o.notes_version !== notesVersion(read.notes)) { err(NOTES_CHANGED); return undefined; }
      }
      const text = take(applyNotesEdit(row.notes, e));
      if (text === undefined) return undefined;
      const guard: NotesGuard = e.mode === 'full' ? { base: row.notes, on_change: 'fail' } : { base: row.notes, on_change: 'reapply', edit: e };
      return { text, parts: notesPreview(row.notes, text, e), guard };
    };

    /** Общие поля задачи (create_task / update_task / update_repeat). Заметка существующей задачи — через notesChange. */
    const taskFields = (existing = false) => {
      const f: Partial<Task> = {};
      if (has('title')) { const v = take(parseTitle(o.title, 'title')); if (v !== undefined) f.title = v; }
      if (has('notes') && !existing) { const v = take(parseNotes(o.notes)); if (v !== undefined) f.notes = v; }
      if ('when' in o) { const v = take(parseWhen(o.when, today)); if (v) Object.assign(f, v); }
      if ('estimate' in o) { const v = take(parseEstimate(o.estimate)); if (v !== undefined) f.estimate_min = v; }
      if (has('skill')) { const v = take(parseSkill(o.skill, st.skills)); if (v) Object.assign(f, v); }
      const pl = parsePlace();
      if (pl) Object.assign(f, pl);
      if (has('priority')) { if (typeof o.priority === 'boolean') f.is_priority = o.priority; else err('priority: true или false'); }
      return f;
    };

    /** priority: true и вечер в одной операции — противоречие: что из двух нужно, решает пользователь (39_ТЗ, раздел 5). */
    const checkPriority = (f: Partial<Task>) => {
      if (f.is_priority && f.when_evening) err('задача либо приоритетная, либо вечерняя: уберите priority: true или вечер');
    };

    /** Поля проекта (create_project / update_project / make_project). */
    const projectFields = (cur: Project | null) => {
      const f: Partial<Project> = {};
      if (has('name')) { const v = take(parseTitle(o.name, 'name')); if (v !== undefined) f.name = v; }
      if (has('notes') && !cur) { const v = take(parseNotes(o.notes)); if (v !== undefined) f.notes = v; }
      if ('area' in o) {
        if (o.area === null) f.area_id = null;
        else { const a = lookup(o.area, 'area', 'area'); if (a) f.area_id = a.id; }
      }
      if ('default_skill' in o) { const v = take(parseDefaultSkill(o.default_skill, st.skills)); if (v !== undefined) f.default_skill_id = v; }
      if (has('is_quest')) { if (typeof o.is_quest === 'boolean') f.is_quest = o.is_quest; else err('is_quest: true или false'); }
      if ('quest_estimate' in o) { const v = take(parseQuestEstimate(o.quest_estimate)); if (v !== undefined) f.quest_estimate_min = v; }
      if ('daily_limit' in o) { const v = take(parseLimit(o.daily_limit)); if (v !== undefined) f.daily_limit_min = v; }
      const quest = f.is_quest ?? cur?.is_quest ?? false;
      if (f.quest_estimate_min != null && !quest) err('quest_estimate — только у квеста: добавьте is_quest: true');
      return f;
    };

    const projectProps = (p: Pick<Project, 'default_skill_id' | 'is_quest' | 'quest_estimate_min' | 'daily_limit_min'>, only?: Partial<Project>) => {
      const parts: string[] = [];
      const show = (k: keyof Project) => !only || k in only;
      if (show('default_skill_id')) parts.push(`навык по умолчанию: ${p.default_skill_id ? skillName(p.default_skill_id) : 'без навыка'}`);
      if (show('is_quest') || show('quest_estimate_min')) {
        if (p.is_quest) parts.push(p.quest_estimate_min != null ? `квест, оценка ${fmtMin(p.quest_estimate_min)}` : 'квест без оценки');
        else if (only) parts.push('не квест');
      }
      if (show('daily_limit_min')) {
        if (p.daily_limit_min != null) parts.push(`лимит в день ${fmtMin(p.daily_limit_min)}`);
        else if (only) parts.push('без дневного лимита');
      }
      return parts;
    };

    const endOfProjects = (areaId: string | null) =>
      Math.max(0, ...st.projects.filter((p) => p.area_id === areaId && !p.deleted_at).map((p) => p.sort_order)) + 1;

    // Накопленные эффекты операции применяются, только если в ней нет ошибок.
    const effects: (() => void)[] = [];
    const lines: string[] = [];
    let refId: string | null = null;

    const insert = (table: TableName, row: Task | Project | Area) => {
      effects.push(() => {
        (st[table] as (Task | Project | Area)[]).push(row);
        const payload = { ...row } as Record<string, unknown>;
        delete payload.created_at; // как у приложения: created_at ставит база
        writes.push({ op: n, kind: 'insert', table, row: payload });
      });
    };
    const update = (table: TableName, id: string, changes: Record<string, unknown>, notes?: NotesGuard) => {
      effects.push(() => {
        const row = (st[table] as (Task | Project | Area)[]).find((x) => x.id === id);
        // То же делают триггеры базы (0010, потом 0009): следующие операции пакета должны это видеть.
        if (row) Object.assign(row, table === 'tasks' ? keepSpring(row as Task, keepPriority(row as Task, changes as Partial<Task>)) : changes);
        writes.push({ op: n, kind: 'update', table, id, changes, ...(notes ? { notes } : {}) });
      });
    };

    const stopRepeat = (t: Task) => {
      effects.push(() => {
        writes.push({ op: n, kind: 'rpc', fn: 'stop_repeat', args: { p_task: t.id } });
        st.rules = st.rules.filter((r) => r.task_id !== t.id);
        Object.assign(t, { is_template: false, is_habit: false });
      });
    };

    /** Правило повтора из полей операции. cur — текущее: чего нет в операции, берётся из него (update_repeat). */
    const ruleFields = (cur: RepeatRule | null) => {
      const kinds: RepeatKind[] = ['after_completion', 'daily', 'weekly', 'monthly'];
      const kind = (cur && !has('kind') ? cur.kind : o.kind) as RepeatKind;
      if (!kinds.includes(kind)) err(`kind: одно из ${kinds.join(', ')}`);
      const same = cur?.kind === kind ? cur : null;
      let every = cur?.every ?? 1;
      if (has('every')) {
        if (typeof o.every === 'number' && Number.isInteger(o.every) && o.every >= 1 && o.every <= REPEAT_EVERY_MAX) every = o.every;
        else err(`every: целое от 1 до ${REPEAT_EVERY_MAX}`);
      }
      let unit: RepeatUnit | null = null;
      if (kind === 'after_completion') {
        unit = (has('unit') ? o.unit : same?.unit ?? 'day') as RepeatUnit;
        if (!['day', 'week', 'month'].includes(unit)) err('unit: day, week или month');
      } else if (has('unit')) err('unit — только для after_completion');
      let weekdays: number[] | null = null;
      if (kind === 'weekly') {
        const w = has('weekdays') ? o.weekdays : same?.weekdays;
        if (!Array.isArray(w) || !w.length || w.some((x) => !Number.isInteger(x) || x < 1 || x > 7)) err('weekdays: непустой список чисел 1–7 (1 = пн … 7 = вс)');
        else weekdays = [...new Set(w as number[])].sort();
      } else if (has('weekdays')) err('weekdays — только для weekly');
      let month_day: number | null = null;
      if (kind === 'monthly') {
        const d = has('month_day') ? o.month_day : same?.month_day;
        if (typeof d === 'number' && Number.isInteger(d) && d >= 1 && d <= 31) month_day = d;
        else err('month_day: число месяца 1–31');
      } else if (has('month_day')) err('month_day — только для monthly');
      return { kind, every, unit, weekdays, month_day };
    };

    /** Правка снимет пометку с сегодняшней или завтрашней пружины (в базе — триггер). */
    const losesSpring = (t: Task, changes: Partial<Task>) => !!springDay(t, today) && !springDay({ ...t, ...changes }, today);
    const springDate = (day: string) => `${dayLabel(day, today)}, ${weekdayDate(day)}`;
    /** Задача для set_spring / clear_spring: открытая, не шаблон (37_ТЗ, правило 5). */
    const springArg = () => {
      if (!has('task')) { err('task: нужен id задачи или ref'); return undefined; }
      const t = lookup(o.task, 'task', 'task');
      if (!t || canBeSpring(t)) return t;
      err(`${q(t.title)} ${t.is_template ? '— шаблон повтора: пружиной бывает обычная задача или копия повтора'
        : t.status === 'completed' ? 'уже выполнена: пружиной бывает только открытая задача'
          : 'отменена: пружиной бывает только открытая задача'}`);
      return undefined;
    };

    /** Задача для операций, кроме update/make_project: не шаблон повтора, если не сказано иное. */
    const taskArg = (allowTemplate: boolean) => {
      if (!has('task')) { err('task: нужен id задачи'); return undefined; }
      const t = lookup(o.task, 'task', 'task');
      if (t && t.is_template && !allowTemplate) { err(`${q(t.title)} — шаблон повтора: отметки ставятся копиям, сам повтор меняется через update_repeat`); return undefined; }
      return t;
    };

    /** Список для sort_tasks и move_task (40_ТЗ, раздел 3). */
    const listArg = (): ListOf | undefined => {
      const view = o.view as SortView;
      if (!SORT_VIEWS.includes(view)) { err(`view: одно из ${SORT_VIEWS.join(', ')}`); return undefined; }
      if (view !== 'project') {
        if (has('project')) err('project — только для view: project');
        return { view };
      }
      if (!has('project')) { err('project: нужен id проекта или ref'); return undefined; }
      const project = lookup(o.project, 'project', 'project');
      return project && { view, project };
    };
    const listName = (l: ListOf) => (l.view === 'inbox' ? '«Входящие»' : l.view === 'today' ? '«Сегодня»'
      : l.view === 'plans' ? '«Планы»' + (l.date ? `, ${dayLabel(l.date, today)}` : '') : `проекта ${q(l.project!.name)}`);
    /** Записать новый порядок: одна задача — одна запись. */
    const writeOrder = (m: OrderFields) => { for (const [id, changes] of m) update('tasks', id, changes); };
    /** Состояние с новым порядком — для предпросмотра. */
    const withOrder = (m: OrderFields): State => ({ ...st, tasks: st.tasks.map((t) => ({ ...t, ...m.get(t.id) })) });
    const closedText = (t: Task) => (t.status === 'completed' ? 'уже выполнена' : 'отменена');

    switch (name) {
      case 'create_task': {
        const f = taskFields();
        checkPriority(f);
        if (!has('title')) err('title: пустое название');
        if (opErrors.length) break;
        const place = { project_id: f.project_id ?? null, area_id: f.area_id ?? null };
        const scope = st.tasks.filter((t) => !t.deleted_at && (place.project_id ? t.project_id === place.project_id
          : place.area_id ? !t.project_id && t.area_id === place.area_id : !t.project_id && !t.area_id));
        const id = newId();
        const row: Task = {
          id, project_id: place.project_id, area_id: place.area_id, title: f.title!, notes: f.notes ?? '',
          when_date: f.when_date ?? null, when_evening: f.when_evening ?? false, someday: f.someday ?? false,
          estimate_min: f.estimate_min ?? null, skill_id: f.skill_id ?? null, no_skill: f.no_skill ?? false, deadline: null,
          status: 'open', completed_at: null, logged_at: null,
          sort_order: orderAfter(scope, undefined, 'sort_order'),
          today_order: orderAfter(st.tasks.filter((t) => !t.deleted_at), undefined, 'today_order'),
          repeat_template_id: null, repeat_date: null, is_template: false, is_habit: false, spring_date: null, is_priority: f.is_priority ?? false,
          // Дата «Когда» поставлена сейчас (как у приложения); new_seen_at не ставим (решение 30 нояб., вариант А).
          when_set_at: f.when_date ? now : null, new_seen_at: null,
          created_at: now, deleted_at: null,
        };
        insert('tasks', row);
        refId = id;
        if (has('estimate')) estimated.add(id);
        if (row.when_date) touchedDays.add(row.when_date);
        const parts = [`Задача ${q(row.title)} → ${placeText(place)}`];
        if ('when' in o) parts.push(whenText(row, today));
        if ('estimate' in o) parts.push(row.estimate_min === null ? 'без оценки' : fmtMin(row.estimate_min));
        if (has('skill')) parts.push(skillText(row, row.project_id));
        if (row.is_priority) parts.push('приоритетная');
        if (row.notes) parts.push('с заметкой');
        lines.push(parts.join(' · '));
        break;
      }

      case 'update_task': {
        if (!has('task')) { err('task: нужен id задачи'); break; }
        const t = lookup(o.task, 'task', 'task');
        if (t?.is_template) err(`${q(t.title)} — шаблон повтора: его меняет update_repeat`);
        const f = taskFields(true);
        checkPriority(f);
        if (t && !t.is_template && 'is_priority' in f && !canBePriority(t)) {
          err(`${q(t.title)} ${t.status === 'completed' ? 'уже выполнена' : 'отменена'}: приоритет меняется только у открытой задачи`);
        }
        const note = t ? notesChange('tasks', t) : undefined;
        if (note) f.notes = note.text;
        if (!Object.keys(f).length && !opErrors.length) err('нечего менять: укажите хотя бы одно поле');
        if (opErrors.length || !t) break;
        const prioritySaid = 'is_priority' in f && f.is_priority !== t.is_priority;
        if (!prioritySaid) delete f.is_priority;
        if (!Object.keys(f).length) { lines.push(`Изменить задачу ${q(t.title)}: без изменений`); break; }
        // Вторую половину пары «приоритет — вечер» пишем явно — она есть и в предпросмотре.
        const full = keepPriority(t, f);
        const changes: Record<string, unknown> = { ...full };
        if ('when_date' in f && f.when_date !== t.when_date) changes.when_set_at = f.when_date ? now : null;
        update('tasks', t.id, changes, note?.guard);
        if (has('estimate')) estimated.add(t.id);
        if (f.when_date) touchedDays.add(f.when_date);
        if (t.when_date) touchedDays.add(t.when_date);
        const parts: string[] = [];
        if (f.title !== undefined && f.title !== t.title) parts.push(`название → ${q(f.title)}`);
        if (note) parts.push(...note.parts);
        if ('when' in o && f.when_date !== undefined) parts.push(`когда → ${whenText(f as Task, today)}`);
        if ('estimate_min' in f) parts.push(`оценка → ${f.estimate_min === null ? 'без оценки' : fmtMin(f.estimate_min!)}`);
        if ('project_id' in f) parts.push(`место → ${placeText(f as Task)}`);
        if ('skill_id' in f) parts.push('навык → ' + skillText(f as Task, ('project_id' in f ? f.project_id : t.project_id) ?? null).replace(/^навык: /, ''));
        if (prioritySaid) parts.push(f.is_priority ? 'приоритетная' : 'приоритет снят');
        else if (t.is_priority && full.is_priority === false) parts.push('приоритет снимается');
        if (t.when_evening && full.when_evening === false && !('when_evening' in f)) parts.push('станет дневной');
        if (losesSpring(t, full)) parts.push('пружина снимается');
        lines.push(`Изменить задачу ${q(t.title)}: ${parts.join(' · ') || 'без изменений'}`);
        break;
      }

      case 'complete_task': {
        const t = taskArg(false);
        if (!t) break;
        if (t.status === 'completed') { err(`задача ${q(t.title)} уже выполнена`); break; }
        if (t.status === 'canceled') { err(`задача ${q(t.title)} отменена — сначала reopen_task`); break; }
        update('tasks', t.id, completeFields(st.log_mode, now));
        const rule = t.repeat_template_id ? st.rules.find((r) => r.task_id === t.repeat_template_id) : undefined;
        lines.push(`Отметить выполненной ${q(t.title)}` + (st.log_mode === 'immediately' ? ' · сразу в Журнал' : '')
          + (rule?.kind === 'after_completion' ? ' · следующая копия — по правилу повтора' : ''));
        break;
      }

      case 'cancel_task': {
        const t = taskArg(false);
        if (!t) break;
        if (t.status !== 'open') { err(`задача ${q(t.title)} уже ${t.status === 'completed' ? 'выполнена' : 'отменена'}`); break; }
        update('tasks', t.id, { status: 'canceled', completed_at: now });
        lines.push(`Отменить задачу ${q(t.title)}`);
        break;
      }

      case 'reopen_task': {
        const t = taskArg(false);
        if (!t) break;
        if (t.status === 'open') { err(`задача ${q(t.title)} и так в работе`); break; }
        update('tasks', t.id, { status: 'open', completed_at: null, logged_at: null });
        lines.push(`Вернуть в работу ${q(t.title)}` + (t.logged_at ? ' · из Журнала' : ''));
        break;
      }

      case 'delete_task': {
        const t = taskArg(true);
        if (!t) break;
        update('tasks', t.id, { deleted_at: now });
        if (t.when_date) touchedDays.add(t.when_date);
        lines.push(`Удалить задачу ${q(t.title)}` + (t.is_template ? ' · это шаблон повтора: новые копии больше не появятся' : ''));
        break;
      }

      case 'move_to_logbook': {
        if (opErrors.length) break;
        const tg = logNowTargets(st, doneDayMoscow);
        for (const t of tg.tasks) update('tasks', t.id, { logged_at: now });
        for (const p of tg.projects) update('projects', p.id, { logged_at: now });
        const nt = tg.tasks.filter((t) => t.status === 'completed').length, np = tg.projects.length;
        if (!tg.count) { lines.push('Перенести в Журнал: нечего переносить'); warnings.push('Нечего переносить в Журнал'); break; }
        const what = [nt ? `${nt} ${plural(nt, 'задачу', 'задачи', 'задач')}` : '', np ? `${np} ${plural(np, 'проект', 'проекта', 'проектов')}` : ''].filter(Boolean);
        lines.push(`Перенести в Журнал: ${what.join(' и ')}`);
        break;
      }

      case 'make_project': {
        const t = has('task') ? lookup(o.task, 'task', 'task') : (err('task: нужен id задачи'), undefined);
        const f = projectFields(null);
        if (opErrors.length || !t) break;
        // Как «Сделать проектом» (actions.tsx → makeProject): та же область, название и заметка задачи; задача удаляется.
        const area = 'area_id' in f ? f.area_id! : t.area_id ?? st.projects.find((p) => p.id === t.project_id)?.area_id ?? null;
        const name0 = f.name ?? t.title.trim();
        if (!name0) { err('у задачи пустое название — передайте name'); break; }
        const id = newId();
        const row: Project = {
          id, area_id: area, name: name0, notes: f.notes ?? t.notes, default_skill_id: f.default_skill_id ?? null,
          is_quest: f.is_quest ?? false, quest_estimate_min: f.quest_estimate_min ?? null, daily_limit_min: f.daily_limit_min ?? null,
          status: 'open', completed_at: null, logged_at: null, sort_order: endOfProjects(area), deleted_at: null, priority_place: 'list',
        };
        insert('projects', row);
        update('tasks', t.id, { deleted_at: now });
        if (t.when_date) touchedDays.add(t.when_date);
        refId = id;
        lines.push([`Сделать проектом задачу ${q(t.title)}: проект ${q(row.name)} ${area ? `в области ${q(areaName(area))}` : 'без области'}`,
          ...projectProps(row), 'исходная задача удаляется'].join(' · '));
        break;
      }

      case 'create_project': {
        const f = projectFields(null);
        if (!has('name')) err('name: пустое название');
        if (opErrors.length) break;
        const area = f.area_id ?? null;
        const id = newId();
        const row: Project = {
          id, area_id: area, name: f.name!, notes: f.notes ?? '', default_skill_id: f.default_skill_id ?? null,
          is_quest: f.is_quest ?? false, quest_estimate_min: f.quest_estimate_min ?? null, daily_limit_min: f.daily_limit_min ?? null,
          status: 'open', completed_at: null, logged_at: null, sort_order: endOfProjects(area), deleted_at: null, priority_place: 'list',
        };
        insert('projects', row);
        refId = id;
        lines.push([`Создать проект ${q(row.name)} ${area ? `в области ${q(areaName(area))}` : 'без области'}`, ...projectProps(row),
          ...(row.notes ? ['с заметкой'] : [])].join(' · '));
        break;
      }

      case 'update_project': {
        const p = has('project') ? lookup(o.project, 'project', 'project') : (err('project: нужен id проекта'), undefined);
        const f = projectFields(p ?? null);
        const note = p ? notesChange('projects', p) : undefined;
        if (note) f.notes = note.text;
        if (!Object.keys(f).length && !opErrors.length) err('нечего менять: укажите хотя бы одно поле');
        if (opErrors.length || !p) break;
        const changes: Record<string, unknown> = { ...f };
        // Перенос в другую область — в конец её проектов.
        if ('area_id' in f && f.area_id !== p.area_id) changes.sort_order = endOfProjects(f.area_id ?? null);
        update('projects', p.id, changes, note?.guard);
        const parts: string[] = [];
        if (f.name !== undefined && f.name !== p.name) parts.push(`название → ${q(f.name)}`);
        if ('area_id' in f) parts.push(`область → ${f.area_id ? q(areaName(f.area_id)) : 'без области'}`);
        if (note) parts.push(...note.parts);
        parts.push(...projectProps({ ...p, ...f }, f));
        lines.push(`Изменить проект ${q(p.name)}: ${parts.join(' · ')}`);
        break;
      }

      case 'create_area': {
        const nm = take(parseTitle(o.name, 'name'));
        const lim = 'daily_limit' in o ? take(parseLimit(o.daily_limit)) : null;
        if (opErrors.length || nm === undefined) break;
        const id = newId();
        const row: Area = { id, name: nm, sort_order: Math.max(0, ...st.areas.filter((a) => !a.deleted_at).map((a) => a.sort_order)) + 1, deleted_at: null, daily_limit_min: lim ?? null };
        insert('areas', row);
        refId = id;
        lines.push(`Создать область ${q(nm)}` + (row.daily_limit_min != null ? ` · лимит в день ${fmtMin(row.daily_limit_min)}` : ''));
        break;
      }

      case 'update_area': {
        const a = has('area') ? lookup(o.area, 'area', 'area') : (err('area: нужен id области'), undefined);
        const changes: Partial<Area> = {};
        if (has('name')) { const v = take(parseTitle(o.name, 'name')); if (v !== undefined) changes.name = v; }
        if ('daily_limit' in o) { const v = take(parseLimit(o.daily_limit)); if (v !== undefined) changes.daily_limit_min = v; }
        if (!Object.keys(changes).length && !opErrors.length) err('нечего менять: укажите name или daily_limit');
        if (opErrors.length || !a) break;
        update('areas', a.id, changes);
        const parts: string[] = [];
        if (changes.name !== undefined) parts.push(`название → ${q(changes.name)}`);
        if ('daily_limit_min' in changes) parts.push(changes.daily_limit_min != null ? `лимит в день → ${fmtMin(changes.daily_limit_min)}` : 'без дневного лимита');
        lines.push(`Изменить область ${q(a.name)}: ${parts.join(' · ')}`);
        break;
      }

      case 'set_repeat': {
        const t = has('task') ? lookup(o.task, 'task', 'task') : (err('task: нужен id задачи или ref'), undefined);
        // Копия действующего повтора — тоже «правило уже есть»: иначе у задачи появился бы второй повтор.
        const ruled = t && st.rules.find((r) => r.task_id === t.id || (r.task_id === t.repeat_template_id && st.tasks.some((x) => x.id === r.task_id && !x.deleted_at)));
        if (t && ruled) { err(`у ${q(t.title)} правило уже есть, меняйте через update_repeat`); break; }
        const rule = ruleFields(null);
        const { kind, every, unit, weekdays, month_day: monthDay } = rule;
        const start = has('start') ? take(parseDate(o.start, today, 'start')) : today;
        const end = 'end' in o && o.end !== null ? take(parseDate(o.end, today, 'end')) : null;
        if (start && end && end < start) err('end: окончание раньше начала');
        let habit = false;
        if (has('habit')) { if (typeof o.habit === 'boolean') habit = o.habit; else err('habit: true или false'); }
        if (opErrors.length || !t || !start || end === undefined) break;

        const args: SetRepeatArgs = {
          p_task: t.id, p_kind: kind, p_every: every, p_unit: unit, p_weekdays: weekdays, p_month_day: monthDay,
          p_start: start, p_end: end, p_today: today, p_habit: habit,
        };
        // Тот же эффект, что у RPC set_repeat + generate_my_repeats (для предупреждений и следующих операций).
        effects.push(() => {
          writes.push({ op: n, kind: 'rpc', fn: 'set_repeat', args, mark_seen: true });
          const copyDay = simulateSetRepeat(st, t.id, args, now);
          if (copyDay) touchedDays.add(copyDay);
        });
        const extra = [`с ${start === today ? 'сегодня' : dayLabel(start, today)}${start === today || start === addDays(today, 1) ? ` (${shortDate(start)})` : ''}`];
        if (end) extra.push(`до ${shortDate(end)}`);
        if (habit) extra.push('привычка');
        const first = repeatFirst(kind, every, weekdays, monthDay, start);
        if (first && first <= today && (!end || first <= end)) extra.push('копия на сегодня появится сразу');
        else if (first && (!end || first <= end)) extra.push(`первая копия — ${dayLabel(first, today)}`);
        if (springDay(t, today)) extra.push('пружина снимается');
        lines.push(`Повторять ${q(t.title)}: ${describe(rule)} · ${extra.join(' · ')}`);
        break;
      }

      case 'update_repeat': {
        const arg = has('task') ? lookup(o.task, 'task', 'task') : (err('task: нужен id шаблона или его копии'), undefined);
        if (!arg) break;
        const tpl = arg.is_template ? arg : st.tasks.find((x) => x.id === arg.repeat_template_id && x.is_template && !x.deleted_at);
        const cur = tpl && st.rules.find((r) => r.task_id === tpl.id);
        if (!tpl || !cur) {
          err(arg.repeat_template_id ? `повтор задачи ${q(arg.title)} уже остановлен или удалён; включить заново — set_repeat` : `у задачи ${q(arg.title)} нет повтора; включить — set_repeat`);
          break;
        }
        if (!Object.keys(o).some((k) => !['op', 'task', 'open_copy'].includes(k) && has(k)) && !opErrors.length) err('нечего менять: укажите хотя бы одно поле');

        // ── Содержимое ──
        let f = taskFields(true);
        const note = notesChange('tasks', tpl);
        if (note) f.notes = note.text;
        if (has('evening')) { if (typeof o.evening === 'boolean') f.when_evening = o.evening; else err('evening: true или false'); }
        checkPriority(f);
        const eveningSaid = 'when_evening' in f, prioritySaid = 'is_priority' in f;
        f = keepPriority(tpl, f);
        if (has('open_copy') && typeof o.open_copy !== 'boolean') err('open_copy: true или false');
        const touchCopies = o.open_copy !== false;

        // ── Правило: новое поверх текущего ──
        const rule = ruleFields(cur);
        const start = has('start') ? take(parseDate(o.start, today, 'start')) : undefined;
        if (start && start < today) err(`start: ${start} раньше сегодня`);
        const end = !has('end') ? cur.end_date : o.end === null ? null : take(parseDate(o.end, today, 'end'));
        if (start && end && end < start) err('end: окончание раньше начала');
        let habit = cur.is_habit;
        if (has('habit')) { if (typeof o.habit === 'boolean') habit = o.habit; else err('habit: true или false'); }
        if (opErrors.length || end === undefined) break;

        const copies = st.tasks.filter((c) => c.repeat_template_id === tpl.id && c.status === 'open' && !c.deleted_at && !c.logged_at);
        const tomorrow = addDays(today, 1);
        const copyToday = st.tasks.some((c) => c.repeat_template_id === tpl.id && c.repeat_date === today);
        const ruleChanged = describe(rule) !== describe(cur);
        const wasAfter = cur.kind === 'after_completion', isAfter = rule.kind === 'after_completion';
        // Ждём отметки открытой копии: следующую дату поставит триггер базы. RPC здесь сразу создал бы вторую копию.
        const waiting = isAfter && copies.length > 0 && (!wasAfter || !cur.next_date);
        if (waiting && start) { err('start: есть открытая копия, следующая дата появится после её выполнения'); break; }
        if (start === today && isAfter && copyToday) { err('start: копия на сегодня уже есть, возьмите завтра или позже'); break; }

        // ── Следующая дата (35_ТЗ, 3.2). rpcStart — вызвать RPC с этой датой; null — писать правило напрямую ──
        let rpcStart: string | null = null;
        let next = cur.next_date;
        if (waiting) next = null;
        else if (ruleChanged || (start && (start !== cur.next_date || start === today))) {
          const from = wasAfter ? (copies.length || (isAfter && copyToday) ? tomorrow : today) : copyToday ? tomorrow : today;
          // Сменились дни недели или число месяца: ищем с начала того же периода, иначе более ранний день потерял бы целую неделю или месяц.
          const daysChanged = rule.kind === cur.kind && (rule.month_day !== cur.month_day
            || JSON.stringify(rule.weekdays) !== JSON.stringify(cur.weekdays && [...cur.weekdays].sort()));
          if (!start && daysChanged && (rule.kind === 'weekly' || rule.kind === 'monthly') && cur.next_date && cur.next_date > today) {
            const p = periodStart(rule.kind, cur.next_date);
            rpcStart = p < tomorrow ? tomorrow : p;
          } else rpcStart = start ?? (cur.next_date ? (cur.next_date < today ? today : cur.next_date) : from);
        } else if (!cur.next_date && cur.end_date && (!end || end > cur.end_date) && !(isAfter && copies.length)) {
          // Правило закончилось, окончание продлили — продолжаем тот же ряд дат.
          const doneDays = st.tasks.filter((c) => c.repeat_template_id === tpl.id && c.status === 'completed').map((c) => doneDayMoscow(c.completed_at)).sort();
          rpcStart = resumeDate(cur, copyToday ? tomorrow : today, doneDays.at(-1) ?? null);
        } else if (next && end && next > end) next = null;
        if (rpcStart) {
          const first = repeatFirst(rule.kind, rule.every, rule.weekdays, rule.month_day, rpcStart);
          if (!first || (end && first > end)) { rpcStart = null; next = null; }
        }
        const args: SetRepeatArgs | null = rpcStart ? {
          p_task: tpl.id, p_kind: rule.kind, p_every: rule.every, p_unit: rule.unit, p_weekdays: rule.weekdays, p_month_day: rule.month_day,
          p_start: rpcStart, p_end: end, p_today: today, p_habit: habit,
        } : null;
        let created: string | null = null;
        if (args) {
          const sim = { tasks: st.tasks.map((t) => ({ ...t })), rules: st.rules };
          created = simulateSetRepeat(sim, tpl.id, args, now);
          next = sim.rules.find((r) => r.task_id === tpl.id)!.next_date;
        }

        // ── Что меняется в шаблоне и в открытых копиях ──
        const content: Record<string, unknown> = {};
        const groups = COPY_GROUPS.filter((g) => g.fields.some((k) => k in f && f[k] !== tpl[k]));
        for (const g of groups) for (const k of g.fields) if (f[k] !== tpl[k]) content[k] = f[k];
        const habitChanged = habit !== cur.is_habit;
        const copyText: string[] = [];
        const copyWrites: { id: string; changes: Record<string, unknown>; notes?: NotesGuard }[] = [];
        for (const c of touchCopies ? copies : []) {
          const changes: Record<string, unknown> = {};
          const own: { name: string; except: string; own: string }[] = [];
          for (const g of groups) {
            if (g.fields.every((k) => c[k] === f[k])) continue;
            if (g.fields.every((k) => c[k] === tpl[k])) { for (const k of g.fields) if (f[k] !== c[k]) changes[k] = f[k]; }
            else own.push(g);
          }
          if (changes.is_priority && c.when_evening && changes.when_evening !== false) { delete changes.is_priority; own.push(OWN_EVENING); }
          if (changes.when_evening && c.is_priority && changes.is_priority !== false) { delete changes.when_evening; own.push(OWN_PRIORITY); }
          const habitMoves = habitChanged && c.is_habit !== habit;
          const day = shortDate(c.when_date ?? c.repeat_date ?? today);
          if (Object.keys(changes).length || habitMoves) {
            copyText.push(`открытая копия на ${day} тоже меняется`
              + (own.length ? `, кроме ${own.map((g) => g.except).join(', ')}: там ${own.length === 1 ? own[0].own : 'свои'}` : '')
              + (losesSpring(c, changes) ? ', пружина с неё снимается' : ''));
          } else if (own.length) copyText.push(`открытую копию на ${day} не трогаю: там ${own.map((g) => `${g.own} ${g.name}`.trim()).join(', ')}`);
          else copyText.push(`открытая копия на ${day} остаётся как есть`);
          if (habitMoves && !args) changes.is_habit = habit; // с RPC флажок копий меняет сама база
          if (!Object.keys(changes).length) continue;
          if (isSimulated(c)) { err(`копия ${q(c.title)} появится только в этом же пакете: измените повтор отдельным пакетом, после записи этого`); break; }
          if (c.when_date) touchedDays.add(c.when_date);
          copyWrites.push({ id: c.id, changes, ...('notes' in changes ? { notes: { base: c.notes, on_change: 'skip' as const } } : {}) });
        }
        if (!copies.length) copyText.push('открытых копий нет');
        else if (!touchCopies) copyText.push('открытые копии не трогаю');
        // RPC меняет флажок у всех открытых копий; open_copy: false — возвращаем как было.
        const habitBack = args && !touchCopies ? copies.filter((c) => c.is_habit !== habit).map((c) => ({ id: c.id, is_habit: c.is_habit })) : [];
        if (opErrors.length) break;

        // ── Записи: содержимое шаблона → копии → правило (копия от RPC должна получить уже новый текст) ──
        const tplChanges = { ...content, ...(habitChanged && !args ? { is_habit: habit } : {}) };
        if (Object.keys(tplChanges).length) update('tasks', tpl.id, tplChanges, 'notes' in content ? note?.guard : undefined);
        for (const c of copyWrites) update('tasks', c.id, c.changes, c.notes);
        if (args) {
          effects.push(() => {
            writes.push({ op: n, kind: 'rpc', fn: 'set_repeat', args, mark_seen: true });
            simulateSetRepeat(st, tpl.id, args, now);
          });
          if (created) touchedDays.add(created);
          for (const c of habitBack) update('tasks', c.id, { is_habit: c.is_habit });
        } else {
          const want: Partial<RepeatRule> = { ...(ruleChanged ? rule : {}), end_date: end, is_habit: habit, next_date: next };
          const ruleChanges = Object.fromEntries(Object.entries(want).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(cur[k as keyof RepeatRule])));
          if (Object.keys(ruleChanges).length) {
            effects.push(() => {
              Object.assign(st.rules.find((r) => r.task_id === tpl.id)!, ruleChanges);
              writes.push({ op: n, kind: 'update', table: 'repeat_rules', id: tpl.id, changes: ruleChanges });
            });
          }
        }
        if ('estimate_min' in content) estimated.add(tpl.id);

        // ── Предпросмотр ──
        const parts: string[] = [];
        if (ruleChanged) parts.push(`${lowerFirst(describe(cur))} → ${lowerFirst(describe(rule))}`);
        if ('title' in content) parts.push(`название → ${q(f.title!)}`);
        if (note) parts.push(...note.parts);
        if ('estimate_min' in content) parts.push(`оценка → ${f.estimate_min === null ? 'без оценки' : fmtMin(f.estimate_min!)}`);
        const place = 'project_id' in content || 'area_id' in content;
        if (place) parts.push(`место → ${placeText({ project_id: f.project_id ?? null, area_id: f.area_id ?? null })}`);
        if ('skill_id' in content || 'no_skill' in content) {
          parts.push('навык → ' + skillText({ skill_id: f.skill_id ?? null, no_skill: !!f.no_skill }, (place ? f.project_id : tpl.project_id) ?? null).replace(/^навык: /, ''));
        }
        if ('is_priority' in content) {
          parts.push(f.is_priority ? 'приоритетная, новые копии — тоже' : prioritySaid ? 'приоритет снят, новые копии — обычные' : 'приоритет снимается');
        }
        if ('when_evening' in content && !eveningSaid) parts.push('станет дневной');
        else if ('when_evening' in content) parts.push(f.when_evening ? 'новые копии — «Вечером»' : 'новые копии — не «Вечером»');
        const endChanged = end !== cur.end_date;
        const scheduled = !!args || ruleChanged || endChanged || habitChanged || next !== cur.next_date;
        if (!Object.keys(content).length && !scheduled) {
          lines.push(`Изменить повтор ${q(tpl.title)}: без изменений`);
          break;
        }
        if (endChanged) parts.push(`окончание → ${end ? shortDate(end) : 'никогда'}`);
        if (scheduled) {
          if (created) parts.push('копия на сегодня появится сразу');
          parts.push(next ? `следующий раз — ${dayLabel(next, today)}`
            : isAfter && (waiting || copies.length || created) ? 'следующий раз — после выполнения открытой копии' : 'новых копий не будет');
          if (habitChanged) parts.push(habit ? 'теперь привычка' : 'больше не привычка');
          else if (habit) parts.push('привычка сохраняется');
        }
        lines.push(`Изменить повтор ${q(tpl.title)}: ${[...parts, ...copyText].join(' · ')}`);
        break;
      }

      case 'complete_project': {
        const p = has('project') ? lookup(o.project, 'project', 'project') : (err('project: нужен id проекта'), undefined);
        const how = o.open_tasks;
        if (has('open_tasks') && how !== 'completed' && how !== 'canceled') err('open_tasks: "completed" (отметить выполненными) или "canceled" (отменить)');
        if (!p) break;
        if (p.status !== 'open') { err(`проект ${q(p.name)} уже завершён`); break; }
        const own = st.tasks.filter((t) => t.project_id === p.id && !t.deleted_at);
        const templates = own.filter((t) => t.is_template);
        const open = own.filter((t) => !t.is_template && t.status === 'open');
        if (open.some(isSimulated)) { err(`в проекте ${q(p.name)} этот же пакет создаёт копию повтора: завершите проект отдельным пакетом, после записи этого`); break; }
        const names = (list: Task[]) => list.map((t) => q(t.title)).join(', ');
        if (open.length && !has('open_tasks')) {
          err(`в проекте ${q(p.name)} есть открытые задачи (${open.length}): ${names(open)}. Спросите пользователя, отметить их выполненными (open_tasks: "completed") или отменить (open_tasks: "canceled")`);
        }
        if (opErrors.length) break;
        const canceled = { status: 'canceled', completed_at: now };
        // Повторы → задачи → проект последним: остановится посередине — проект в работе, его можно завершить ещё раз.
        // Шаблон сначала отменяем, потом останавливаем: при сбое между записями он остаётся шаблоном
        // и при повторной попытке снова будет отменён, а не попадёт в «отметить выполненными».
        for (const t of templates) {
          update('tasks', t.id, canceled);
          stopRepeat(t);
        }
        for (const t of open) update('tasks', t.id, how === 'completed' ? completeFields(st.log_mode, now) : canceled);
        update('projects', p.id, completeFields(st.log_mode, now));
        const sum = open.reduce((m, t) => m + (t.estimate_min ?? 0), 0);
        const parts = [`Завершить проект ${q(p.name)}`];
        if (open.length) parts.push(`${how === 'completed' ? 'отметить выполненными' : 'отменить'}: ${names(open)}${sum ? ` (${fmtMin(sum)})` : ''}`);
        if (templates.length) parts.push(`остановить ${templates.length === 1 ? 'повтор' : 'повторы'} ${names(templates)}`);
        if (st.log_mode === 'immediately') parts.push('сразу в Журнал');
        lines.push(parts.join(' · '));
        break;
      }

      case 'reopen_project': {
        const p = has('project') ? lookup(o.project, 'project', 'project') : (err('project: нужен id проекта'), undefined);
        if (p && p.status === 'open') err(`проект ${q(p.name)} и так в работе`);
        if (opErrors.length || !p) break;
        update('projects', p.id, { status: 'open', completed_at: null, logged_at: null });
        const closed = st.tasks.filter((t) => t.project_id === p.id && !t.deleted_at && !t.is_template && t.status !== 'open').length;
        lines.push(`Вернуть в работу проект ${q(p.name)}${p.logged_at ? ' · из Журнала' : ''} · задачи и повторы остаются как есть`
          + (closed ? `: ${closed} ${plural(closed, 'закрытая задача', 'закрытые задачи', 'закрытых задач')}, остановленные повторы не включаются` : ''));
        break;
      }

      case 'stop_repeat': {
        const t = has('task') ? lookup(o.task, 'task', 'task') : (err('task: нужен id задачи'), undefined);
        if (t && !t.is_template && !st.rules.some((r) => r.task_id === t.id)) err(`у задачи ${q(t.title)} нет повтора`);
        if (opErrors.length || !t) break;
        stopRepeat(t);
        lines.push(`Остановить повтор ${q(t.title)} · шаблон станет обычной задачей без срока, уже созданные копии останутся`);
        break;
      }

      case 'set_spring': {
        const t = springArg();
        if (has('day') && o.day !== 'today' && o.day !== 'tomorrow') err('day: today или tomorrow');
        if (opErrors.length || !t) break;
        const day = o.day === 'today' ? today : o.day === 'tomorrow' ? addDays(today, 1) : springTarget(t, today);
        if (!day) { err(`у ${q(t.title)} дата не сегодня и не завтра — укажите day: today или tomorrow`); break; }
        const parts = [`Пружина на ${springDate(day)}: ${q(t.title)}`];
        if (isSpring(t, day)) { lines.push([...parts, 'уже назначена, без изменений'].join(' · ')); break; }
        // Прежние — до записи: в списке предпросмотра только те, что видны в приложении.
        const others = springOthers(st.tasks, t.id, day);
        const replaced = others.filter((x) => isSpring(x, day) && !x.logged_at);
        const moved = t.when_date !== day || t.someday;
        if (moved) parts.push(`когда → ${dayLabel(day, today)}`);
        if (t.when_evening) parts.push('станет дневной');
        const from = springDay(t, today);
        if (from) parts.push(`на ${from === 'today' ? 'сегодня' : 'завтра'} пружины не останется`);
        if (replaced.length) parts.push(`вместо ${replaced.map((x) => q(x.title)).join(', ')}`);
        if (t.when_date) touchedDays.add(t.when_date);
        touchedDays.add(day);
        // Пишем все поля, даже совпавшие: дату могли сменить после снимка, и триггер снял бы новую пометку.
        // У прежней пружины пометку снимает тот же триггер.
        effects.push(() => { for (const x of others) x.spring_date = null; });
        update('tasks', t.id, { ...springFields(day), ...(t.when_date !== day ? { when_set_at: now } : {}) });
        lines.push(parts.join(' · '));
        break;
      }

      case 'clear_spring': {
        const t = springArg();
        if (!t) break;
        const on = springDay(t, today);
        if (!on) { err(`${q(t.title)} — не пружина`); break; }
        update('tasks', t.id, { spring_date: null });
        lines.push(`Снять пружину: ${q(t.title)} · задача останется на ${on === 'today' ? 'сегодня' : 'завтра'}`);
        break;
      }

      case 'sort_tasks': {
        const list = listArg();
        if (has('date')) {
          if (list && list.view !== 'plans') err('date — только для view: plans');
          const d = take(parseDate(o.date, today, 'date'));
          if (d && d <= today) err(`date: ${d} не в будущем — в «Планах» только дни после сегодня`);
          else if (d && list) list.date = d;
        }
        if (has('by') === has('order')) err('нужно ровно одно из двух: by или order');
        if (has('by') && o.by !== 'estimate' && o.by !== 'created') err('by: estimate или created; другой критерий — свой порядок в order');
        if (has('desc') && typeof o.desc !== 'boolean') err('desc: true или false');
        if (o.desc === true && has('order')) err('desc — только вместе с by: в order порядок уже готовый');
        if (opErrors.length || !list) break;
        const groups = sortGroups(st, list, today, isSimulated);
        const open = new Map(groups.flatMap((g) => g.tasks).filter((t) => t.status === 'open').map((t) => [t.id, t]));
        if (!open.size) { err(`список ${listName(list)} пуст: открытых задач нет`); break; }
        const ids: string[] = [];
        if (has('order')) {
          if (!Array.isArray(o.order) || !o.order.length) { err('order: нужен непустой список id или ref'); break; }
          for (const v of o.order) {
            const t = lookup(v, 'task', 'order');
            if (!t) continue;
            if (ids.includes(t.id)) err(`order: задача ${q(t.title)} указана дважды`);
            else if (t.status !== 'open') err(`order: задача ${q(t.title)} ${closedText(t)}`);
            else if (!open.has(t.id)) err(`order: задачи ${q(t.title)} нет в списке ${listName(list)}`);
            ids.push(t.id);
          }
          if (opErrors.length) break;
        }
        const desc = o.desc === true;
        const changes = sortAll(groups, (ts) => (has('order') ? sortedAs(ts, ids) : sortedBy(ts, o.by as SortBy, desc)));
        const how = has('order') ? 'в заданном порядке'
          : o.by === 'estimate' ? `по оценке, ${desc ? 'от длинных к коротким' : 'от коротких к длинным'}`
            : `по дате создания, ${desc ? 'от новых к старым' : 'от старых к новым'}`;
        const head = `Сортировка ${listName(list)}: ${how}`;
        if (!changes.size) { lines.push(`${head} · порядок не меняется`); break; }

        const after = withOrder(changes);
        const text = changedGroups(screenGroups(st, list, today, isSimulated), screenGroups(after, list, today, isSimulated));
        // Сменилась ли последовательность — или только номера у совпадающих (правка 1 после шага 1).
        const sorted = sortGroups(after, list, today, isSimulated);
        const reordered = (f: (g: SortGroup) => boolean) => changedGroups(groups.filter(f), sorted.filter(f)).length > 0;
        const moved = reordered(() => true);
        const inProjects = reordered((g) => g.key === 'sort_order' && !!g.tasks[0].project_id);
        const out = [head, ...text];
        if (!moved) out[0] += ' · порядок тот же, но у части задач совпадают номера — закрепляю его';
        else if (!text.length) {
          out.push(byProjects(st, list) && !reordered((g) => g.key === 'sort_order')
            ? 'На экране ничего не меняется, общий порядок виден в «Списком».' : 'На экране сейчас ничего не меняется.');
        }
        const rest = has('order') ? [...open.values()].filter((t) => !ids.includes(t.id)) : [];
        if (rest.length) out.push(`Не названы, остаются ниже: ${rest.map((t) => q(t.title)).join(', ')}`);
        if (byProjects(st, list) && (text.length || inProjects)) {
          out.push((inProjects ? 'Порядок меняется и в самих проектах. ' : '') + 'Общий порядок на день виден в «Списком».');
        }
        if (moved) { const was = undoOrders(st, list, today, isSimulated); effects.push(() => { undo.unshift(...was.map((u) => ({ op: n, ...u }))); }); }
        writeOrder(changes);
        lines.push(out.join('\n   '));
        break;
      }

      case 'move_task': {
        const t = has('task') ? lookup(o.task, 'task', 'task') : (err('task: нужен id задачи или ref'), undefined);
        const list = listArg();
        const said = ['to', 'before', 'after'].filter(has);
        if (said.length !== 1) err('нужно ровно одно из трёх: to, before или after');
        if (has('to') && o.to !== 'first' && o.to !== 'last') err('to: first или last');
        const near = said.length === 1 && !has('to') ? lookup(o[said[0]], 'task', said[0]) : undefined;
        if (t && near && t.id === near.id) err(`${said[0]}: это та же задача`);
        if (t && t.status !== 'open') err(`задача ${q(t.title)} ${closedText(t)}: двигать можно только открытую`);
        if (opErrors.length || !t || !list) break;
        const groups = screenGroups(st, list, today, isSimulated);
        const g = groups.find((x) => x.tasks.includes(t));
        if (!g) { err(`задачи ${q(t.title)} нет в списке ${listName(list)}`); break; }
        if (g.pinned && g.tasks[0] === t) { err(`${q(t.title)} — пружина, она закреплена первой: двигать её нельзя`); break; }
        if (near && !groups.some((x) => x.tasks.includes(near))) { err(`${said[0]}: задачи ${q(near.title)} нет в списке ${listName(list)}`); break; }
        if (near && !g.tasks.includes(near)) { err(`${q(near.title)} в другой группе: порядок не меняет дату, проект и приоритет`); break; }
        const others = g.tasks.filter((x) => x !== t);
        const index = near ? others.indexOf(near) + (has('after') ? 1 : 0) : o.to === 'first' ? 0 : others.length;
        const changes = moveIn(g, t, index);
        const where = g.pinned && index === 0 ? `сразу под пружиной ${q(g.tasks[0].title)}`
          : near ? `${has('after') ? 'после' : 'перед'} ${q(near.title)}`
            : (o.to === 'first' ? 'первой' : 'последней') + (list.view === 'inbox' ? '' : g.kind === 'priority' ? ` в блоке ${q(g.label)}` : ` в группе ${q(g.label)}`);
        const inList = list.view === 'inbox' ? 'во „Входящих“' : list.view === 'today' ? 'в „Сегодня“' : list.view === 'plans' ? 'в „Планах“' : `в проекте ${q(list.project!.name)}`;
        writeOrder(changes);
        lines.push(`Передвинуть ${q(t.title)} ${inList}: ${where}${changes.size ? '' : ' · уже стоит там, порядок не меняется'}`);
        break;
      }
    }

    const decl = declared.get(String(o.ref));
    const ownsRef = typeof o.ref === 'string' && decl?.op === n;
    if (opErrors.length) {
      for (const m of opErrors) errors.push({ op: n, message: m });
      if (ownsRef) refs.set(o.ref as string, { kind: decl!.kind, op: n, id: null });
      continue;
    }
    for (const e of effects) e();
    if (ownsRef) refs.set(o.ref as string, { kind: decl!.kind, op: n, id: refId });
    preview.push(...lines.map((l) => l.trimEnd()));
  }

  if (errors.length) return { ok: false, errors: errors.sort((a, b) => a.op - b.op) };

  // ── Предупреждения ──
  for (const id of estimated) {
    const t = st.tasks.find((x) => x.id === id);
    if (t && !t.deleted_at && t.estimate_min !== null && t.estimate_min > LONG_TASK_MIN) {
      warnings.push(`Задача ${q(t.title)} — ${fmtMin(t.estimate_min)}, длиннее ${fmtMin(LONG_TASK_MIN)}`);
    }
  }
  // ── Как вернуть порядок ──
  // Последняя сортировка отменяется первой (unshift выше); одинаковый список сортировали дважды — хватит самого раннего порядка. Закрытое этим же пакетом в order не берём.
  const listKey = (l: ListOf) => [l.view, l.project?.id, l.date].join('|');
  const back = undo.filter((u, i, all) => !all.slice(i + 1).some((x) => listKey(x.list) === listKey(u.list))).flatMap(({ op, list, order }) => {
    const open = new Set(sortGroups(st, list, today, isSimulated).flatMap((g) => g.tasks).filter((t) => t.status === 'open').map((t) => t.id));
    const ids = order.filter((id) => open.has(id));
    return ids.length ? [{ op, operation: { op: 'sort_tasks', view: list.view, ...(list.project && { project: list.project.id }), ...(list.date && { date: list.date }), order: ids } }] : [];
  });

  warnings.push(...limitWarnings(before, st, [...touchedDays], today));

  return {
    ok: true,
    preview: preview.map((l, k) => `${k + 1}. ${l}`),
    warnings,
    writes,
    undo: back,
    refs: Object.fromEntries([...refs].filter(([, e]) => e.id).map(([k, e]) => [k, e.id!])),
  };
}

/**
 * Перебор дневного лимита после пакета (правила limits.ts): проекты и области, у которых на день из пакета
 * сумма выросла и стала больше лимита. Ровно лимит — не перебор. Дни раньше сегодня считаются как «сегодня».
 */
export function limitWarnings(
  before: { tasks: Task[]; projects: Project[]; areas: Area[] },
  after: { tasks: Task[]; projects: Project[]; areas: Area[] },
  days: string[], today: string,
): string[] {
  const out: string[] = [];
  const ds = [...new Set(days.map((d) => (d < today ? today : d)))].sort();
  for (const p of after.projects) {
    if (p.deleted_at) continue;
    const lim = projectLimit(p);
    if (lim == null) continue;
    const a = projectTasksOf(after, p.id), b = projectTasksOf(before, p.id);
    for (const d of ds) {
      const sa = daySum(a, d, today), sb = daySum(b, d, today);
      if (isOver(sa, lim) && sa > sb) out.push(`Перебор лимита: проект „${p.name}“ на ${dayLabel(d, today)} — ${fmtMin(sa)} при лимите ${fmtMin(lim)}`);
    }
  }
  for (const ar of after.areas) {
    if (ar.deleted_at || ar.daily_limit_min == null) continue;
    const a = areaTasksOf(after, ar.id), b = areaTasksOf(before, ar.id);
    for (const d of ds) {
      const sa = daySum(a, d, today), sb = daySum(b, d, today);
      if (isOver(sa, ar.daily_limit_min) && sa > sb) out.push(`Перебор лимита: область „${ar.name}“ на ${dayLabel(d, today)} — ${fmtMin(sa)} при лимите ${fmtMin(ar.daily_limit_min)}`);
    }
  }
  return out;
}

/**
 * Эффект RPC set_repeat (0004_habit.sql) и generate_my_repeats на копии снимка: правило, задача — шаблон,
 * флажок привычки у открытых копий, копия на последнюю дату ≤ сегодня. Возвращает дату созданной копии или null.
 */
export function simulateSetRepeat(st: { tasks: Task[]; rules: RepeatRule[] }, taskId: string, a: SetRepeatArgs, now: string): string | null {
  const rule: RepeatRule = {
    task_id: taskId, kind: a.p_kind, every: Math.max(a.p_every, 1), unit: a.p_unit, weekdays: a.p_weekdays, month_day: a.p_month_day,
    anchor_date: a.p_start, next_date: repeatFirst(a.p_kind, a.p_every, a.p_weekdays, a.p_month_day, a.p_start), end_date: a.p_end, is_habit: a.p_habit,
  };
  st.rules = [...st.rules.filter((r) => r.task_id !== taskId), rule];
  const t = st.tasks.find((x) => x.id === taskId);
  if (!t) return null;
  Object.assign(t, { is_template: true, is_habit: a.p_habit, when_date: null, someday: false, spring_date: null, status: 'open', completed_at: null, logged_at: null });
  for (const c of st.tasks) if (c.repeat_template_id === taskId && c.status === 'open' && !c.deleted_at) c.is_habit = a.p_habit;
  // generate_repeats_for: одна копия на последнюю наступившую дату.
  if (!rule.next_date || rule.next_date > a.p_today || t.deleted_at) return null;
  if (rule.end_date && rule.next_date > rule.end_date) { rule.next_date = null; return null; }
  let nd = rule.next_date;
  if (rule.kind !== 'after_completion') {
    for (;;) {
      const nx = repeatNext(rule.kind, rule.every, rule.weekdays, rule.month_day, rule.anchor_date, nd);
      if (!nx || nx > a.p_today || (rule.end_date && nx > rule.end_date)) break;
      nd = nx;
    }
  }
  let created: string | null = null;
  if (!st.tasks.some((x) => x.repeat_template_id === taskId && x.repeat_date === nd)) {
    st.tasks.push({ ...t, id: `${SIM_COPY}${taskId}:${nd}`, is_template: false, when_date: nd, someday: false, status: 'open',
      completed_at: null, logged_at: null, deadline: null, repeat_template_id: taskId, repeat_date: nd, is_habit: a.p_habit,
      created_at: now, when_set_at: now, new_seen_at: now });
    created = nd;
  }
  let next: string | null = rule.kind === 'after_completion' ? null : repeatNext(rule.kind, rule.every, rule.weekdays, rule.month_day, rule.anchor_date, nd);
  if (next && rule.end_date && next > rule.end_date) next = null;
  rule.next_date = next;
  return created;
}
