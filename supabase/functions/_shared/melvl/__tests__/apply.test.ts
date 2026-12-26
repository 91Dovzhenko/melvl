// melvl_apply без сети (30_ТЗ, 2.3; п. 6 е, ж, к, л, м). Выдуманные данные, сегодня — пн 30 нояб. 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planBatch, type Plan, type Write } from '../apply.ts';
import type { Snapshot } from '../types.ts';
import { area, ids, NOW, project, skill, snapshot, task, TODAY } from './fixtures.ts';

const plan = (snap: Snapshot, ops: unknown[]) => planBatch(snap, ops, { now: NOW, newId: ids() });
const okPlan = (p: Plan) => {
  assert.ok(p.ok, p.ok ? '' : JSON.stringify(p.errors, null, 1));
  return p as Extract<Plan, { ok: true }>;
};
const errPlan = (p: Plan) => {
  assert.equal(p.ok, false, 'ожидалась ошибка');
  return p as Extract<Plan, { ok: false }>;
};
const inserts = (w: Write[], table: string) => w.filter((x) => x.kind === 'insert' && x.table === table) as Extract<Write, { kind: 'insert' }>[];
const updates = (w: Write[]) => w.filter((x) => x.kind === 'update') as Extract<Write, { kind: 'update' }>[];

const family = area('a-fam', 'Семья');
const work = area('a-work', 'Работа', { sort_order: 2 });
const montage = skill('s-mont', 'Монтаж');
const base = () => snapshot({
  areas: [family, work],
  projects: [project('p-house', 'Дача', { area_id: 'a-fam', sort_order: 3, default_skill_id: 's-mont' })],
  tasks: [
    task('t-cam', 'Выбрать камеру бабушке', { area_id: 'a-fam', estimate_min: 120, sort_order: 5 }),
    task('t-in1', 'Купить батарейки', { sort_order: 10, today_order: 40 }),
  ],
  skills: [montage],
});

test('е) make_project + 6 задач по 0:30 на 1–3 дек.: проект в «Семье», задача удалена мягко, порядок по операциям, предпросмотр 7 строк', () => {
  const days = ['2026-12-01', '2026-12-01', '2026-12-02', '2026-12-02', '2026-12-03', '2026-12-03'];
  const ops = [
    { op: 'make_project', task: 't-cam', name: 'Камера для бабушки', ref: 'p1' },
    ...days.map((d, i) => ({ op: 'create_task', title: `Шаг ${i + 1}`, project: 'p1', when: d, estimate: '0:30' })),
  ];
  const p = okPlan(plan(base(), ops));
  const projects = inserts(p.writes, 'projects');
  assert.equal(projects.length, 1);
  assert.equal(projects[0].row.area_id, 'a-fam');
  assert.equal(projects[0].row.name, 'Камера для бабушки');
  assert.equal(projects[0].row.notes, '');
  const pid = projects[0].row.id;
  assert.equal(p.refs.p1, pid);
  // Исходная задача — мягко удалена.
  const del = updates(p.writes).find((u) => u.id === 't-cam');
  assert.ok(del && typeof del.changes.deleted_at === 'string');
  assert.deepEqual(Object.keys(del.changes), ['deleted_at']);
  // 6 задач в проекте, по порядку операций, sort_order растёт.
  const tasks = inserts(p.writes, 'tasks');
  assert.equal(tasks.length, 6);
  assert.deepEqual(tasks.map((t) => t.row.title), ['Шаг 1', 'Шаг 2', 'Шаг 3', 'Шаг 4', 'Шаг 5', 'Шаг 6']);
  assert.ok(tasks.every((t) => t.row.project_id === pid && t.row.area_id === null && t.row.estimate_min === 30));
  const so = tasks.map((t) => t.row.sort_order as number);
  assert.ok(so.every((v, i) => i === 0 || v > so[i - 1]), `sort_order по возрастанию: ${so}`);
  assert.deepEqual(tasks.map((t) => t.row.when_date), days);
  assert.equal(p.preview.length, 7);
  assert.match(p.preview[0], /^1\. Сделать проектом задачу „Выбрать камеру бабушке“: проект „Камера для бабушки“ в области „Семья“/);
  assert.equal(p.preview[1], '2. Задача „Шаг 1“ → „Камера для бабушки“ · завтра · 0:30');
  assert.equal(p.preview[3], '4. Задача „Шаг 3“ → „Камера для бабушки“ · ср 2 дек. · 0:30');
});

