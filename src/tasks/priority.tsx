// Кнопка приоритета, блок «Приоритет» и его переключатель (39_ТЗ, 4.2–4.4, 4.7; спецификация, раздел 26). Правила — в общем priority.ts.
import { fmtMin } from '../lib/dates';
import type { Task } from '../lib/types';
import { prioritySum } from '../../supabase/functions/_shared/melvl/priority.ts';
import { Icon } from '../ui/icons';
import { Tip, useTip } from './spring';

/** Кнопка в карточке (prop-btn) и в новой задаче на iPhone (pnew-btn). template — шаблон повтора: подсказка про новые копии. */
export function PriorityButton({ on, template, phoneNew, onClick }: { on: boolean; template?: boolean; phoneNew?: boolean; onClick: () => void }) {
  const { ref, id, tip, hide, on: tipOn } = useTip<HTMLButtonElement>();
  const label = on ? 'Снять приоритет' : 'Сделать приоритетной';
  return (
    <>
      <button ref={ref} type="button" className={(phoneNew ? 'pnew-btn' : 'prop-btn') + ' prio-btn'} aria-label={label} aria-pressed={on}
        aria-describedby={tip ? id : undefined} data-prop="priority"
        // Нажатие не забирает фокус: набираемый текст и курсор остаются на месте.
        onMouseDown={(e) => { e.preventDefault(); hide(); }}
        {...tipOn}
        onClick={() => { hide(); onClick(); }}>
        <Icon name="priority" size={phoneNew ? 20 : 17} color={on ? '#15171A' : '#3E423C'} width={on ? 2 : 1.8} />
      </button>
      {tip && ref.current && (
        <Tip id={id} anchor={ref.current} title={label} onGone={hide}
          text={template ? (on ? 'Новые копии будут обычными' : 'Новые копии будут приоритетными') : on ? 'Сейчас — приоритетная' : 'Без неё день не закрыт'} />
      )}
    </>
  );
}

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
