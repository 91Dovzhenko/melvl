// melvl_apply без сети (30_ТЗ, 2.3): проверка пакета, разрешение ref, записи для каждой операции,
// предпросмотр строками и предупреждения. На вход — снимок данных, на выход — список вставок, изменений и RPC.
// Запись в базу здесь не делается: при dry_run сервер возвращает только preview / warnings.
import type { Area, LogMode, Project, RepeatKind, RepeatRule, RepeatUnit, Skill, Snapshot, Task } from './types.ts';
import { addDays, dayLabel, doneDayMoscow, fmtMin, shortDate, todayMoscow } from './dates.ts';
import { LONG_TASK_MIN, REPEAT_EVERY_MAX } from './constants.ts';
import { completeFields, logNowTargets } from './logbook.ts';
import { areaTasksOf, isOver, projectLimit, projectTasksOf } from './limits.ts';
import { daySum, orderAfter } from './views.ts';
import { describe, repeatFirst, repeatNext } from './repeat.ts';
import {
  parseDate, parseDefaultSkill, parseEstimate, parseLimit, parseNotes, parseQuestEstimate, parseSkill, parseTitle, parseWhen,
  type Parsed,
} from './parse.ts';

// ───────────── Типы ─────────────

export type Operation = { op: string } & Record<string, unknown>;
export type TableName = 'tasks' | 'projects' | 'areas';

export type SetRepeatArgs = {
  p_task: string; p_kind: RepeatKind; p_every: number; p_unit: RepeatUnit | null; p_weekdays: number[] | null;
  p_month_day: number | null; p_start: string; p_end: string | null; p_today: string; p_habit: boolean;
};

/** Одна запись в базу. op — номер операции (с 1). */
export type Write =
  | { op: number; kind: 'insert'; table: TableName; row: Record<string, unknown> }
  | { op: number; kind: 'update'; table: TableName; id: string; changes: Record<string, unknown> }
  /** set_repeat: после RPC копиям, созданным этим вызовом, ставится new_seen_at — как в приложении (не «новые»). */
  | { op: number; kind: 'rpc'; fn: 'set_repeat'; args: SetRepeatArgs; mark_seen: true }
  | { op: number; kind: 'rpc'; fn: 'stop_repeat'; args: { p_task: string } };

export type PlanError = { op: number; message: string };

export type Plan =
  | { ok: true; preview: string[]; warnings: string[]; writes: Write[]; refs: Record<string, string> }
  | { ok: false; errors: PlanError[] };

export type PlanContext = { now: Date; newId?: () => string };

// ───────────── Справочник операций и их полей ─────────────