test('Проект в конце своей области; make_project без области у задачи проекта — область проекта', () => {
  const p = okPlan(plan(base(), [{ op: 'create_project', name: 'Новый', area: 'a-fam' }]));
  assert.equal(inserts(p.writes, 'projects')[0].row.sort_order, 4);
  const s = base();
  s.tasks.push(task('t-dacha', 'Забор', { project_id: 'p-house' }));
  const m = okPlan(plan(s, [{ op: 'make_project', task: 't-dacha' }]));
  assert.equal(inserts(m.writes, 'projects')[0].row.area_id, 'a-fam');
  assert.equal(inserts(m.writes, 'projects')[0].row.name, 'Забор');
});

test('ж) ref «p2» до объявления → ошибка с номером операции, записей нет', () => {
  const p = errPlan(plan(base(), [
    { op: 'create_task', title: 'Рано', project: 'p2' },
    { op: 'create_project', name: 'Проект', ref: 'p2' },
  ]));
  assert.equal(p.errors.length, 1);
  assert.equal(p.errors[0].op, 1);
  assert.match(p.errors[0].message, /до объявления/);
  assert.ok(!('writes' in p));
});

test('Неизвестный проект (критерий 15) → ошибка, ничего не пишется, даже если остальные операции верны', () => {
  const p = errPlan(plan(base(), [
    { op: 'create_task', title: 'Нормальная' },
    { op: 'create_task', title: 'В никуда', project: '00000000-0000-0000-0000-000000000000' },
  ]));
  assert.deepEqual(p.errors.map((e) => e.op), [2]);
  assert.match(p.errors[0].message, /проект не найден/);
});

test('Проверки пакета: повторяющийся ref, project и area вместе, пустое название, неизвестная операция и поле, удалённое', () => {
  const s = base();
  s.tasks.push(task('t-del', 'Старая', { deleted_at: '2026-11-20T10:00:00Z' }));
  const p = errPlan(plan(s, [
    { op: 'create_project', name: 'А', ref: 'x' },
    { op: 'create_project', name: 'Б', ref: 'x' },
    { op: 'create_task', title: 'Т', project: 'p-house', area: 'a-fam' },
    { op: 'create_task', title: '   ' },
    { op: 'fly' },
    { op: 'create_task', title: 'Т', estimat: '0:30' },
    { op: 'update_task', task: 't-del', title: 'Новая' },
    { op: 'create_task', title: 'Т', when: '31.12' },
    { op: 'create_task', title: 'Т', estimate: '25:00' },
    { op: 'update_area', area: 'a-fam', daily_limit: '0:00' },
    { op: 'create_task', title: 'Т', skill: 'нет-такого' },
    { op: 'create_task', title: 'Т', ref: 'y' },
    { op: 'update_task', task: 'y', estimate: 30 },
  ]));
  const by = (n: number) => p.errors.filter((e) => e.op === n).map((e) => e.message).join(' | ');
  assert.match(by(2), /уже объявлен в операции №1/);
  assert.match(by(3), /одновременно project и area/);
  assert.match(by(4), /пустое название/);
  assert.match(by(5), /неизвестная операция/);
  assert.match(by(6), /неизвестное поле «estimat»/);
  assert.match(by(7), /удалена/);
  assert.match(by(8), /не по формату/);
  assert.match(by(9), /вне диапазона/);
  assert.match(by(10), /0:01–24:00/);
  assert.match(by(11), /Навык не найден/);
  assert.equal(by(12), '');
  assert.equal(by(13), '');
});

