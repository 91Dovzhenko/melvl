import { fmtMin } from '../lib/dates';
import { useIsPhone } from './useIsPhone';
import { useToday } from '../lib/store';
import { Num, useBar, useOverFlare } from '../lib/motion/numbers';

/** Блок суммы часов «Сегодня»: справа в шапке, по высоте первой строки, не сжимается. */
export function TodaySumBlock({ left, planned, done, total, pct }: { left: number; planned: number; done: number; total: number; pct: number }) {
  const phone = useIsPhone();
  // Пункт 7: знаки сменяются, полоса дотягивается — только от моего действия.
  const bar = useBar(pct);
  return (
    <div className="sum-block" aria-label="Часы на сегодня" style={phone ? { minWidth: 0, width: '100%' } : undefined}>
      <div className="sum-line">
        <div className="sum-big"><span className="sum-num"><Num value={fmtMin(left)} /></span><span className="sum-cap">осталось</span></div>
        <span className="sum-div" />
        <div className="sum-small"><span className="sum-cap">запланировано</span><b><Num value={fmtMin(planned)} /></b></div>
        <div className="sum-small"><span className="sum-cap">задачи</span><b><Num value={String(done)} /> из <Num value={String(total)} /></b></div>
      </div>
      <div className="sum-bar"><div ref={bar} style={{ width: `${Math.round(pct * 100)}%` }} /></div>
    </div>
  );
}

/**
 * Проект / область: «сегодня» крупно, затем «завтра · позже · всего», без полосы.
 * Перебор дневного лимита (28_ТЗ): «сегодня» / «завтра» — только цвет `--over` и подсказка; «позже» и «всего» не красятся.
 */
export function PlanSumBlock({ today, tomorrow, later, total, limit = null, overToday = false, overTomorrow = false, flareId }: {
  today: number; tomorrow: number; later: number; total: number;
  limit?: number | null; overToday?: boolean; overTomorrow?: boolean;
  /** Пункт 8: 'project:…' / 'area:…' — всполох первого за день перебора. */
  flareId?: string;
}) {
  const day = useToday();
  const todayRef = useOverFlare<HTMLSpanElement>(flareId, overToday, day);
  const tomorrowRef = useOverFlare<HTMLElement>(flareId, overTomorrow, day);
  const tip = limit != null ? `Больше лимита в день (${fmtMin(limit)})` : undefined;
  return (
    <div className="sum-line" aria-label="Запланировано" style={{ minHeight: 34, flexShrink: 0 }}>
      <div className="sum-big">
        <span ref={todayRef} className={'sum-num' + (overToday ? ' over-num' : '')} title={overToday ? tip : undefined}><Num value={fmtMin(today)} /></span>
        <span className="sum-cap">сегодня</span>
      </div>
      <span className="sum-div" />
      <div className="sum-small"><span className="sum-cap">завтра</span>
        <b ref={tomorrowRef} className={overTomorrow ? 'over-num' : undefined} title={overTomorrow ? tip : undefined}><Num value={fmtMin(tomorrow)} /></b></div>
      <div className="sum-small"><span className="sum-cap">позже</span><b><Num value={fmtMin(later)} /></b></div>
      <div className="sum-small"><span className="sum-cap">всего</span><b><Num value={fmtMin(total)} /></b></div>
    </div>
  );
}
