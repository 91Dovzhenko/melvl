// Движение (34_ТЗ, раздел 3): смена цифр, всполох лимита, метка «моё действие», уход строк, токены. Данные выдуманные.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { changedAt, diffDigits } from '../digits.ts';
import { FlareLog, type FlareStore } from '../flare.ts';
import { MotionOrigin, LOCAL_WINDOW } from '../origin.ts';
import { dropExited, reconcile, type Entry } from '../presence.ts';
import { bezier } from '../ease.ts';
import { BEZIER, DUR, EASE, cssVar, rowExitMs } from '../tokens.ts';

// ───────── а) смена числа по знакам ─────────
test('Цифры · а) «9:45» → «10:00»: меняются все, знаков становится больше', () => {
  assert.deepEqual(changedAt('9:45', '10:00'), [0, 1, 3, 4]);
  const d = diffDigits('9:45', '10:00');
  assert.equal(d.length, 5);
  assert.deepEqual(d[0], { i: 0, ch: '1', old: '', changed: true });
  // Двоеточие стоит на месте (выравнивание по правому краю).
  assert.deepEqual(d[2], { i: 2, ch: ':', old: ':', changed: false });
});
test('Цифры · а) «0 из 12» → «1 из 12»: меняется один знак', () => {
  assert.deepEqual(changedAt('0 из 12', '1 из 12'), [0]);
});
test('Цифры · а) «4:50» → «4:35»: два последних', () => {
  assert.deepEqual(changedAt('4:50', '4:35'), [2, 3]);
});
test('Цифры · а) «10:00» → «9:45»: старший знак уходит, ячейка схлопывается', () => {
  const d = diffDigits('10:00', '9:45');
  assert.deepEqual(d[0], { i: 0, ch: '', old: '1', changed: true });
});
test('Цифры · а) без изменений — ничего не меняется', () => {
  assert.deepEqual(changedAt('3:30', '3:30'), []);
});

// ───────── б) всполох перебора лимита ─────────
const memory = (): FlareStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, get: (k) => data.get(k) ?? null, set: (k, v) => { data.set(k, v); } };
};
test('Всполох · б) первый перебор за день → да', () => {
  const f = new FlareLog(memory());
  assert.equal(f.shouldFlare('project:p1', '2026-12-03', false, true), true);
});
test('Всполох · б) повторное изменение при том же переборе → нет', () => {
  const f = new FlareLog(memory());
  f.shouldFlare('project:p1', '2026-12-03', false, true);
  assert.equal(f.shouldFlare('project:p1', '2026-12-03', true, true), false);
});
test('Всполох · б) вернулся в лимит и снова перебор в тот же день → нет', () => {
  const f = new FlareLog(memory());
  f.shouldFlare('project:p1', '2026-12-03', false, true);
  assert.equal(f.shouldFlare('project:p1', '2026-12-03', true, false), false);
  assert.equal(f.shouldFlare('project:p1', '2026-12-03', false, true), false);
});
test('Всполох · б) новый день → да', () => {
  const f = new FlareLog(memory());
  f.shouldFlare('project:p1', '2026-12-03', false, true);
  assert.equal(f.shouldFlare('project:p1', '2026-12-04', false, true), true);
});
test('Всполох · б) разные проекты и области — независимо', () => {
  const f = new FlareLog(memory());
  assert.equal(f.shouldFlare('project:p1', '2026-12-03', false, true), true);
  assert.equal(f.shouldFlare('project:p2', '2026-12-03', false, true), true);
  assert.equal(f.shouldFlare('area:a1', '2026-12-03', false, true), true);
});
test('Всполох · б) память переживает перезапуск (localStorage), старые дни не копятся', () => {
  const m = memory();
  new FlareLog(m).shouldFlare('project:p1', '2026-12-03', false, true);
  assert.equal(new FlareLog(m).shouldFlare('project:p1', '2026-12-03', false, true), false);
  new FlareLog(m).shouldFlare('project:p2', '2026-12-04', false, true);
  assert.deepEqual(JSON.parse(m.data.get('melvl:flare')!), { 'project:p2': '2026-12-04' });
});
test('Всполох · б) без хранилища и с испорченной записью — работает в памяти', () => {
  assert.equal(new FlareLog(null).shouldFlare('project:p1', '2026-12-03', false, true), true);
  const m = memory(); m.data.set('melvl:flare', '{oops');
  assert.equal(new FlareLog(m).shouldFlare('project:p1', '2026-12-03', false, true), true);
});

