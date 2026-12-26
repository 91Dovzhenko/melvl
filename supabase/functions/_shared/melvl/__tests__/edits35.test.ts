// 35_ТЗ, раздел 7: заметки, update_repeat, завершение проектов. Выдуманные данные, сегодня — пн 30 нояб. 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planBatch, type Plan, type SetRepeatArgs, type Write } from '../apply.ts';
import { applyNotesEdit, lostLines, notesVersion, parseNotesEdit } from '../notes.ts';
import { listRepeats, listTasks, overview } from '../read.ts';
import { resumeDate, upcoming } from '../repeat.ts';
import type { RepeatRule, Snapshot, Task } from '../types.ts';
import { area, at, ids, NOW, project, skill, snapshot, task, TODAY } from './fixtures.ts';

const plan = (snap: Snapshot, ...ops: unknown[]) => planBatch(snap, ops, { now: NOW, newId: ids() });
const okPlan = (p: Plan) => { assert.ok(p.ok, p.ok ? '' : JSON.stringify(p.errors, null, 1)); return p as Extract<Plan, { ok: true }>; };
const errText = (p: Plan) => { assert.equal(p.ok, false, 'ожидалась ошибка'); return (p as Extract<Plan, { ok: false }>).errors.map((e) => e.message).join(' | '); };
const updates = (w: Write[]) => w.filter((x) => x.kind === 'update') as Extract<Write, { kind: 'update' }>[];
const rpcArgs = (w: Write[]) => w.flatMap((x) => (x.kind === 'rpc' && x.fn === 'set_repeat' ? [x.args] : [])) as SetRepeatArgs[];
const edit = (text: string, o: Record<string, unknown>) => {
  const e = parseNotesEdit(o);
  if (!e.ok) return e.error;
  const r = applyNotesEdit(text, e.value!);
  return r.ok ? r.value : r.error;
};

// ───────────── Заметки ─────────────

test('а) дописать в конец и в начало — с новой строки; пустая заметка — без лишнего переноса', () => {
  assert.equal(edit('А\nБ', { notes_append: 'В' }), 'А\nБ\nВ');
  assert.equal(edit('А\nБ', { notes_prepend: 'В' }), 'В\nА\nБ');
  assert.equal(edit('', { notes_append: 'В' }), 'В');
  assert.equal(edit('', { notes_prepend: 'В' }), 'В');
  assert.equal(edit('  А  \n\n', { notes_append: 'В' }), '  А  \n\nВ');
  assert.equal(edit('x1', { notes_append: 'К', notes_prepend: 'Н', notes_replace: [{ find: 'x1', replace: 'Н К' }] }), 'Н\nН К\nК');
});

test('б) заменить кусок: ровно одно место, иначе ошибка; пустая замена удаляет', () => {
  const t = 'план: 1, план: 2';
  assert.match(edit(t, { notes_replace: [{ find: 'план', replace: 'х' }] }), /встречается 2 раза/);
  assert.equal(edit(t, { notes_replace: [{ find: '1', replace: '3' }] }), 'план: 3, план: 2');
  assert.match(edit(t, { notes_replace: [{ find: 'нет', replace: '' }] }), /не найден/);
  assert.equal(edit(t, { notes_replace: [{ find: ', план: 2', replace: '' }] }), 'план: 1');
  assert.equal(edit('цена', { notes_replace: [{ find: 'цена', replace: '$& $1' }] }), '$& $1');
  assert.match(edit('ааа', { notes_replace: [{ find: 'аа', replace: 'б' }] }), /встречается 2 раза/);
  assert.match(edit(t, { notes: 'х', notes_append: 'у' }), /нельзя вместе/);
  assert.match(edit(t, { notes_append: '' }), /непустая строка/);
});

const withNotes = (notes: string) => snapshot({
  projects: [project('p', 'Ремонт', { notes })], tasks: [task('t', 'Краска', { notes })],
});

