import type { SummaryTable, TimeCategory, TimeDirection, TimeStage, TimeWeekSchedule } from './time/types';

// Строки задач, проектов, областей и навыков — общие с функцией `mcp` (30_ТЗ).
import type { Area, Project, Skill, Task } from '../../supabase/functions/_shared/melvl/types.ts';
export type { Area, Project, Skill, Status, Task } from '../../supabase/functions/_shared/melvl/types.ts';

// ───────────── Цели (этап 2, миграция 0005) ─────────────
export type GoalCalc = 'once' | 'average';
export type PeriodUnit = 'week' | 'month';
export type GoalStatus = 'active' | 'paused' | 'canceled' | 'achieved';

export type Goal = {
  id: string; title: string;
  /** Метрика — она же единица («подписчики», «₽ с контента/мес»). */
  metric: string;
  start_value: number; target_value: number; criterion: string;
  calc: GoalCalc; period_n: number; period_unit: PeriodUnit;
  due_date: string | null; review_date: string | null;
  status: GoalStatus; achieved_at: string | null;
  sort_order: number; deleted_at: string | null;
};

export type GoalStep = {
  id: string; goal_id: string; title: string; threshold: number;
  /** 'goal' — как у цели. */
  calc: 'goal' | GoalCalc;
  taken_at: string | null; taken_manual: boolean;
  sort_order: number; deleted_at: string | null;
};

export type GoalMeasurement = {
  id: string; goal_id: string; date: string; value: number; comment: string; deleted_at: string | null;
};

/** Застывшая раскладка дерева навыков (Mac): подпись набора навыков и позиции узлов. */
export type TreeLayoutStore = { sig: string; w: number; h: number; nodes: Record<string, [number, number]> };

export type Settings = {
  log_mode: 'immediately' | 'daily' | 'manual';
  today_view: 'projects' | 'list';
  /** Где показывать пружину дня в «Сегодня»: отдельно наверху или в общем списке (37_ТЗ). */
  spring_place: 'top' | 'list';
  /** Где стоят приоритетные в «Сегодня»: блоком наверху или в общем списке (39_ТЗ). У проекта — своё поле. */
  priority_place: 'top' | 'list';
  last_auto_log: string | null;
  /** Последнее открытие «Персонажа» — для точки-бейджа. */
  character_seen_at: string | null;
  /** Когда нажали «OK» на плашке «Новые задачи». */
  today_ack_at: string | null;
  tree_layout: TreeLayoutStore | null;
  /** «Время → Сводка»: выбранные таблицы по порядку. */
  time_summary_tables: SummaryTable[] | null;
  /** «Время → Проекты»: выбранные проекты по направлениям (не больше 4). */
  time_projects_pick: Record<string, string[]> | null;
};

export type Tables = {
  areas: Area; projects: Project; tasks: Task; skills: Skill;
  goals: Goal; goal_steps: GoalStep; goal_measurements: GoalMeasurement;
  time_categories: TimeCategory; time_directions: TimeDirection; time_stages: TimeStage; time_week_schedules: TimeWeekSchedule;
};
export type TableName = keyof Tables;