// ───────── г) метка «моё действие» ─────────
const clock = () => { let t = 1000; const c = () => t; c.tick = (ms: number) => { t += ms; }; return c; };
test('Метка · г) локальное изменение → анимировать', () => {
  const c = clock(); const o = new MotionOrigin(c);
  o.markLocal();
  assert.equal(o.isLocal(), true);
});
test('Метка · г) пришедшее по Realtime → нет', () => {
  const c = clock(); const o = new MotionOrigin(c);
  o.markLocal(); o.markRemote();
  assert.equal(o.isLocal(), false);
});
test('Метка · г) первая загрузка (ничего не отмечено) → нет', () => {
  assert.equal(new MotionOrigin(clock()).isLocal(), false);
});
test('Метка · г) «только что» — в пределах окна; потом — нет', () => {
  const c = clock(); const o = new MotionOrigin(c);
  o.markLocal(); c.tick(LOCAL_WINDOW);
  assert.equal(o.isLocal(), true);
  c.tick(1);
  assert.equal(o.isLocal(), false);
});
test('Метка · г) автоперенос в Журнал (quietly) — не моё действие', () => {
  const c = clock(); const o = new MotionOrigin(c);
  o.markLocal();
  o.quietly(() => o.markLocal());
  assert.equal(o.isLocal(), false);
  o.markLocal();
  assert.equal(o.isLocal(), true, 'после quietly своё действие снова считается');
});
test('Метка · г) Realtime после моего действия, потом снова моё → анимировать', () => {
  const c = clock(); const o = new MotionOrigin(c);
  o.markLocal(); o.markRemote(); o.markLocal();
  assert.equal(o.isLocal(), true);
});

// ───────── Уход и появление строк (пункт 2) ─────────
type R = { id: string };
const r = (id: string): R => ({ id });
const k = (x: R) => x.id;
const keys = (l: Entry<R>[]) => l.map((e) => e.key + (e.exiting ? '-' : e.entering ? '+' : ''));
test('Строки · уходящая остаётся на своём месте', () => {
  const a = reconcile([], [r('a'), r('b'), r('c')], k, false);
  assert.deepEqual(keys(reconcile(a, [r('a'), r('c')], k, true)), ['a', 'b-', 'c']);
});
test('Строки · несколько сразу и первая в списке', () => {
  const a = reconcile([], [r('a'), r('b'), r('c'), r('d')], k, false);
  assert.deepEqual(keys(reconcile(a, [r('b'), r('d')], k, true)), ['a-', 'b', 'c-', 'd']);
});
test('Строки · новая раскрывается, вернувшаяся во время ухода — разворачивается (не «новая»)', () => {
  const a = reconcile([], [r('a'), r('b')], k, false);
  const b = reconcile(a, [r('a')], k, true);
  assert.deepEqual(keys(reconcile(b, [r('a'), r('b'), r('n')], k, true)), ['a', 'b', 'n+']);
});
test('Строки · не моё действие — сразу: уходящих нет, новые не раскрываются', () => {
  const a = reconcile([], [r('a'), r('b')], k, false);
  assert.deepEqual(keys(reconcile(a, [r('b'), r('n')], k, false)), ['b', 'n']);
});
test('Строки · доигравшая уходит из разметки, вернувшаяся — остаётся', () => {
  const a = reconcile(reconcile([], [r('a'), r('b')], k, false), [r('a')], k, true);
  assert.deepEqual(keys(dropExited(a, 'b')), ['a']);
  const back = reconcile(a, [r('a'), r('b')], k, true);
  assert.equal(dropExited(back, 'b'), back);
});
test('Строки · уход ещё одной, пока первая уходит', () => {
  const a = reconcile([], [r('a'), r('b'), r('c')], k, false);
  const b = reconcile(a, [r('a'), r('c')], k, true);
  assert.deepEqual(keys(reconcile(b, [r('c')], k, true)), ['a-', 'b-', 'c']);
});