test('в) замена целиком: без версии и со старой — ошибка; с верной — заменено, видны пропавшие строки', () => {
  const old = 'Стены\nПол\nПотолок';
  for (const target of [{ op: 'update_project', project: 'p' }, { op: 'update_task', task: 't' }]) {
    const s = withNotes(old);
    assert.match(errText(plan(s, { ...target, notes: 'Стены' })), /нужен notes_version/);
    assert.match(errText(plan(s, { ...target, notes: 'Стены', notes_version: notesVersion('Стены\nПол') })), /заметка изменилась, прочитайте заново/);
    const p = okPlan(plan(s, { ...target, notes: 'Стены\nОкна', notes_version: notesVersion(old) }));
    assert.equal(updates(p.writes)[0].changes.notes, 'Стены\nОкна');
    assert.equal(p.preview.length, 1);
    assert.match(p.preview[0], /было 17 симв\., станет 10; пропадут строки:\n {3}− Пол\n {3}− Потолок$/);
  }
  okPlan(plan(withNotes(''), { op: 'update_task', task: 't', notes: 'Новая' }));
  assert.deepEqual(lostLines('а\nа\n\nб', 'б\nа'), ['а']);
});

test('Версия сверяется со снимком, а не с прошлыми операциями пакета; правки в пакете складываются', () => {
  const p = okPlan(plan(withNotes('А'), { op: 'update_task', task: 't', notes_append: 'Б' }, { op: 'update_task', task: 't', notes_append: 'В' },
    { op: 'update_task', task: 't', notes: 'Г', notes_version: notesVersion('А') }));
  assert.deepEqual(updates(p.writes).map((u) => u.changes.notes), ['А\nБ', 'А\nБ\nВ', 'Г']);
  assert.match(p.preview[0], /в конец заметки: „Б“/);
});

test('д) заметка проекта 2 000 символов: view: project — целиком и для завершённого, обзор — 300 с пометкой', () => {
  const notes = 'ю'.repeat(1990) + 'конец текст'.slice(0, 10);
  const s = snapshot({
    areas: [area('a', 'Дом')], skills: [skill('s', 'Монтаж')],
    projects: [project('p', 'Большой', { notes, area_id: 'a', default_skill_id: 's', is_quest: true, quest_estimate_min: 600, daily_limit_min: 60 }),
      project('p2', 'Закрытый', { notes, status: 'completed', completed_at: at(TODAY), logged_at: at(TODAY) }), project('p3', 'Малый', { notes: 'коротко' })],
    tasks: [task('t', 'Было', { project_id: 'p2', status: 'completed', completed_at: at(TODAY), logged_at: at(TODAY) })],
  });
  const read = (id: string, include_done = false) => { const r = listTasks(s, { view: 'project', project_id: id, include_done }, TODAY); assert.ok(r.ok); return (r as any).data; };
  const full = read('p').project;
  assert.deepEqual(full, { id: 'p', name: 'Большой', status: 'в работе', notes, notes_version: notesVersion(notes), area: { id: 'a', name: 'Дом' },
    default_skill: { id: 's', name: 'Монтаж' }, quest: { estimate: '10:00' }, daily_limit: '1:00' });
  assert.equal(full.notes.length, 2000);
  assert.equal(read('p2', true).project.notes.length, 2000);
  assert.equal(read('p2', true).count, 1);
  const o = overview(s, TODAY).projects as any[];
  const big = o.find((x) => x.id === 'p'), small = o.find((x) => x.id === 'p3');
  assert.deepEqual([big.notes, big.notes_truncated, big.notes_length], [notes.slice(0, 300) + '…', true, 2000]);
  assert.ok(!('notes_truncated' in small));
});

// ───────────── Повторы ─────────────

const rule = (o: Partial<RepeatRule> = {}): RepeatRule => ({
  task_id: 'tpl', kind: 'weekly', every: 1, unit: null, weekdays: [3, 4, 5], month_day: null, anchor_date: '2026-11-02', next_date: '2026-12-09', end_date: null, is_habit: true, ...o,
});
const copy = (id: string, day: string, o: Partial<Task> = {}) => task(id, 'Созвон команды', { repeat_template_id: 'tpl', repeat_date: day, when_date: day, is_habit: true, ...o });
const repeats = (r: Partial<RepeatRule> = {}, copies: Task[] = []) => snapshot({
  tasks: [task('tpl', 'Созвон команды', { is_template: true, is_habit: true, estimate_min: 30 }), ...copies], rules: [rule(r)],
});
const up = (s: Snapshot, o: Record<string, unknown>) => plan(s, { op: 'update_repeat', task: 'tpl', ...o });