const TASK_FIELDS = ['title', 'notes', 'when', 'estimate', 'skill', 'project', 'area', 'inbox'];
const PROJECT_FIELDS = ['name', 'area', 'notes', 'default_skill', 'is_quest', 'quest_estimate', 'daily_limit'];
const FIELDS: Record<string, string[]> = {
  create_task: [...TASK_FIELDS, 'ref'],
  update_task: ['task', ...TASK_FIELDS],
  complete_task: ['task'],
  cancel_task: ['task'],
  reopen_task: ['task'],
  delete_task: ['task'],
  move_to_logbook: [],
  make_project: ['task', ...PROJECT_FIELDS, 'ref'],
  create_project: [...PROJECT_FIELDS, 'ref'],
  update_project: ['project', ...PROJECT_FIELDS],
  create_area: ['name', 'daily_limit', 'ref'],
  update_area: ['area', 'name', 'daily_limit'],
  set_repeat: ['task', 'kind', 'every', 'unit', 'weekdays', 'month_day', 'start', 'end', 'habit'],
  stop_repeat: ['task'],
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

// ───────────── Планировщик ─────────────

type State = { tasks: Task[]; projects: Project[]; areas: Area[]; skills: Skill[]; rules: RepeatRule[]; log_mode: LogMode };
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
      if (k !== 'op' && !allowed.includes(k)) err(k === 'ref' ? `у операции ${name} не бывает ref` : `неизвестное поле «${k}»`);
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

    /** Общие поля задачи (create_task / update_task). */
    const taskFields = () => {
      const f: Partial<Task> = {};
      if (has('title')) { const v = take(parseTitle(o.title, 'title')); if (v !== undefined) f.title = v; }
      if (has('notes')) { const v = take(parseNotes(o.notes)); if (v !== undefined) f.notes = v; }
      if ('when' in o) { const v = take(parseWhen(o.when, today)); if (v) Object.assign(f, v); }
      if ('estimate' in o) { const v = take(parseEstimate(o.estimate)); if (v !== undefined) f.estimate_min = v; }
      if (has('skill')) { const v = take(parseSkill(o.skill, st.skills)); if (v) Object.assign(f, v); }
      const pl = parsePlace();
      if (pl) Object.assign(f, pl);
      return f;
    };

    /** Поля проекта (create_project / update_project / make_project). */
    const projectFields = (cur: Project | null) => {
      const f: Partial<Project> = {};
      if (has('name')) { const v = take(parseTitle(o.name, 'name')); if (v !== undefined) f.name = v; }
      if (has('notes')) { const v = take(parseNotes(o.notes)); if (v !== undefined) f.notes = v; }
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
    const update = (table: TableName, id: string, changes: Record<string, unknown>) => {
      effects.push(() => {
        const row = (st[table] as (Task | Project | Area)[]).find((x) => x.id === id);
        if (row) Object.assign(row, changes);
        writes.push({ op: n, kind: 'update', table, id, changes });
      });
    };

    /** Задача для операций, кроме update/make_project: не шаблон повтора, если не сказано иное. */
    const taskArg = (allowTemplate: boolean) => {
      if (!has('task')) { err('task: нужен id задачи'); return undefined; }
      const t = lookup(o.task, 'task', 'task');
      if (t && t.is_template && !allowTemplate) { err(`${q(t.title)} — шаблон повтора: отметки ставятся копиям, правило меняется через set_repeat`); return undefined; }
      return t;
    };

    switch (name) {
      case 'create_task': {
        const f = taskFields();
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
          repeat_template_id: null, repeat_date: null, is_template: false, is_habit: false,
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
        if (row.notes) parts.push('с заметкой');
        lines.push(parts.join(' · '));
        break;
      }

      case 'update_task': {
        if (!has('task')) { err('task: нужен id задачи'); break; }
        const t = lookup(o.task, 'task', 'task');
        if (t?.is_template) err(`${q(t.title)} — шаблон повтора: его меняет set_repeat`);
        const f = taskFields();
        if (!Object.keys(f).length && !opErrors.length) err('нечего менять: укажите хотя бы одно поле');
        if (opErrors.length || !t) break;
        const changes: Record<string, unknown> = { ...f };
        if ('when_date' in f && f.when_date !== t.when_date) changes.when_set_at = f.when_date ? now : null;
        update('tasks', t.id, changes);
        if (has('estimate')) estimated.add(t.id);
        if (f.when_date) touchedDays.add(f.when_date);
        if (t.when_date) touchedDays.add(t.when_date);
        const parts: string[] = [];
        if (f.title !== undefined && f.title !== t.title) parts.push(`название → ${q(f.title)}`);
        if (f.notes !== undefined) parts.push(f.notes ? 'заметка заменена' : 'заметка очищена');
        if ('when' in o && f.when_date !== undefined) parts.push(`когда → ${whenText(f as Task, today)}`);
        if ('estimate_min' in f) parts.push(`оценка → ${f.estimate_min === null ? 'без оценки' : fmtMin(f.estimate_min!)}`);
        if ('project_id' in f) parts.push(`место → ${placeText(f as Task)}`);
        if ('skill_id' in f) parts.push('навык → ' + skillText(f as Task, ('project_id' in f ? f.project_id : t.project_id) ?? null).replace(/^навык: /, ''));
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
          status: 'open', completed_at: null, logged_at: null, sort_order: endOfProjects(area), deleted_at: null,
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
          status: 'open', completed_at: null, logged_at: null, sort_order: endOfProjects(area), deleted_at: null,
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
        if (!Object.keys(f).length && !opErrors.length) err('нечего менять: укажите хотя бы одно поле');
        if (opErrors.length || !p) break;
        const changes: Record<string, unknown> = { ...f };
        // Перенос в другую область — в конец её проектов.
        if ('area_id' in f && f.area_id !== p.area_id) changes.sort_order = endOfProjects(f.area_id ?? null);
        update('projects', p.id, changes);
        const parts: string[] = [];
        if (f.name !== undefined && f.name !== p.name) parts.push(`название → ${q(f.name)}`);
        if ('area_id' in f) parts.push(`область → ${f.area_id ? q(areaName(f.area_id)) : 'без области'}`);
        if (f.notes !== undefined) parts.push(f.notes ? 'заметка заменена' : 'заметка очищена');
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
        const kinds: RepeatKind[] = ['after_completion', 'daily', 'weekly', 'monthly'];
        const kind = o.kind as RepeatKind;
        if (!kinds.includes(kind)) err(`kind: одно из ${kinds.join(', ')}`);
        let every = 1;
        if (has('every')) {
          if (typeof o.every === 'number' && Number.isInteger(o.every) && o.every >= 1 && o.every <= REPEAT_EVERY_MAX) every = o.every;
          else err(`every: целое от 1 до ${REPEAT_EVERY_MAX}`);
        }
        let unit: RepeatUnit | null = null;
        if (kind === 'after_completion') {
          unit = (has('unit') ? o.unit : 'day') as RepeatUnit;
          if (!['day', 'week', 'month'].includes(unit)) err('unit: day, week или month');
        } else if (has('unit')) err('unit — только для after_completion');
        let weekdays: number[] | null = null;
        if (kind === 'weekly') {
          const w = o.weekdays;
          if (!Array.isArray(w) || !w.length || w.some((x) => !Number.isInteger(x) || x < 1 || x > 7)) err('weekdays: непустой список чисел 1–7 (1 = пн … 7 = вс)');
          else weekdays = [...new Set(w as number[])].sort();
        } else if (has('weekdays')) err('weekdays — только для weekly');
        let monthDay: number | null = null;
        if (kind === 'monthly') {
          if (typeof o.month_day === 'number' && Number.isInteger(o.month_day) && o.month_day >= 1 && o.month_day <= 31) monthDay = o.month_day;
          else err('month_day: число месяца 1–31');
        } else if (has('month_day')) err('month_day — только для monthly');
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
        lines.push(`Повторять ${q(t.title)}: ${describe({ kind, every, unit, weekdays, month_day: monthDay })} · ${extra.join(' · ')}`);
        break;
      }

      case 'stop_repeat': {
        const t = has('task') ? lookup(o.task, 'task', 'task') : (err('task: нужен id задачи'), undefined);
        if (t && !t.is_template && !st.rules.some((r) => r.task_id === t.id)) err(`у задачи ${q(t.title)} нет повтора`);
        if (opErrors.length || !t) break;
        effects.push(() => {
          writes.push({ op: n, kind: 'rpc', fn: 'stop_repeat', args: { p_task: t.id } });
          st.rules = st.rules.filter((r) => r.task_id !== t.id);
          Object.assign(t, { is_template: false, is_habit: false });
        });
        lines.push(`Остановить повтор ${q(t.title)} · шаблон станет обычной задачей без срока, уже созданные копии останутся`);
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
    preview.push(...lines);
  }

  if (errors.length) return { ok: false, errors: errors.sort((a, b) => a.op - b.op) };

  // ── Предупреждения ──
  for (const id of estimated) {
    const t = st.tasks.find((x) => x.id === id);
    if (t && !t.deleted_at && t.estimate_min !== null && t.estimate_min > LONG_TASK_MIN) {
      warnings.push(`Задача ${q(t.title)} — ${fmtMin(t.estimate_min)}, длиннее ${fmtMin(LONG_TASK_MIN)}`);
    }
  }
  warnings.push(...limitWarnings(before, st, [...touchedDays], today));

  return {
    ok: true,
    preview: preview.map((l, k) => `${k + 1}. ${l}`),
    warnings,
    writes,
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
  Object.assign(t, { is_template: true, is_habit: a.p_habit, when_date: null, someday: false, status: 'open', completed_at: null, logged_at: null });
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
    st.tasks.push({ ...t, id: `copy:${taskId}:${nd}`, is_template: false, when_date: nd, someday: false, status: 'open',
      completed_at: null, logged_at: null, deadline: null, repeat_template_id: taskId, repeat_date: nd, is_habit: a.p_habit,
      created_at: now, when_set_at: now, new_seen_at: now });
    created = nd;
  }
  let next: string | null = rule.kind === 'after_completion' ? null : repeatNext(rule.kind, rule.every, rule.weekdays, rule.month_day, rule.anchor_date, nd);
  if (next && rule.end_date && next > rule.end_date) next = null;
  rule.next_date = next;
  return created;
}