test('Операция над задачей, удалённой раньше в этом же пакете, — ошибка; ref на операцию с ошибкой — ошибка', () => {
  const p = errPlan(plan(base(), [
    { op: 'delete_task', task: 't-in1' },
    { op: 'update_task', task: 't-in1', title: 'Х' },
    { op: 'create_project', name: '', ref: 'bad' },
    { op: 'create_task', title: 'В плохой', project: 'bad' },
  ]));
  assert.match(p.errors.find((e) => e.op === 2)!.message, /удалена/);
  assert.match(p.errors.find((e) => e.op === 4)!.message, /операцию №3 с ошибкой/);
});

test('update_task по шаблону повтора — ошибка; ref задачи вместо проекта — ошибка', () => {
  const s = base();
  s.tasks.push(task('t-tpl', 'Стакан воды', { is_template: true }));
  const p = errPlan(plan(s, [
    { op: 'update_task', task: 't-tpl', title: 'Два стакана' },
    { op: 'create_task', title: 'Т', ref: 't1' },
    { op: 'create_task', title: 'Т2', project: 't1' },
  ]));
  assert.match(p.errors.find((e) => e.op === 1)!.message, /шаблон повтора/);
  assert.match(p.errors.find((e) => e.op === 3)!.message, /это задачу, а нужен проект/);
});

test('м) create_task без места → «Входящие»: project_id и area_id пустые, в конец; new_seen_at не ставится', () => {
  const p = okPlan(plan(base(), [{ op: 'create_task', title: 'Позвонить маме', when: 'today', estimate: 15 }]));
  const r = inserts(p.writes, 'tasks')[0].row;
  assert.equal(r.project_id, null);
  assert.equal(r.area_id, null);
  assert.equal(r.sort_order, 11);      // после «Купить батарейки» (10)
  assert.equal(r.today_order, 41);     // в конец «Сегодня»
  assert.equal(r.new_seen_at, null);
  assert.equal(r.when_date, TODAY);
  assert.equal(r.when_set_at, NOW.toISOString());
  assert.ok(!('created_at' in r));
  assert.equal(p.preview[0], '1. Задача „Позвонить маме“ → Входящие · сегодня · 0:15');
});

test('л) complete_task: режим «Сразу» — completed_at и logged_at; «Вручную» — только completed_at', () => {
  const now = NOW.toISOString();
  const imm = okPlan(plan({ ...base(), log_mode: 'immediately' }, [{ op: 'complete_task', task: 't-in1' }]));
  assert.deepEqual(updates(imm.writes)[0].changes, { status: 'completed', completed_at: now, logged_at: now });
  assert.match(imm.preview[0], /сразу в Журнал/);
  const man = okPlan(plan(base(), [{ op: 'complete_task', task: 't-in1' }]));
  assert.deepEqual(updates(man.writes)[0].changes, { status: 'completed', completed_at: now });
});

test('Отмена, возврат в работу (и из Журнала), повторная отметка — ошибка', () => {
  const s = base();
  s.tasks.push(task('t-done', 'Сдано', { status: 'completed', completed_at: '2026-11-29T10:00:00Z', logged_at: '2026-11-29T10:00:00Z' }));
  const p = okPlan(plan(s, [{ op: 'cancel_task', task: 't-in1' }, { op: 'reopen_task', task: 't-done' }]));
  assert.deepEqual(updates(p.writes)[0].changes, { status: 'canceled', completed_at: NOW.toISOString() });
  assert.deepEqual(updates(p.writes)[1].changes, { status: 'open', completed_at: null, logged_at: null });
  assert.match(p.preview[1], /из Журнала/);
  const e = errPlan(plan(s, [{ op: 'complete_task', task: 't-done' }]));
  assert.match(e.errors[0].message, /уже выполнена/);
});