test('е) только оценка: RPC не вызван, правило, следующая дата и привычка не тронуты', () => {
  const p = okPlan(up(repeats(), { estimate: '0:20' }));
  assert.deepEqual(p.writes, [{ op: 1, kind: 'update', table: 'tasks', id: 'tpl', changes: { estimate_min: 20 } }]);
  // Те же значения — тоже не изменение.
  assert.deepEqual(okPlan(up(repeats(), { estimate: 30, weekdays: [5, 4, 3], habit: true, end: null })).writes, []);
});

test('ж) другие дни недели: следующая пн 7 дек., затем ср 9 дек.; привычка сохраняется; предпросмотр как в ТЗ', () => {
  const p = okPlan(up(repeats(), { weekdays: [1, 3] }));
  const [a] = rpcArgs(p.writes);
  assert.deepEqual(a, { p_task: 'tpl', p_kind: 'weekly', p_every: 1, p_unit: null, p_weekdays: [1, 3], p_month_day: null,
    p_start: '2026-12-07', p_end: null, p_today: TODAY, p_habit: true });
  assert.deepEqual(upcoming({ kind: a.p_kind, every: a.p_every, weekdays: a.p_weekdays, month_day: null, end_date: null }, a.p_start, 2), ['2026-12-07', '2026-12-09']);
  assert.equal(p.preview[0], '1. Изменить повтор „Созвон команды“: каждую неделю: ср, чт, пт → каждую неделю: пн, ср · следующий раз — пн 7 дек. · привычка сохраняется · открытых копий нет');
});

/** Две ближайшие даты после записи правила через RPC. */
const twoDates = (p: Plan) => {
  const [a] = rpcArgs(okPlan(p).writes);
  return upcoming({ kind: a.p_kind, every: a.p_every, weekdays: a.p_weekdays, month_day: a.p_month_day, end_date: a.p_end }, a.p_start, 2);
};

test('з) раз в 2 недели, пт → чт: следующая чт 3 дек., затем 17 дек.', () => {
  const p = up(repeats({ every: 2, weekdays: [5], next_date: '2026-12-04', anchor_date: '2026-11-20' }), { weekdays: [4] });
  assert.deepEqual(twoDates(p), ['2026-12-03', '2026-12-17']);
  assert.match(okPlan(p).preview[0], /следующий раз — чт 3 дек\./);
});

test('Смена дня не перескакивает период: месяц, раз в 2 месяца, отложенная неделя; день уже прошёл — следующий период', () => {
  const monthly = (day: number, next: string, every = 1) => repeats({ kind: 'monthly', every, weekdays: null, month_day: day, next_date: next, anchor_date: next });
  assert.deepEqual(twoDates(up(monthly(26, '2026-12-26'), { month_day: 20 })), ['2026-12-20', '2027-01-20']);
  assert.deepEqual(twoDates(up(monthly(15, '2026-12-15', 2), { month_day: 10 })), ['2026-12-10', '2027-02-10']);
  // Пауза до января сохраняется.
  assert.equal(twoDates(up(repeats({ weekdays: [3], next_date: '2027-01-13' }), { weekdays: [5] }))[0], '2027-01-15');
  // Не раньше завтра: пн этой недели (сегодня) уже не берётся, копия на сегодня не появляется.
  const now = okPlan(up(repeats({ weekdays: [5], next_date: '2026-12-04' }), { weekdays: [1] }));
  assert.equal(rpcArgs(now.writes)[0].p_start, '2026-12-01');
  assert.match(now.preview[0], /следующий раз — пн 7 дек\./);
  // Только every, смена типа и явный start — как раньше.
  assert.equal(rpcArgs(okPlan(up(repeats(), { every: 2 })).writes)[0].p_start, '2026-12-09');
  assert.equal(rpcArgs(okPlan(up(repeats(), { kind: 'monthly', month_day: 5 })).writes)[0].p_start, '2026-12-09');
  assert.equal(rpcArgs(okPlan(up(repeats(), { weekdays: [1], start: '2026-12-20' })).writes)[0].p_start, '2026-12-20');
});