// ───────── Токены: одни и те же числа в CSS и JS ─────────
test('Токены · CSS-переменные в motion.css совпадают с tokens.ts', () => {
  const css = readFileSync(new URL('../motion.css', import.meta.url), 'utf8');
  const val = (name: string) => css.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim();
  for (const [key, ms] of Object.entries(DUR)) assert.equal(val(cssVar('dur', key)), `${ms}ms`, key);
  const norm = (x: string) => x.replace(/\s+/g, '');
  assert.equal(norm(val('--ease-out')!), norm(EASE.out));
  assert.equal(norm(val('--ease-in-out')!), norm(EASE.inOut));
  assert.equal(norm(val('--ease-drawer')!), norm(EASE.drawer));
  assert.equal(norm(val('--ease-spring')!), norm(EASE.spring));
  assert.equal(EASE.out, `cubic-bezier(${BEZIER.out.join(', ')})`);
  assert.equal(EASE.inOut, `cubic-bezier(${BEZIER.inOut.join(', ')})`);
  assert.equal(EASE.drawer, `cubic-bezier(${BEZIER.drawer.join(', ')})`);
});
test('Токены · ease-in не используется нигде', () => {
  const css = readFileSync(new URL('../motion.css', import.meta.url), 'utf8');
  assert.equal(/ease-in[^-]/.test(css.replace(/--ease-in-out/g, '')), false);
});
test('Токены · пружина: 41 точка, заканчивается у 1', () => {
  const pts = EASE.spring.slice(7, -1).split(',').map(Number);
  assert.equal(pts.length, 41);
  assert.ok(Math.abs(pts[40] - 1) < 0.01);
});
test('Токены · строка держится до конца ухода: 200 + 40; «Уменьшить движение» — 150', () => {
  assert.equal(rowExitMs(false), 240);
  assert.equal(rowExitMs(true), 150);
});
test('Кривая · bezier: края и монотонность ease-in-out', () => {
  const f = bezier(...BEZIER.inOut);
  assert.equal(f(0), 0); assert.equal(f(1), 1);
  // Кривая несимметрична (0.175, не 0.23): в середине ≈ 0,596 — так её и считает браузер.
  assert.ok(Math.abs(f(0.5) - 0.596) < 0.005);
  let prev = 0;
  for (let x = 0.01; x <= 1; x += 0.01) { const y = f(x); assert.ok(y >= prev - 1e-9); prev = y; }
  assert.ok(bezier(...BEZIER.out)(0.3) > 0.8, 'сильная ease-out быстро набирает');
});

import { movedKeys } from '../lis.ts';

test('пункт 4: переехала одна строка, а не соседи', () => {
  assert.deepEqual([...movedKeys(['a', 'b', 'c', 'd'], ['b', 'c', 'd', 'a'])], ['a']);
  assert.deepEqual([...movedKeys(['a', 'b', 'c', 'd'], ['d', 'a', 'b', 'c'])], ['d']);
  assert.deepEqual([...movedKeys(['a', 'b', 'c'], ['a', 'b', 'c'])], []);
  assert.deepEqual([...movedKeys(['a', 'b', 'c'], ['a', 'c'])], []); // ушедшая — не переезд
  assert.equal(movedKeys(['a', 'b'], ['b', 'a']).size, 1);
});

test('пункт 4: метка «моё действие» сообщает о себе до изменения, но не в quietly', () => {
  const o = new MotionOrigin(() => 0);
  let n = 0;
  o.onLocal = () => n++;
  o.markLocal();
  o.quietly(() => o.markLocal());
  o.markRemote();
  assert.equal(n, 1);
});
