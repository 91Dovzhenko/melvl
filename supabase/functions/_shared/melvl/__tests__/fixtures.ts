// Выдуманные данные для тестов MCP (30_ТЗ, п. 6). Сегодня — пн 30 нояб. 2026, Москва.
import type { Area, Project, RepeatRule, Skill, Snapshot, Task } from '../types.ts';

/** 12:00 по Москве, пн 30 нояб. 2026. */
export const NOW = new Date('2026-11-30T09:00:00Z');
export const TODAY = '2026-11-30';

export function area(id: string, name: string, extra: Partial<Area> = {}): Area {
  return { id, name, sort_order: 1, deleted_at: null, daily_limit_min: null, ...extra };
}

export function project(id: string, name: string, extra: Partial<Project> = {}): Project {
  return {
    id, area_id: null, name, notes: '', default_skill_id: null, is_quest: false, quest_estimate_min: null,
    status: 'open', completed_at: null, logged_at: null, sort_order: 1, deleted_at: null, daily_limit_min: null, priority_place: 'list', ...extra,
  };
}

export function task(id: string, title: string, extra: Partial<Task> = {}): Task {
  return {
    id, project_id: null, area_id: null, title, notes: '', when_date: null, when_evening: false, someday: false,
    estimate_min: null, skill_id: null, deadline: null, status: 'open', completed_at: null, logged_at: null,
    sort_order: 1, today_order: 1, repeat_template_id: null, repeat_date: null, is_template: false, is_habit: false,
    no_skill: false, when_set_at: null, new_seen_at: null, spring_date: null, is_priority: false, created_at: '2026-11-01T10:00:00Z', deleted_at: null, ...extra,
  };
}

export function skill(id: string, name: string, extra: Partial<Skill> = {}): Skill {
  return { id, name, branch: 'creator', icon: '', active: true, sort_order: 1, deleted_at: null, ...extra };
}

export function snapshot(o: Partial<Snapshot> = {}): Snapshot {
  return { areas: [], projects: [], tasks: [], skills: [], rules: [] as RepeatRule[], log_mode: 'manual',
    today_view: 'projects', priority_place: 'top', spring_place: 'top', ...o };
}

/** Последовательные id для вставок: new-1, new-2, … */
export function ids() {
  let i = 0;
  return () => `new-${++i}`;
}

export const at = (day: string, time = '10:00') => `${day}T${time}:00+03:00`;