test('update_task: поля, перенос в проект (area_id пустой) и во «Входящие», навык свой / из проекта / без навыка', () => {
  const s = base();
  s.tasks.push(task('t-x', 'Черновик', { area_id: 'a-work', when_date: '2026-11-28', when_set_at: '2026-11-20T10:00:00Z' }));
  const p = okPlan(plan(s, [
    { op: 'update_task', task: 't-x', title: 'Чистовик', notes: 'текст', when: 'tomorrow', estimate: '0:45', skill: 's-mont', project: 'p-house' },
    { op: 'update_task', task: 't-x', skill: 'project' },
    { op: 'update_task', task: 't-x', skill: 'none', inbox: true },
  ]));
  const u = updates(p.writes);
  assert.deepEqual(u[0].changes, {
    title: 'Чистовик', notes: 'текст', when_date: '2026-12-01', when_evening: false, someday: false, estimate_min: 45,
    skill_id: 's-mont', no_skill: false, project_id: 'p-house', area_id: null, when_set_at: NOW.toISOString(),
  });
  assert.deepEqual(u[1].changes, { skill_id: null, no_skill: false });
  assert.deepEqual(u[2].changes, { skill_id: null, no_skill: true, project_id: null, area_id: null });
  assert.match(p.preview[0], /название → „Чистовик“ · заметка \(была пустая\): „текст“ · когда → завтра · оценка → 0:45 · место → „Дача“ · навык → Монтаж/);
  assert.match(p.preview[1], /навык → из проекта \(Монтаж\)/);
  assert.match(p.preview[2], /место → Входящие · навык → без навыка/);
  assert.ok(p.warnings.some((w) => /„Чистовик“ — 0:45, длиннее 0:30/.test(w)));
});

test('Перенос сроков пачкой: when_set_at меняется только при смене даты', () => {
  const s = base();
  s.tasks.push(task('t-y', 'Уже завтра', { when_date: '2026-12-01', when_set_at: '2026-11-20T10:00:00Z' }));
  const p = okPlan(plan(s, [{ op: 'update_task', task: 't-y', when: 'tomorrow' }]));
  assert.ok(!('when_set_at' in updates(p.writes)[0].changes));
  const q = okPlan(plan(s, [{ op: 'update_task', task: 't-y', when: null }]));
  assert.equal(updates(q.writes)[0].changes.when_set_at, null);
});

test('к) лимит проекта 2:00, на сегодня 1:30 + 1:00 → предупреждение; ровно 2:00 — без предупреждения', () => {
  const s = base();
  s.projects.push(project('p-lim', 'Отчёт', { daily_limit_min: 120 }));
  s.tasks.push(task('t-l1', 'Часть 1', { project_id: 'p-lim', when_date: TODAY, estimate_min: 90 }));
  const over = okPlan(plan(s, [{ op: 'create_task', title: 'Часть 2', project: 'p-lim', when: 'today', estimate: '1:00' }]));
  assert.ok(over.warnings.some((w) => w === 'Перебор лимита: проект „Отчёт“ на сегодня — 2:30 при лимите 2:00'), over.warnings.join('\n'));
  const exact = okPlan(plan(s, [{ op: 'create_task', title: 'Часть 2', project: 'p-lim', when: 'today', estimate: '0:30' }]));
  assert.ok(!exact.warnings.some((w) => /Перебор/.test(w)), exact.warnings.join('\n'));
});

test('Лимит области и дни после «завтра»; уже был перебор и пакет его не трогал — молчим', () => {
  const s = base();
  s.areas[1] = area('a-work', 'Работа', { daily_limit_min: 60, sort_order: 2 });
  s.tasks.push(task('t-w', 'Старый перебор', { area_id: 'a-work', when_date: TODAY, estimate_min: 120 }));
  const p = okPlan(plan(s, [{ op: 'create_task', title: 'Через неделю', area: 'a-work', when: '2026-12-07', estimate: '1:30' }]));
  assert.deepEqual(p.warnings.filter((w) => /Перебор/.test(w)), ['Перебор лимита: область „Работа“ на пн 7 дек. — 1:30 при лимите 1:00']);
});

