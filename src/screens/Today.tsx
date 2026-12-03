import { Link } from 'react-router-dom';
import { useStore, useToday } from '../lib/store';
import { isNewTask } from '../lib/newTasks';
import { isListed, isToday, projectProgress, todayDayTasks, todayGroups, todaySums } from '../lib/views';
import { TodaySumBlock } from '../ui/Sums';
import { TaskList } from '../tasks/TaskList';
import { useEditing, useNewTaskContext } from '../tasks/editing';
import { useTaskDrops } from '../tasks/drops';
import { useDnd } from '../tasks/dnd';
import { Icon, Ring } from '../ui/icons';
import { useIsPhone } from '../ui/useIsPhone';
import { BadgeHeader } from './parts';
import { PresenceItem, usePresence } from '../lib/motion/usePresence';
import { withoutFlip } from '../lib/motion/flip';
import { useFadeOnChange, useSegPlate } from '../lib/motion/seg';

const groupKey = (g: { key: string }) => g.key;

export function Today() {
  const store = useStore();
  const today = useToday();
  const phone = useIsPhone();
  const ed = useEditing();
  // Вид хранится в настройках в базе (то же значение, что в Настройках → «Сегодня»): переживает перезапуск
  // и синхронизируется Mac ↔ iPhone (п. 8, 17_ТЗ).
  const flat = store.settings.today_view === 'list';
  // Смена вида — без переезда строк (пункт 5: список проявляется в новом виде).
  const choose = (v: 'projects' | 'list') => { if (v !== store.settings.today_view) withoutFlip(() => store.patchSettings({ today_view: v })); };
  const groups = todayGroups(store, today, flat);
  const drops = useTaskDrops();
  // Своя дневная группа задачи (19_ТЗ): дневная — где она сейчас; вечерняя — группа её проекта (области, «без проекта»).
  const dayGroupOf = new Map(groups.filter((g) => g.kind !== 'evening').flatMap((g) => g.tasks.map((t) => [t.id, g.key] as const)));
  // Куда переезжает задача, брошенная в дневную группу (19_ТЗ, 6.2): проект, область или «без проекта».
  const placeOfGroup = (key: string) => {
    const g = groups.find((x) => x.key === key && x.kind !== 'evening');
    if (!g) return null;
    if (g.kind === 'project') return { project_id: g.project!.id, area_id: null };
    if (g.kind === 'area') return { project_id: null, area_id: g.area!.id };
    return { project_id: null, area_id: null };
  };
  // Группа-цель подсвечена, когда бросок переносит задачу в другую дневную группу (другой проект или из «Вечером»).
  const dv = useDnd()?.view;
  const targetGroup = !flat && dv?.over && !dv.faded && dv.over.list !== dv.origin.list && dv.over.list !== 'today:evening'
    ? dv.over.list.replace(/^today:/, '') : null;
  const homeOf = (id: string) => {
    if (flat) return 'flat';
    const known = dayGroupOf.get(id);
    if (known) return known;
    const t = store.tasks.find((x) => x.id === id);
    return t?.project_id ?? t?.area_id ?? 'none';
  };
  const list = store.tasks.filter((t) => isListed(t) && isToday(t, today));
  // Суммы — по набору «день» (26): выполненное сегодня не выпадает из цифр после переноса в Журнал.
  const dayTasks = todayDayTasks(store.tasks, today);

  // В «Сегодня» новая задача — с датой сегодня; под выделенной — в её же группе.
  useNewTaskContext({
    defaults: { when_date: today },
    list,
    inheritFromSelected: ['project_id', 'area_id', 'when_evening'],
  });

  // Плашка «Новые задачи · N» (п. 9): задачи, пришедшие сами; «OK» гасит все точки разом.
  const newCount = list.filter((t) => isNewTask(t, today, store.settings.today_ack_at)).length;
  const ack = () => store.patchSettings({ today_ack_at: new Date().toISOString() });

  const hasDraftTop = !!ed.draft && ed.draft.afterId === null;
  // Пункт 2: последняя строка группы уводит заголовок — группа уходит целиком; новая группа раскрывается.
  // Смена вида «По проектам / Списком» — без этого (пункт 5).
  const groupEntries = usePresence(groups, groupKey, { scope: flat ? 'list' : 'projects' });
  const firstIsNone = groups[0]?.kind === 'none';
  // Пункт 5: плашка переключателя переезжает, список проявляется в новом виде.
  const segPlate = useSegPlate(flat ? 'list' : 'projects');
  const listFade = useFadeOnChange(flat ? 'list' : 'projects');

  return (
    <>
      <BadgeHeader icon="today" title="Сегодня" lime right={dayTasks.length > 0 ? <TodaySumBlock {...todaySums(dayTasks)} /> : undefined} />

      <div className="view-row">
        <div className="events-slot">
          <Icon name="when" size={16} color="#8E9289" />
          <span>События календаря — появятся на этапе 3</span>
        </div>
        <div className="seg mo-seg" role="group" aria-label="Вид" ref={segPlate.seg}>
          <span className="mo-seg-plate" aria-hidden="true" ref={segPlate.plate} />
          <button type="button" aria-pressed={!flat} onClick={() => choose('projects')}>По проектам</button>
          <button type="button" aria-pressed={flat} onClick={() => choose('list')}>Списком</button>
        </div>
      </div>

      {newCount > 0 && (
        <div className={'new-banner' + (phone ? ' nb-phone' : '')} role="status">
          <span className="new-dot" aria-hidden="true" />
          <span className="new-banner-title">Новые задачи · {newCount}</span>
          {!phone && <span className="new-banner-hint">пришли сами: наступила дата или копия повтора</span>}
          <button type="button" className="new-banner-ok" onClick={ack}>OK</button>
        </div>
      )}

      {groups.length === 0 && !hasDraftTop ? (
        <div className="empty">
          <span className="empty-badge"><Icon name="today" size={30} color="#3D6A00" /></span>
          <span className="empty-title">На сегодня ничего нет</span>
          <span className="empty-hint">Перенесите задачи из Входящих или проектов либо нажмите {phone ? '«+»' : 'N'}, чтобы создать новую</span>
        </div>
      ) : (
        <div className="groups mo-gaps" ref={listFade}>
          {hasDraftTop && !firstIsNone && <TaskList tasks={[]} draftHere />}
          {groupEntries.map(({ key, item: g, exiting, entering }, i) => (
            <PresenceItem key={key} flipKey={'g:' + key} exiting={exiting} entering={entering}>
            <section className={'group' + (targetGroup === g.key ? ' drop-group' : '')}>
              {g.kind === 'project' && g.project && (
                <div className="group-head">
                  <Ring size={18} progress={projectProgress(store, g.project.id)} done={g.project.status === 'completed'} />
                  <h2><Link to={`/project/${g.project.id}`}>{g.project.name || 'Новый проект'}</Link></h2>
                  {g.project.is_quest && <span className="quest-tag"><Icon name="quest" size={12} color="#3D6A00" width={2.2} />квест</span>}
                </div>
              )}
              {g.kind === 'area' && g.area && (
                <div className="group-head">
                  <Icon name="area" size={18} color="#5F635C" />
                  <h2><Link to={`/area/${g.area.id}`}>{g.area.name || 'Новая область'}</Link></h2>
                </div>
              )}
              {g.kind === 'evening' && (
                <div className="group-head">
                  <Icon name="evening" size={18} width={1.9} />
                  <h2>Вечером</h2>
                </div>
              )}
              <TaskList tasks={g.tasks} draftHere={i === 0 && g.kind === 'none'}
                mode={{ showProject: flat || g.kind === 'evening', newDots: true }} drag={drops.today(g.key, homeOf, placeOfGroup)} />
            </section>
            </PresenceItem>
          ))}
        </div>
      )}
    </>
  );
}
