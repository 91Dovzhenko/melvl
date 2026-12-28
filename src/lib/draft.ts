// Новая, ещё не сохранённая задача: правка полей по тем же правилам, что и у сохранённой, — но без плашек и отмены.
import type { Task } from './types';
import { keepPriority } from '../../supabase/functions/_shared/melvl/priority.ts';
import { keepSpring } from '../../supabase/functions/_shared/melvl/spring.ts';

/** Сначала «либо приоритетная, либо вечерняя» (39_ТЗ), потом пружина (37_ТЗ). */
export const patchFields = (fields: Partial<Task>, changes: Partial<Task>): Partial<Task> =>
  ({ ...fields, ...keepSpring(fields, keepPriority(fields, changes)) });