test('Проект со свойствами: навык по умолчанию, квест с оценкой, лимит; область и обновление', () => {
  const p = okPlan(plan(base(), [
    { op: 'create_area', name: 'Здоровье', daily_limit: '1:00', ref: 'a1' },
    { op: 'create_project', name: 'Бег', area: 'a1', default_skill: 's-mont', is_quest: true, quest_estimate: '10:00', daily_limit: '0:45', ref: 'pr' },
    { op: 'update_project', project: 'pr', area: null, daily_limit: null },
    { op: 'update_area', area: 'a-fam', name: 'Семья и дом' },
  ]));
  const a = inserts(p.writes, 'areas')[0].row;
  assert.deepEqual(a, { id: 'new-1', name: 'Здоровье', sort_order: 3, deleted_at: null, daily_limit_min: 60 });
  const pr = inserts(p.writes, 'projects')[0].row;
  assert.equal(pr.area_id, 'new-1');
  assert.equal(pr.default_skill_id, 's-mont');
  assert.equal(pr.is_quest, true);
  assert.equal(pr.quest_estimate_min, 600);
  assert.equal(pr.daily_limit_min, 45);
  const up = updates(p.writes);
  assert.deepEqual(up[0].changes, { area_id: null, daily_limit_min: null, sort_order: 1 });
  assert.equal(p.preview[1], '2. Создать проект „Бег“ в области „Здоровье“ · навык по умолчанию: Монтаж · квест, оценка 10:00 · лимит в день 0:45');
  assert.equal(p.preview[2], '3. Изменить проект „Бег“: область → без области · без дневного лимита');
  const q = errPlan(plan(base(), [{ op: 'create_project', name: 'Х', quest_estimate: '1:00' }]));
  assert.match(q.errors[0].message, /is_quest: true/);
});

test('Пример из ТЗ: проект без навыка по умолчанию — «навык по умолчанию: без навыка»', () => {
  const p = okPlan(plan(base(), [{ op: 'create_project', name: 'Камера для бабушки', area: 'a-fam', default_skill: null }]));
  assert.equal(p.preview[0], '1. Создать проект „Камера для бабушки“ в области „Семья“ · навык по умолчанию: без навыка');
});

test('Повтор «каждый день, привычка» на задаче из этого же пакета: RPC с теми же параметрами, что у приложения', () => {
  const p = okPlan(plan(base(), [
    { op: 'create_task', title: 'Стакан воды', estimate: 5, ref: 'w' },
    { op: 'set_repeat', task: 'w', kind: 'daily', habit: true },
  ]));
  const rpc = p.writes.find((w) => w.kind === 'rpc')!;
  assert.deepEqual(rpc, {
    op: 2, kind: 'rpc', fn: 'set_repeat', mark_seen: true,
    args: { p_task: 'new-1', p_kind: 'daily', p_every: 1, p_unit: null, p_weekdays: null, p_month_day: null,
      p_start: TODAY, p_end: null, p_today: TODAY, p_habit: true },
  });
  assert.equal(p.preview[1], '2. Повторять „Стакан воды“: Каждый день · с сегодня (30 нояб.) · привычка · копия на сегодня появится сразу');
});

test('Повтор: еженедельный по пт, после выполнения; проверки параметров; остановка', () => {
  const s = base();
  s.tasks.push(task('t-tpl', 'Отчёт', { is_template: true }));
  s.rules.push({ task_id: 't-tpl', kind: 'daily', every: 1, unit: null, weekdays: null, month_day: null, anchor_date: TODAY, next_date: '2026-12-01', end_date: null, is_habit: false });
  const p = okPlan(plan(s, [
    { op: 'set_repeat', task: 't-in1', kind: 'weekly', weekdays: [5, 1, 5], end: '2026-12-31' },
    { op: 'set_repeat', task: 't-cam', kind: 'after_completion', every: 2, unit: 'week' },
    { op: 'stop_repeat', task: 't-tpl' },
  ]));
  const [w, a, stop] = p.writes;
  assert.ok(w.kind === 'rpc' && w.fn === 'set_repeat');
  assert.deepEqual(w.kind === 'rpc' && w.fn === 'set_repeat' && [w.args.p_weekdays, w.args.p_end], [[1, 5], '2026-12-31']);
  assert.deepEqual(a.kind === 'rpc' && a.fn === 'set_repeat' && [a.args.p_unit, a.args.p_every], ['week', 2]);
  assert.deepEqual(stop, { op: 3, kind: 'rpc', fn: 'stop_repeat', args: { p_task: 't-tpl' } });
  assert.match(p.preview[0], /Каждую неделю: пн, пт · с сегодня \(30 нояб\.\) · до 31 дек\. · копия на сегодня появится сразу/);
  assert.match(p.preview[1], /Через 2 недели после выполнения/);
  const e = errPlan(plan(s, [
    { op: 'set_repeat', task: 't-in1', kind: 'weekly' },
    { op: 'set_repeat', task: 't-in1', kind: 'hourly' },
    { op: 'stop_repeat', task: 't-in1' },
    { op: 'set_repeat', task: 't-in1', kind: 'daily', start: '2026-12-10', end: '2026-12-01' },
  ]));
  assert.deepEqual([...new Set(e.errors.map((x) => x.op))], [1, 2, 3, 4]);
});

