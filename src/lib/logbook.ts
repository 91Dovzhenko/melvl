import { useCallback, useEffect } from 'react';
import { useStore, useToday } from './store';
import { doneDay } from './dates';
import { motionOrigin } from './motion/origin.ts';
export { doneDay };
import type { Project, Task } from './types';
// Правила отметки и переноса — общие с функцией `mcp` (30_ТЗ).
import { completeFields as completeFieldsAt, logNowTargets } from '../../supabase/functions/_shared/melvl/logbook.ts';

const nowISO = () => new Date().toISOString();

/**
 * Перенос в Журнал. Переносятся выполненные задачи и завершённые проекты (с их задачами).
 * Отменённые задачи в Журнал не идут. `before` — переносить только выполненное раньше этой даты (режим «раз в день»).
 */
export function useLogbook() {
  const store = useStore();
  const logNow = useCallback((before?: string, silent?: boolean) => {
    const at = nowISO();
    const { tasks, projects, count: n } = logNowTargets(store, doneDay, before);
    if (!tasks.length && !projects.length) {
      if (!silent) store.toast('Нечего переносить в Журнал');
      return 0;
    }
    const run = () => {
      for (const t of tasks) store.patch('tasks', t.id, { logged_at: at });
      for (const p of projects) store.patch('projects', p.id, { logged_at: at });
    };
    if (silent) run();
    else store.withUndo(`В Журнал: ${n}`, run);
    return n;
  }, [store]);
  return { logNow };
}

/** Режим «раз в день»: всё, выполненное до сегодняшнего дня, переносится само (при открытии и после полуночи). */
export function useAutoLog() {
  const store = useStore();
  const today = useToday();
  const { logNow } = useLogbook();
  const mode = store.settings.log_mode;
  const pending = store.tasks.some((t) => t.status === 'completed' && !t.logged_at && doneDay(t.completed_at) < today)
    || store.projects.some((p) => p.status === 'completed' && !p.logged_at && doneDay(p.completed_at) < today);
  useEffect(() => {
    // Автоперенос — не моё действие: выполненные уходят в Журнал без анимации (34_ТЗ, раздел 2).
    if (!store.loading && mode === 'daily' && pending) motionOrigin.quietly(() => logNow(today, true));
  }, [store.loading, mode, pending, today, logNow]);
}

/** Поля при отметке «выполнено»: в режиме «сразу» задача сразу уходит в Журнал. */
export function completeFields(mode: string): Partial<Task> & Partial<Project> {
  return completeFieldsAt(mode, nowISO());
}
