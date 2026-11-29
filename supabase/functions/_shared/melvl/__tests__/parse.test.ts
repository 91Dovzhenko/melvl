// Разбор полей и «сегодня» по Москве (30_ТЗ, п. 6 а–д). Выдуманные данные.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEstimate, parseLimit, parseSkill, parseWhen } from '../parse.ts';
import { dayLabel, isISODate, todayMoscow } from '../dates.ts';
import { skill, TODAY } from './fixtures.ts';

const val = <T,>(p: { ok: true; value: T } | { ok: false; error: string }) => {
  assert.ok(p.ok, p.ok ? '' : p.error);
  return (p as { value: T }).value;
};

test('а) when: "tomorrow" → 2026-12-01, не вечер, не когда-нибудь', () => {
  assert.deepEqual(val(parseWhen('tomorrow', TODAY)), { when_date: '2026-12-01', when_evening: false, someday: false });
});

test('б) when: "evening" → сегодня, вечером', () => {
  assert.deepEqual(val(parseWhen('evening', TODAY)), { when_date: '2026-11-30', when_evening: true, someday: false });
});

test('when: today · someday · null · дата · ошибки формата', () => {
  assert.deepEqual(val(parseWhen('today', TODAY)), { when_date: TODAY, when_evening: false, someday: false });
  assert.deepEqual(val(parseWhen('someday', TODAY)), { when_date: null, when_evening: false, someday: true });
  assert.deepEqual(val(parseWhen(null, TODAY)), { when_date: null, when_evening: false, someday: false });
  assert.deepEqual(val(parseWhen('2026-12-04', TODAY)), { when_date: '2026-12-04', when_evening: false, someday: false });
  assert.equal(parseWhen('2026-02-30', TODAY).ok, false);
  assert.equal(parseWhen('4 дек', TODAY).ok, false);
  assert.equal(parseWhen(undefined, TODAY).ok, false);
});

test('в) сервер 2026-11-30T21:30Z → по Москве уже 2026-12-01 (00:30); 20:59Z — ещё 30 нояб.', () => {
  assert.equal(todayMoscow(new Date('2026-11-30T21:30:00Z')), '2026-12-01');
  assert.equal(todayMoscow(new Date('2026-11-30T20:59:00Z')), '2026-11-30');
});

test('г) estimate: "1:15" → 75, "0:30" → 30, "25:00" → ошибка, 45 → 45', () => {
  assert.equal(val(parseEstimate('1:15')), 75);
  assert.equal(val(parseEstimate('0:30')), 30);
  assert.equal(parseEstimate('25:00').ok, false);
  assert.equal(val(parseEstimate(45)), 45);
  assert.equal(val(parseEstimate('24:00')), 1440);
  assert.equal(val(parseEstimate(null)), null);
  assert.equal(parseEstimate(-5).ok, false);
  assert.equal(parseEstimate(1.5).ok, false);
  assert.equal(parseEstimate('1:5').ok, false);
  assert.equal(parseEstimate('полчаса').ok, false);
});

test('д) skill: "none" → null + no_skill; "project" → null + false; id — только активный и не удалённый', () => {
  const skills = [skill('s1', 'Монтаж'), skill('s2', 'Старый', { active: false }), skill('s3', 'Удалённый', { deleted_at: '2026-11-01T00:00:00Z' })];
  assert.deepEqual(val(parseSkill('none', skills)), { skill_id: null, no_skill: true });
  assert.deepEqual(val(parseSkill('project', skills)), { skill_id: null, no_skill: false });
  assert.deepEqual(val(parseSkill('s1', skills)), { skill_id: 's1', no_skill: false });
  const hidden = parseSkill('s2', skills), gone = parseSkill('s3', skills), unknown = parseSkill('s9', skills);
  assert.ok(!hidden.ok && /скрыт/.test(hidden.error));
  assert.ok(!gone.ok && /удалён/.test(gone.error));
  assert.ok(!unknown.ok && /не найден/.test(unknown.error));
});

test('Лимит: 0:01–24:00, null — без лимита', () => {
  assert.equal(val(parseLimit('2:00')), 120);
  assert.equal(val(parseLimit('0:01')), 1);
  assert.equal(val(parseLimit('24:00')), 1440);
  assert.equal(val(parseLimit(null)), null);
  assert.equal(parseLimit('0:00').ok, false);
  assert.equal(parseLimit('24:01').ok, false);
});

test('Подписи дат: сегодня · завтра · вчера · «пт 4 дек.»; проверка формата даты', () => {
  assert.equal(dayLabel('2026-11-30', TODAY), 'сегодня');
  assert.equal(dayLabel('2026-12-01', TODAY), 'завтра');
  assert.equal(dayLabel('2026-11-29', TODAY), 'вчера');
  assert.equal(dayLabel('2026-12-04', TODAY), 'пт 4 дек.');
  assert.ok(isISODate('2028-02-29'));
  assert.ok(!isISODate('2026-13-01'));
});