test('Повтор с копией на сегодня учитывается в лимите проекта', () => {
  const s = base();
  s.projects.push(project('p-lim', 'Спорт', { daily_limit_min: 30 }));
  s.tasks.push(task('t-run', 'Пробежка', { project_id: 'p-lim', estimate_min: 40 }));
  const p = okPlan(plan(s, [{ op: 'set_repeat', task: 't-run', kind: 'daily' }]));
  assert.ok(p.warnings.some((w) => /проект „Спорт“ на сегодня — 0:40/.test(w)), p.warnings.join('\n'));
});

test('move_to_logbook: выполненные задачи и завершённые проекты с их закрытыми задачами; отменённые сами не идут', () => {
  const s = base();
  s.projects.push(project('p-done', 'Готово', { status: 'completed', completed_at: '2026-11-29T10:00:00Z' }));
  s.tasks.push(
    task('t-c1', 'Сделано', { status: 'completed', completed_at: '2026-11-30T08:00:00Z' }),
    task('t-c2', 'Отменено', { status: 'canceled', completed_at: '2026-11-30T08:00:00Z' }),
    task('t-c3', 'Отменено в проекте', { project_id: 'p-done', status: 'canceled', completed_at: '2026-11-29T08:00:00Z' }),
    task('t-c4', 'Уже в Журнале', { status: 'completed', completed_at: '2026-11-20T08:00:00Z', logged_at: '2026-11-20T09:00:00Z' }),
  );
  const p = okPlan(plan(s, [{ op: 'move_to_logbook' }]));
  assert.deepEqual(updates(p.writes).map((u) => u.id).sort(), ['p-done', 't-c1', 't-c3']);
  assert.ok(updates(p.writes).every((u) => u.changes.logged_at === NOW.toISOString()));
  assert.equal(p.preview[0], '1. Перенести в Журнал: 1 задачу и 1 проект');
  const empty = okPlan(plan(base(), [{ op: 'move_to_logbook' }]));
  assert.deepEqual(empty.writes, []);
  assert.ok(empty.warnings.includes('Нечего переносить в Журнал'));
});

test('delete_task: мягко; шаблон — тоже мягко, с пометкой в предпросмотре', () => {
  const s = base();
  s.tasks.push(task('t-tpl', 'Стакан воды', { is_template: true }));
  const p = okPlan(plan(s, [{ op: 'delete_task', task: 't-in1' }, { op: 'delete_task', task: 't-tpl' }]));
  assert.deepEqual(updates(p.writes).map((u) => [u.id, Object.keys(u.changes)]), [['t-in1', ['deleted_at']], ['t-tpl', ['deleted_at']]]);
  assert.match(p.preview[1], /шаблон повтора: новые копии больше не появятся/);
});

test('Планировщик не меняет снимок и ничего не пишет сам (dry_run и проверка — одна функция без сети)', () => {
  const s = base();
  const copy = JSON.stringify(s);
  okPlan(plan(s, [{ op: 'make_project', task: 't-cam', ref: 'p' }, { op: 'create_task', title: 'Т', project: 'p' }, { op: 'complete_task', task: 't-in1' }]));
  assert.equal(JSON.stringify(s), copy);
});

test('Пустой пакет и не список — ошибка', () => {
  assert.equal(planBatch(base(), [], { now: NOW }).ok, false);
  assert.equal(planBatch(base(), { op: 'create_task' }, { now: NOW }).ok, false);
});
