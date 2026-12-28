// Приоритетные задачи (39_ТЗ): задача, без которой день не закрыт. Да или нет, без лимита; держится, пока не снимут.
// Чистые правила — общие для приложения и функции `mcp`. В базе то же держит триггер tasks_priority (0010).
import type { Task } from './types.ts';

type Marked = Partial<Pick<Task, 'is_priority' | 'when_evening'>>;

/** Можно сделать приоритетной: открытая и не удалённая; шаблон повтора — можно (правило 2). */
export const canBePriority = (t: Pick<Task, 'status' | 'deleted_at'>) => t.status === 'open' && !t.deleted_at;

/**
 * Либо приоритетная, либо вечерняя (правило 4, как триггер). После правки и то и другое:
 * была приоритетной — перенесли на вечер, приоритет снимается; не была — приоритет главнее, задача становится дневной.
 * Для новой задачи task — пустой объект. Вызывать до keepSpring: пружина проверяется уже после этого правила.
 */
export function keepPriority<C extends Partial<Task>>(task: Marked, changes: C): C {
  const next = { ...task, ...changes };
  if (!next.is_priority || !next.when_evening) return changes;
  return task.is_priority ? { ...changes, is_priority: false } : { ...changes, when_evening: false };
}

/**
 * Правило 4 поменяло время дня: 'day' — вечерняя стала дневной и приоритетной, 'evening' — приоритетная ушла на вечер, приоритет снят.
 * null — ничего такого, а также у выполненной и отменённой: приоритета у них не видно, говорить не о чем (правка после шага 1).
 * changes — уже после keepPriority.
 */
export function prioritySwap(task: Marked & Partial<Pick<Task, 'status'>>, changes: Marked): 'day' | 'evening' | null {
  if (task.status && task.status !== 'open') return null;
  const next = { ...task, ...changes };
  if (!task.is_priority && task.when_evening && next.is_priority && !next.when_evening) return 'day';
  if (task.is_priority && !task.when_evening && !next.is_priority && next.when_evening) return 'evening';
  return null;
}

/** Сумма оценок невыполненных (минуты); оценок нет — null, суммы не показываем. */
export function prioritySum(tasks: Pick<Task, 'status' | 'estimate_min'>[]): number | null {
  const est = tasks.filter((t) => t.status === 'open' && t.estimate_min != null);
  return est.length ? est.reduce((s, t) => s + t.estimate_min!, 0) : null;
}