test('и) «после выполнения» с открытой копией: правило пишется напрямую, next_date пустая, второй копии нет; start — ошибка', () => {
  const s = () => repeats({ kind: 'after_completion', every: 2, unit: 'day', weekdays: null, next_date: null }, [copy('c', TODAY)]);
  const p = okPlan(up(s(), { every: 3 }));
  assert.deepEqual(p.writes, [{ op: 1, kind: 'update', table: 'repeat_rules', id: 'tpl', changes: { every: 3 } }]);
  assert.match(p.preview[0], /через 2 дня после выполнения → через 3 дня после выполнения · следующий раз — после выполнения открытой копии/);
  assert.match(errText(up(s(), { every: 3, start: 'tomorrow' })), /есть открытая копия, следующая дата появится после её выполнения/);
  // 3.2 п. 5: уходим с «после выполнения» при открытой копии — с завтра.
  assert.equal(rpcArgs(okPlan(up(s(), { kind: 'daily', every: 1 })).writes)[0].p_start, '2026-12-01');
  const none = s(); none.tasks.pop();
  assert.equal(rpcArgs(okPlan(up(none, { kind: 'daily', every: 1 })).writes)[0].p_start, TODAY);
});

test('3.2 п. 4) тип меняется на «после выполнения» при открытой копии: ждём её, RPC не вызван', () => {
  const p = okPlan(up(repeats({}, [copy('c', TODAY)]), { kind: 'after_completion', every: 2 }));
  assert.deepEqual(rpcArgs(p.writes), []);
  assert.deepEqual(updates(p.writes), [{ op: 1, kind: 'update', table: 'repeat_rules', id: 'tpl',
    changes: { kind: 'after_completion', every: 2, unit: 'day', weekdays: null, next_date: null } }]);
});

test('3.2 п. 6) окончание: раньше следующей даты — новых копий не будет; продлили закончившееся — тот же ряд дат', () => {
  const cut = okPlan(up(repeats(), { end: '2026-12-05' }));
  assert.deepEqual(cut.writes, [{ op: 1, kind: 'update', table: 'repeat_rules', id: 'tpl', changes: { end_date: '2026-12-05', next_date: null } }]);
  assert.match(cut.preview[0], /окончание → 5 дек\. · новых копий не будет/);
  const far = okPlan(up(repeats(), { end: '2026-12-31' }));
  assert.deepEqual(updates(far.writes)[0].changes, { end_date: '2026-12-31' });
  // Каждый день, закончилось вчера; копии на сегодня нет — с сегодня, есть (даже выполненная) — с завтра.
  const daily = { kind: 'daily' as const, weekdays: null, next_date: null, end_date: '2026-11-29' };
  const today = okPlan(up(repeats(daily), { end: null }));
  assert.equal(rpcArgs(today.writes)[0].p_start, TODAY);
  assert.match(today.preview[0], /копия на сегодня появится сразу · следующий раз — завтра/);
  const done = copy('c', TODAY, { status: 'completed', completed_at: at(TODAY) });
  assert.equal(rpcArgs(okPlan(up(repeats(daily, [done]), { end: null })).writes)[0].p_start, '2026-12-01');
  // Раз в 2 недели по пт от 13 нояб.: 27 нояб., 11 дек. — ближайшая пятница 4 дек. попадает на «пустую» неделю.
  assert.equal(rpcArgs(okPlan(up(repeats({ every: 2, weekdays: [5], anchor_date: '2026-11-13', next_date: null, end_date: '2026-11-28' }), { end: null })).writes)[0].p_start, '2026-12-11');
  assert.equal(resumeDate(rule({ kind: 'daily', every: 3, anchor_date: '2026-11-20' }), TODAY, null), '2026-12-02');
  assert.equal(resumeDate(rule({ kind: 'after_completion', every: 1, unit: 'month' }), TODAY, '2026-11-15'), '2026-12-15');
  // Окончание сдвинули, но ряд всё равно за ним — просто новая дата окончания.
  const still = okPlan(up(repeats({ next_date: null, weekdays: [5], end_date: '2026-11-28' }), { end: '2026-12-02' }));
  assert.deepEqual(still.writes, [{ op: 1, kind: 'update', table: 'repeat_rules', id: 'tpl', changes: { end_date: '2026-12-02' } }]);
});

