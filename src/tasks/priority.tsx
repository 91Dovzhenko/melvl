// Блок «Приоритет» и его переключатель (39_ТЗ, 4.2–4.4; спецификация, раздел 26). Правила — в общем priority.ts.
import { fmtMin } from '../lib/dates';
import type { Task } from '../lib/types';
import { prioritySum } from '../../supabase/functions/_shared/melvl/priority.ts';
import { Tip, useTip } from './spring';

/** Класс секции: выполнен весь — белый, без черты; стоит на месте до переноса в Журнал. */
export const priorityBlockCls = (tasks: Task[]) => 'group prio-block' + (tasks.every((t) => t.status !== 'open') ? ' done' : '');

/** Заголовок блока: часы невыполненных; оценок нет — суммы нет. */
export function PriorityHead({ tasks }: { tasks: Task[] }) {
  const sum = prioritySum(tasks);
  return (
    <div className="group-head">
      <h2>Приоритет</h2>
      {sum !== null && <span className="est">{fmtMin(sum)}</span>}
    </div>
  );
}

/** Переключатель «блоком наверху / в общем списке»: одно нажатие, без плашки. tipShift — насколько подсказка правее кнопки. */
export function PrioritySwitch({ top, onToggle, tipShift }: { top: boolean; onToggle: () => void; tipShift?: number }) {
  const { ref, id, tip, hide, on } = useTip<HTMLButtonElement>();
  const line = top ? '#15171A' : '#3E423C';
  return (
    <span className="seg prio-switch">
      <button ref={ref} type="button" aria-pressed={top} aria-label="Приоритет блоком наверху" aria-describedby={tip ? id : undefined}
        {...on} onClick={() => { hide(); onToggle(); }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M6 4h12a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" fill={top ? '#C5F25A' : 'none'} stroke={line} strokeWidth={1.8} strokeLinejoin="round" />
          <path d="M4 15.5h16 M4 20h16" stroke={line} strokeWidth={1.8} strokeLinecap="round" />
        </svg>
      </button>
      {tip && ref.current && (
        <Tip id={id} anchor={ref.current} shift={tipShift} onGone={hide} title={top ? 'Приоритет — блоком наверху' : 'Приоритет — в общем списке'}
          text={top ? 'Нажать — вернуть в общий список' : 'Нажать — собрать блоком наверху'} />
      )}
    </span>
  );
}
