import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useStore, useToday } from '../lib/store';
import { planSums, projectProgress } from '../lib/views';
import { areaLoad, areaProjects, isOver, OVER_COLOR } from '../lib/limits';
import { EstimatePicker } from '../tasks/pickers';
import { addDays, fmtMin } from '../lib/dates';
import { PlanSumBlock } from '../ui/Sums';
import { Num, useOverFlare } from '../lib/motion/numbers';
import { useNewTaskContext } from '../tasks/editing';
import { Icon, Ring } from '../ui/icons';
import { EditableTitle, MoreMenu } from './parts';
import { useIsPhone } from '../ui/useIsPhone';
import { goTo } from '../lib/navBridge';

export function AreaScreen() {
  const { id = '' } = useParams();
  const store = useStore();
  const nav = useNavigate();
  const phone = useIsPhone();
  const loc = useLocation();
  const [renameSignal, setRenameSignal] = useState(0);
  const a = store.areas.find((x) => x.id === id);
  const [pop, setPop] = useState<HTMLElement | null>(null);
  const projects = areaProjects(store, id).sort((x, y) => x.sort_order - y.sort_order);

  // В области «+» создаёт проект в этой области (как на макете «Область»).
  useNewTaskContext({
    defaults: { area_id: id }, list: [],
    onNew: () => {
      const p = store.insert('projects', { area_id: id, sort_order: (projects.at(-1)?.sort_order ?? 0) + 1 });
      nav(`/project/${p.id}`, { state: { rename: true } });
    },
  });

  const today = useToday();
  const tomorrow = addDays(today, 1);
  // Часы области — по задачам её проектов и задачам, лежащим прямо в области.
  const projectIds = new Set(projects.map((p) => p.id));
  const sums = planSums(store.tasks.filter((t) => (t.project_id && projectIds.has(t.project_id)) || (!t.project_id && t.area_id === id)), today, tomorrow);
  // Дневной лимит области (28_ТЗ): перебор — цвет «сегодня» / «завтра»; на сегодня — ещё и иконка области.
  const load = areaLoad(store, id, today, tomorrow);
  const col = phone ? 50 : 64;
  const anyProjectLimit = projects.some((p) => p.daily_limit_min != null);

  if (!a) return (store.loading ? <div className="hint-center" /> : <Navigate to="/today" replace />);
  const isNew = (loc.state as { rename?: boolean } | null)?.rename;

  return (
    <>
      <header style={{ display: 'flex', alignItems: 'flex-start', columnGap: 12, flexWrap: 'wrap' }}>
        <Icon name="area" size={28} color={load.overToday ? OVER_COLOR : '#3D6A00'} style={{ marginTop: 3 }} />
        <div style={{ flex: phone ? '1 1 0' : '1 1 320px', minWidth: 0, display: 'flex', alignItems: 'flex-start', gap: 6 }}>
          <EditableTitle value={a.name} placeholder="Новая область" autoFocus={isNew} focusSignal={renameSignal}
            onSave={(name) => store.patch('areas', a.id, { name })} />
          <MoreMenu label="Действия с областью" items={[
            { label: 'Переименовать', icon: 'pencil', onClick: () => setRenameSignal((n) => n + 1) },
            {
              label: 'Удалить область', icon: 'trash', onClick: () => {
                // Проекты и задачи области остаются, но без области.
                const aid = a.id;
                store.withUndo('Область удалена', () => {
                  for (const p of store.projects.filter((x) => x.area_id === a.id)) store.patch('projects', p.id, { area_id: null });
                  for (const t of store.tasks.filter((x) => x.area_id === a.id)) store.patch('tasks', t.id, { area_id: null });
                  store.remove('areas', a.id);
                }, () => goTo(`/area/${aid}`));
                nav('/today');
              },
            },
          ]} />
        </div>
        <div style={phone ? { flexBasis: '100%' } : { flexShrink: 0 }}>
          <PlanSumBlock {...sums} limit={a.daily_limit_min ?? null} overToday={load.overToday} overTomorrow={load.overTomorrow} flareId={'area:' + a.id} />
        </div>
      </header>

      {/* Плашка «Лимит в день» строкой под заголовком; зазор 8 px, как у проекта (28_ТЗ, ряд 3А). */}
      <div className="props" style={{ marginTop: phone ? -6 : -12 }}>
        {a.daily_limit_min != null ? (
          <button type="button" className="pill" onClick={(e) => setPop(e.currentTarget)} aria-label="Лимит в день: изменить">
            <Icon name="limit" size={14} color="#3E423C" width={2} />
            <span>Лимит в день</span><b>{fmtMin(a.daily_limit_min)}</b>
            <Icon name="chevronDown" size={12} color="#5F635C" width={2.2} />
          </button>
        ) : (
          <button type="button" className="pill dashed" onClick={(e) => setPop(e.currentTarget)} aria-label="Лимит в день: задать">
            <Icon name="limit" size={14} color="#8E9289" width={2} />Лимит в день
          </button>
        )}
      </div>
      {pop && (
        <EstimatePicker kind="limit" anchor={pop} onClose={() => setPop(null)} value={a.daily_limit_min ?? null}
          onPick={(v) => store.patch('areas', a.id, { daily_limit_min: v })} />
      )}

      <section aria-label="Проекты области" style={{ display: 'flex', flexDirection: 'column', marginTop: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '0 8px 7px', margin: '0 -8px 4px', borderBottom: '1px solid #ECEEE8', fontSize: 12, fontWeight: 700, color: '#5F635C' }}>
          <span style={{ flex: 1 }}>Проекты</span>
          <span style={{ width: col, textAlign: 'right' }}>сегодня</span>
          <span style={{ width: col, textAlign: 'right' }}>завтра</span>
          <span style={{ width: col, textAlign: 'right' }}>всего</span>
        </div>
        {projects.map((p) => {
          const open = store.tasks.filter((t) => t.project_id === p.id && t.status === 'open' && !t.deleted_at && !t.is_template).length;
          const s = planSums(store.tasks.filter((t) => t.project_id === p.id), today, tomorrow);
          // Ячейка красится по лимиту этого проекта; завершённый проект — без перебора. Кольца в таблице не перекрашиваются.
          const lim = p.status === 'completed' ? null : p.daily_limit_min;
          return (
            <Link key={p.id} to={`/project/${p.id}`} className="prow">
              <Ring size={18} progress={projectProgress(store, p.id)} done={p.status === 'completed'} />
              <span style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className={'name' + (phone ? ' name-2l' : '')} title={p.name}>{p.name || 'Новый проект'}</span>
                {!phone && <span className="count-chip" title="Открытых задач">{open}</span>}
                {!phone && p.notes.trim() && <Icon name="note" size={13} color="#8E9289" width={1.9} />}
              </span>
              <DayCell width={col} min={s.today} limit={lim} flareId={'project:' + p.id} />
              <DayCell width={col} min={s.tomorrow} limit={lim} flareId={'project:' + p.id} />
              <span style={{ width: col, textAlign: 'right', fontSize: 14, fontWeight: 800 }}><Num value={fmtMin(s.total)} /></span>
            </Link>
          );
        })}
        {projects.length === 0 && <p className="foot-note">В области пока нет проектов. «+» внизу — новый проект.</p>}
      </section>
      <p className="foot-note" style={{ fontSize: 12 }}>
        «Позже» — все задачи после завтра и без даты. «Когда-нибудь» и задачи без оценки в суммы не входят.
        {anyProjectLimit && ' Цветом — на день набрано больше лимита проекта.'}
        {sums.noEstimate > 0 && ` Без оценки: ${sums.noEstimate} ${plural(sums.noEstimate, 'задача', 'задачи', 'задач')}.`}
      </p>
    </>
  );
}

/** Ячейка «сегодня» / «завтра» в списке проектов: пусто — «—»; перебор лимита проекта — цвет `--over`. */
function DayCell({ width, min, limit, flareId }: { width: number; min: number; limit: number | null | undefined; flareId: string }) {
  const over = isOver(min, limit);
  const ref = useOverFlare<HTMLSpanElement>(flareId, over, useToday());
  return (
    <span style={{ width, flexShrink: 0, display: 'flex', justifyContent: 'flex-end' }}>
      <span ref={ref} className={over ? 'over-num' : undefined} title={over ? `Больше лимита в день (${fmtMin(limit!)})` : undefined}
        style={{ fontSize: 14, fontWeight: min ? 800 : 600, color: min ? '#15171A' : '#8E9289' }}>
        <Num value={min ? fmtMin(min) : '—'} />
      </span>
    </span>
  );
}

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}