test('к) название: совпадавшая копия меняется, поправленная руками — нет; выполненная и дата не трогаются; open_copy: false', () => {
  const s = repeats({}, [copy('c1', '2026-11-27'), copy('c2', TODAY, { title: 'Созвон с Петей' }),
    copy('c3', '2026-11-26', { status: 'completed', completed_at: at('2026-11-26') })]);
  const p = okPlan(up(s, { title: 'Планёрка', evening: true }));
  assert.deepEqual(updates(p.writes).map((u) => [u.id, u.changes]), [
    ['tpl', { title: 'Планёрка', when_evening: true }], ['c1', { title: 'Планёрка', when_evening: true }], ['c2', { when_evening: true }]]);
  assert.match(p.preview[0], / · открытая копия на 27 нояб\. тоже меняется · открытая копия на 30 нояб\. тоже меняется, кроме названия: там своё$/);
  assert.match(okPlan(up(s, { title: 'Планёрка' })).preview[0], / · открытую копию на 30 нояб\. не трогаю: там своё название$/);
  assert.deepEqual(updates(okPlan(up(s, { title: 'Планёрка', open_copy: false })).writes).map((u) => u.id), ['tpl']);
  const n = okPlan(up(s, { notes_append: 'Повестка' }));
  assert.deepEqual(updates(n.writes).map((u) => [u.id, u.changes.notes, u.notes!.on_change]), [
    ['tpl', 'Повестка', 'reapply'], ['c1', 'Повестка', 'skip'], ['c2', 'Повестка', 'skip']]);
});

test('Привычка без смены расписания: правило, шаблон и открытые копии напрямую; с RPC и open_copy: false флажок копии возвращается', () => {
  const s = repeats({}, [copy('c', TODAY)]);
  const p = okPlan(up(s, { habit: false }));
  assert.deepEqual(updates(p.writes).map((u) => [u.table, u.id, u.changes]), [
    ['tasks', 'tpl', { is_habit: false }], ['tasks', 'c', { is_habit: false }], ['repeat_rules', 'tpl', { is_habit: false }]]);
  const r = okPlan(up(s, { habit: false, weekdays: [1], open_copy: false }));
  assert.deepEqual(r.writes.map((w) => w.kind), ['rpc', 'update']);
  assert.deepEqual(updates(r.writes)[0].changes, { is_habit: true });
});

test('л) название + start: today: шаблон меняется до RPC, созданная копия — уже с новым названием', () => {
  const p = okPlan(plan(repeats({ kind: 'daily', weekdays: null }), { op: 'update_repeat', task: 'tpl', title: 'Планёрка', start: 'today' }));
  assert.deepEqual(p.writes.map((w) => w.kind), ['update', 'rpc']);
  assert.equal(updates(p.writes)[0].changes.title, 'Планёрка');
  assert.match(p.preview[0], /копия на сегодня появится сразу/);
});

test('м) по id копии меняется шаблон; set_repeat на шаблоне и его копии — ошибка; when, прошлый start, обычная задача — ошибка', () => {
  const s = repeats({}, [copy('c', TODAY)]);
  s.tasks.push(task('t', 'Обычная'));
  const p = okPlan(plan(s, { op: 'update_repeat', task: 'c', estimate: 15 }));
  assert.equal(updates(p.writes)[0].id, 'tpl');
  assert.match(errText(plan(s, { op: 'set_repeat', task: 'tpl', kind: 'daily' })), /правило уже есть, меняйте через update_repeat/);
  assert.match(errText(plan(s, { op: 'set_repeat', task: 'c', kind: 'daily' })), /правило уже есть/);
  assert.match(errText(plan(s, { op: 'update_task', task: 'tpl', title: 'Х' })), /update_repeat/);
  assert.match(errText(up(s, { when: 'tomorrow' })), /следующую дату меняет start/);
  assert.match(errText(up(s, { start: '2026-11-29' })), /раньше сегодня/);
  assert.match(errText(up(s, { month_day: 5 })), /только для monthly/);
  assert.match(errText(up(s, {})), /нечего менять/);
  assert.match(errText(plan(s, { op: 'update_repeat', task: 't', title: 'Х' })), /нет повтора/);
  // Копия, которую создаст этот же пакет, ещё без id.
  assert.match(errText(plan(s, { op: 'set_repeat', task: 't', kind: 'daily' }, { op: 'update_repeat', task: 't', title: 'Х' })), /отдельным пакетом/);
});

