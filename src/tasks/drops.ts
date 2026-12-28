// Что делает бросок задачи в каждом списке (19_ТЗ, 2.1). Правила — в lib/reorder.ts (с тестами).
import { useStore, useToday } from '../lib/store';
import { placeAt, resolveSlot, slotUnderSpring, todayDrop } from '../lib/reorder';
import { inProjectBlock, projectGroupMaps, projectGroupOf } from '../lib/views';
import type { Task } from '../lib/types';
import { isSpring } from '../../supabase/functions/_shared/melvl/spring.ts';
import type { ListDrag } from './TaskList';

type Key = 'sort_order' | 'today_order';

export function useTaskDrops() {
  const store = useStore();
  const today = useToday();
  const byId = (id: string) => store.tasks.find((t) => t.id === id);

  /**
   * Поставить задачу на позицию index среди others по полю key; extra — что ещё меняется (вечер, дата).
   * Одна запись (или группа при совпадении соседей); ⌘Z отменяет. Плашка «Отменить» — только если меняется не только порядок.
   */
  const place = (id: string, others: string[], index: number, key: Key, extra: Partial<Task> = {}, message = 'Порядок изменён') => {
    const t = byId(id);
    if (!t) return;
    const ordered = others.map((o) => byId(o)).filter((x): x is Task => !!x).map((x) => ({ id: x.id, order: x[key] }));
    const changes = placeAt(ordered, index, id, t[key]);
    const real = Object.fromEntries(Object.entries(extra).filter(([k, v]) => (t as Record<string, unknown>)[k] !== v));
    const quiet = Object.keys(real).length === 0;
    store.withUndo(message, () => {
      for (const c of changes) store.patch('tasks', c.id, c.id === id ? { ...real, [key]: c.order } : { [key]: c.order });
    }, undefined, quiet);
  };

  const fromOf = (id: string) => (byId(id)?.when_evening ? 'evening' : 'day');
  const any: ListDrag['resolve'] = (_item, desired) => ({ index: desired, valid: true });

  return {
    /** Входящие: свободный порядок. */
    inbox(): ListDrag {
      return { id: 'inbox', resolve: any, drop: (item, index, others) => place(item.id, others, index, 'sort_order') };
    },

    /**
     * Проект: порядок только внутри своей группы; дата и группа не меняются (над чужой — подсказка).
     * part — приоритетные собраны блоком (39_ТЗ, 4.6): 'block' — сам блок, 'rest' — остальное; из одного в другое нельзя.
     */
    project(projectId: string, part: 'all' | 'block' | 'rest' = 'all'): ListDrag {
      const { next, openCopy } = projectGroupMaps(store.tasks, store.rules);
      const group = (id: string) => { const t = byId(id); return t ? projectGroupOf(t, next, openCopy, today).key : ''; };
      return {
        id: 'project:' + projectId + (part === 'block' ? ':priority' : ''),
        resolve: (item, desired, others) => {
          const t = byId(item.id);
          if (part !== 'all' && t && inProjectBlock(t) !== (part === 'block')) return null;
          const own = group(item.id);
          const groups = others.map(group);
          const origin = originIndex(groups, own);
          return resolveSlot(groups, own, desired, origin);
        },
        drop: (item, index, others) => {
          if (part !== 'block') { place(item.id, others, index, 'sort_order'); return; }
          // В блоке соседи из другой группы срока на порядок не влияют: место — среди своих.
          const own = group(item.id);
          place(item.id, others.filter((o) => group(o) === own), others.slice(0, index).filter((o) => group(o) === own).length, 'sort_order');
        },
      };
    },

    /** Блок «Приоритет» в «Сегодня» (39_ТЗ, 4.6): порядок внутри; из других списков — нельзя. Пружина — первая. */
    todayPriority(inBlock: (id: string) => boolean): ListDrag {
      const spring = (id: string | undefined) => { const t = id ? byId(id) : undefined; return !!t && isSpring(t, today); };
      return {
        id: 'today:priority',
        resolve: (item, desired, others) => (inBlock(item.id) ? { index: slotUnderSpring(desired, spring(item.id), spring(others[0])), valid: true } : null),
        drop: (item, index, others) => {
          const top = spring(others[0]) ? 1 : 0;
          place(item.id, others.slice(top), index - top, 'today_order');
        },
      };
    },

    /**
     * «Сегодня»: список группы group ('flat', 'evening', проект, область, 'none').
     * homeOf — своя дневная группа задачи (для вечерней — группа её проекта).
     * inBlock — задача из блока «Приоритет»: ей можно только в «Вечером» (39_ТЗ, 4.6).
     */
    today(group: string, homeOf: (id: string) => string, placeOfGroup: (key: string) => { project_id: string | null; area_id: string | null } | null,
      inBlock: (id: string) => boolean): ListDrag {
      return {
        id: 'today:' + group,
        resolve: (item, desired) => (group !== 'evening' && inBlock(item.id) ? null : { index: desired, valid: true }),
        drop: (item, index, others) => {
          const r = todayDrop(fromOf(item.id), group, homeOf(item.id));
          if (!r.ok) return;
          // В группу другого проекта / области / «без проекта» — задача переезжает туда (дата та же, навык — по правилам переноса).
          const to = r.moveTo ? placeOfGroup(r.moveTo) : null;
          if (r.moveTo && !to) return;
          const msg = to ? 'Задача перемещена' : r.evening ? 'Задача — на вечер' : 'Задача — в дневные';
          place(item.id, others, index, r.key, { when_evening: r.evening, ...(to ?? {}) }, msg);
        },
      };
    },

    /**
     * «Планы»: внутри дня — порядок; на другой день — меняется дата.
     * Пружина — всегда первая в своём дне (37_ТЗ, 4.3): выше неё не поставить, сама внутри дня не двигается.
     */
    plans(day: string): ListDrag {
      const spring = (id: string | undefined) => { const t = id ? byId(id) : undefined; return !!t && isSpring(t, day); };
      return {
        id: 'plans:' + day,
        resolve: (item, desired, others) => ({ index: slotUnderSpring(desired, spring(item.id), spring(others[0])), valid: true }),
        drop: (item, index, others) => {
          // Место считаем среди остальных: у пружины свой sort_order, с её местом в списке он не связан.
          const top = spring(others[0]) ? 1 : 0;
          place(item.id, others.slice(top), index - top, 'sort_order', { when_date: day }, 'Дата изменена');
        },
      };
    },
  };
}

/** Где задача стоит, если в своей группе она одна: после всех групп, которые идут раньше её группы. */
function originIndex(groups: string[], own: string): number {
  const rank = (k: string): [number, string] =>
    k === 'today' ? [1, ''] : k === 'evening' ? [1.5, ''] : k === 'none' ? [2, ''] : k.startsWith('date:') ? [3, k.slice(5)] : k === 'wait' ? [5, ''] : [6, ''];
  const o = rank(own);
  return groups.filter((g) => { const r = rank(g); return r[0] < o[0] || (r[0] === o[0] && r[1] < o[1]); }).length;
}