test('melvl_list_repeats: заметка, версия, правило по полям, id открытых копий', () => {
  const s = repeats({}, [copy('c', TODAY)]);
  s.tasks[0].notes = 'Повестка';
  const r = listRepeats(s, TODAY).repeats[0];
  assert.deepEqual([r.notes, r.notes_version, r.evening, r.kind, r.every, r.unit, r.weekdays, r.month_day, r.open_copy_ids],
    ['Повестка', notesVersion('Повестка'), false, 'weekly', 1, null, [3, 4, 5], null, ['c']]);
});

// ───────────── Проекты ─────────────

const course = (log_mode: Snapshot['log_mode'] = 'manual') => snapshot({
  log_mode, projects: [project('p', 'Курс по монтажу')],
  tasks: [task('a', 'Урок 1', { project_id: 'p', estimate_min: 30 }), task('b', 'Урок 2', { project_id: 'p', estimate_min: 60 }),
    task('tpl', 'Практика', { project_id: 'p', is_template: true, estimate_min: 45 })],
  rules: [rule()],
});
const canceled = { status: 'canceled', completed_at: NOW.toISOString() };

test('н) без open_tasks — ошибка со списком; canceled — задачи и бывший шаблон отменены, повтор остановлен, проект последним', () => {
  assert.match(errText(plan(course(), { op: 'complete_project', project: 'p' })), /\(2\): „Урок 1“, „Урок 2“/);
  const p = okPlan(plan(course(), { op: 'complete_project', project: 'p', open_tasks: 'canceled' }));
  assert.deepEqual(p.writes.map((w) => (w.kind === 'update' ? [w.id, w.changes] : w.kind === 'rpc' ? [w.fn, w.args.p_task] : [])), [
    ['tpl', canceled], ['stop_repeat', 'tpl'], ['a', canceled], ['b', canceled], ['p', { status: 'completed', completed_at: NOW.toISOString() }]]);
  const empty = course(); empty.tasks = [];
  okPlan(plan(empty, { op: 'complete_project', project: 'p' }));
});

test('о) completed в режиме «сразу»: задачи и проект с logged_at, шаблон отменён; предпросмотр как в ТЗ', () => {
  const p = okPlan(plan(course('immediately'), { op: 'complete_project', project: 'p', open_tasks: 'completed' }));
  const done = { status: 'completed', completed_at: NOW.toISOString(), logged_at: NOW.toISOString() };
  assert.deepEqual(updates(p.writes).map((u) => u.changes), [canceled, done, done, done]);
  assert.match(p.preview[0], /^1\. Завершить проект „Курс по монтажу“ · отметить выполненными: „Урок 1“, „Урок 2“ \(1:30\) · остановить повтор „Практика“/);
});

test('р) завершить и вернуть: проект открыт, задачи остаются закрытыми; повторное завершение и возврат открытого — ошибка', () => {
  const p = okPlan(plan(course(), { op: 'complete_project', project: 'p', open_tasks: 'completed' }, { op: 'reopen_project', project: 'p' }));
  const last = p.writes.at(-1)!;
  assert.deepEqual(last, { op: 2, kind: 'update', table: 'projects', id: 'p', changes: { status: 'open', completed_at: null, logged_at: null } });
  assert.match(p.preview[1], /остаются как есть: 3 закрытые задачи/);
  assert.match(errText(plan(course(), { op: 'reopen_project', project: 'p' })), /и так в работе/);
  const s = course(); s.projects[0].status = 'completed';
  assert.match(errText(plan(s, { op: 'complete_project', project: 'p' })), /уже завершён/);
});
