// Моменты роста при отметке задачи (15_ТЗ, п. 4.4; холст — ряд «Моменты роста», Спецификация, разделы 10 и 15).
// Фанфары — только за отметку задачи. Любые другие пересчёты (правка оценки, перенос навыка, синхронизация) — тихо.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useGrowthData, useStore, useToday } from '../lib/store';
import { completeFields } from '../lib/logbook';
import { chapterSummary, hoursSnapshot, taskMoment, type TaskMoment } from '../lib/growth/growth';
import { ChapterSummaryView } from './ChapterSummary';
import { levelInfo } from '../lib/growth/levels';
import { branchName, fmtH } from '../lib/growth/format';
import type { Task } from '../lib/types';
import { SKILL_ICONS } from '../ui/skillIcons';
import { useIsPhone } from '../ui/useIsPhone';
import { fadeOut, momentOut, useGhostExit } from '../lib/motion/pop';
import { auraIn, barFrom, cardIn, riseIn, Roll, useCountUp } from '../lib/motion/growth';

const BRANCH_ICON = 'M6 13.5l6-5 6 5 M6 19.5l6-5 6 5 M12 3v2.5';
const UNDO_ICON = 'M9 14L4 9l5-5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11';

type Hours = {
  kind: 'hours'; taskId: string; skillId: string; skill: string; icon: string;
  /** Часы на чипе: набегают от `from` к `minutes` (повторная отметка, пока плашка видна, — от текущей суммы). */
  from: number; minutes: number;
  /** Полоска навыка: прогресс до следующего уровня — до этой задачи и после; уровень навыка. */
  barFrom: number; bar: number; level: number;
  /** Отмена из плашки: содержимое сменилось на «Задача снова открыта». */
  undone?: boolean;
  /** Смена содержимого на месте (отметка, отмена) и перезапуск таймера (только отметка). */
  ver: number; run: number;
};
type Shown =
  | Hours
  | { kind: 'level'; taskId: string; rows: { kind: string; name: string; level: number; was: number; icon: string; round: boolean; progress: number }[]; note: string }
  | { kind: 'reopened'; skill: string; minutes: number; level: number };

const DURATION = { hours: 6000, level: 8000, reopened: 4000 } as const;
/** Журнал «сразу»: сколько отмеченная строка стоит на месте перед уходом. */
const LOG_DELAY = 600;

type Ctx = { toggle: (task: Task) => void };
const MomentsCtx = createContext<Ctx | null>(null);

export function useTaskToggle() {
  const c = useContext(MomentsCtx);
  if (!c) throw new Error('MomentsProvider not mounted');
  return c.toggle;
}

export function MomentsProvider({ children }: { children: React.ReactNode }) {
  const store = useStore();
  const nav = useNavigate();
  const [shown, setShown] = useState<(Shown & { key: number }) | null>(null);
  const [congrats, setCongrats] = useState<{ level: number; chapter: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const storeRef = useRef(store);
  storeRef.current = store;
  const logTimers = useRef(new Map<string, number>());
  useEffect(() => () => { for (const id of logTimers.current.values()) window.clearTimeout(id); }, []);

  const shownRef = useRef(shown);
  shownRef.current = shown;
  const show = useCallback((s: Shown, key = Date.now()) => {
    window.clearTimeout(timer.current);
    setShown({ ...s, key });
    timer.current = window.setTimeout(() => setShown(null), DURATION[s.kind]);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  /** Снять отметку тихо: уровень откатывается, плашка «Задача снова открыта» — если задача давала часы. */
  const reopen = useCallback((taskId: string) => {
    const s = storeRef.current;
    const m = taskMoment(s, taskId);
    window.clearTimeout(logTimers.current.get(taskId));
    logTimers.current.delete(taskId);
    s.patch('tasks', taskId, { status: 'open', completed_at: null, logged_at: null });
    // Пункт 9: отмена той задачи, чью плашку «+часы» видно, — плашка остаётся, содержимое тихо сменяется, таймер тот же.
    const cur = shownRef.current;
    if (cur && cur.kind === 'hours' && cur.taskId === taskId && !cur.undone) {
      setShown({ ...cur, undone: true, ver: cur.ver + 1, bar: cur.barFrom, barFrom: cur.bar });
      return;
    }
    if (m.kind === 'none') { window.clearTimeout(timer.current); setShown(null); return; }
    show({ kind: 'reopened', skill: s.skills.find((x) => x.id === m.skillId)?.name ?? '', minutes: m.minutes, level: m.skill.from });
  }, [show]);

  const toggle = useCallback((task: Task) => {
    const s = storeRef.current;
    if (task.status === 'completed') { reopen(task.id); return; }
    const fields = completeFields(s.settings.log_mode);
    // Моменты считаем по данным «после отметки» сразу, не дожидаясь обновления состояния.
    const after = { tasks: s.tasks.map((t) => (t.id === task.id ? { ...t, ...fields } as Task : t)), projects: s.projects, skills: s.skills };
    const m = taskMoment(after, task.id);
    // Журнал «сразу» (34_ТЗ, решение 3 дек.): как в Things — галочка дорисовывается, строка стоит LOG_DELAY,
    // потом уходит в Журнал по пункту 2. Сняли отметку за это время — ничего не уходит.
    const { logged_at: loggedAt, ...now } = fields;
    s.patch('tasks', task.id, now);
    if (loggedAt) {
      window.clearTimeout(logTimers.current.get(task.id));
      logTimers.current.set(task.id, window.setTimeout(() => {
        logTimers.current.delete(task.id);
        const cur = storeRef.current.tasks.find((t) => t.id === task.id);
        if (cur && cur.status === 'completed' && !cur.logged_at) storeRef.current.patch('tasks', task.id, { logged_at: loggedAt });
      }, LOG_DELAY));
    }
    // Новый общий уровень — громко: экран поздравления поверх текущего экрана (вместо плашки).
    if (m.kind === 'total') { window.clearTimeout(timer.current); setShown(null); setCongrats({ level: m.total.to, chapter: m.closedChapter! }); return; }
    const view = describe(m, { tasks: s.tasks, projects: s.projects, skills: s.skills }, after, task.id);
    // Пункт 9, прерывание: новая отметка того же навыка, пока плашка «+часы» видна, — плашка остаётся, часы набегают дальше.
    const cur = shownRef.current;
    if (view && view.kind === 'hours' && cur && cur.kind === 'hours' && !cur.undone && cur.skillId === view.skillId) {
      show({ ...view, from: cur.minutes, minutes: cur.minutes + view.minutes, barFrom: cur.bar, ver: cur.ver + 1, run: cur.run + 1 }, cur.key);
      return;
    }
    if (view) show(view); else { window.clearTimeout(timer.current); setShown(null); }
  }, [reopen, show]);

  const close = () => { window.clearTimeout(timer.current); setShown(null); };
  const undo = (taskId: string) => reopen(taskId);

  return (
    <MomentsCtx.Provider value={{ toggle }}>
      {children}
      {congrats && <Congrats level={congrats.level} chapter={congrats.chapter} onClose={() => setCongrats(null)} />}
      {shown && <MomentToast key={shown.key} s={shown} onUndo={undo} onView={() => { close(); nav('/character'); }} />}
    </MomentsCtx.Provider>
  );
}

function describe(m: TaskMoment, before: Parameters<typeof taskMoment>[0], data: Parameters<typeof taskMoment>[0], taskId: string): Shown | null {
  if (m.kind === 'none') return null;
  const sk = data.skills.find((x) => x.id === m.skillId);
  const icon = (sk && SKILL_ICONS[sk.icon]) || SKILL_ICONS.target || '';
  const name = sk?.name ?? '';
  const h = hoursSnapshot(data);
  const skillNow = levelInfo('skill', h.skill.get(m.skillId) ?? 0);
  const branchNow = levelInfo('branch', h.branch.get(m.branch) ?? 0);
  if (m.kind === 'hours') {
    const was = levelInfo('skill', hoursSnapshot(before).skill.get(m.skillId) ?? 0);
    return { kind: 'hours', taskId, skillId: m.skillId, skill: name, icon, from: 0, minutes: m.minutes,
      barFrom: was.progress, bar: skillNow.progress, level: skillNow.level, ver: 0, run: 0 };
  }
  const rows: Extract<Shown, { kind: 'level' }>['rows'] = [];
  if (m.skill.to > m.skill.from) rows.push({ kind: 'Новый уровень навыка', name, level: m.skill.to, was: m.skill.from, icon, round: true, progress: skillNow.progress });
  if (m.branchLevel.to > m.branchLevel.from) rows.push({ kind: 'Новый уровень ветки', name: branchName(m.branch), level: m.branchLevel.to, was: m.branchLevel.from, icon: BRANCH_ICON, round: false, progress: branchNow.progress });
  // Подпись: навык вырос (или вырос и навык, и ветка) — «до уровня» навыка; выросла только ветка — «до» ветки.
  const plus = '+' + fmtH(m.minutes);
  let note: string;
  if (m.skill.to > m.skill.from || m.branchLevel.to === m.branchLevel.from) {
    const info = skillNow;
    note = `${plus} · до уровня ${info.level + 1} — ${fmtH(info.toNext)}`;
  } else {
    const info = branchNow;
    note = `${plus} ${name} · до ${info.level + 1} — ${fmtH(info.toNext)}`;
  }
  return { kind: 'level', taskId, rows, note };
}

function Glyph({ d, size, color }: { d: string; size: number; color: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ position: 'relative', flexShrink: 0 }}>
      <path d={d} stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function MomentToast({ s, onUndo, onView }: { s: Shown; onUndo: (taskId: string) => void; onView: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  // Уход плашки: opacity и translateY(10px) scale(.97), 200 мс --ease-out (копия-призрак).
  useGhostExit(ref, momentOut);
  if (s.kind === 'hours') return <HoursToast s={s} onUndo={onUndo} root={ref} />;
  if (s.kind === 'reopened') {
    return (
      <div className="moment moment-undo" role="status" ref={ref}>
        <Glyph d={UNDO_ICON} size={16} color="#B4B8B0" />
        <span className="m-col"><span className="m-text">Задача снова открыта</span>
          <span className="m-sub">{s.skill} −{fmtH(s.minutes)}, уровень {s.level}</span></span>
      </div>
    );
  }
  return <LevelToast s={s} onUndo={onUndo} onView={onView} root={ref} />;
}

/**
 * Пункт 9. Плашка «+часы»: часы набегают «+0:00 → +0:30» за 800 мс (+120), полоска навыка дотягивается за 450 (+120).
 * Отмена — полоска возвращается, содержимое гаснет с размытием, «Задача снова открыта» на его месте.
 */
function HoursToast({ s, onUndo, root }: { s: Hours; onUndo: (taskId: string) => void; root: React.RefObject<HTMLDivElement | null> }) {
  const phone = useIsPhone();
  const cnt = useRef<HTMLSpanElement>(null);
  const bar = useRef<HTMLElement>(null);
  useCountUp(cnt, s.undone ? s.minutes : s.from, s.minutes, s.ver, (n) => '+' + fmtH(n));
  useLayoutEffect(() => barFrom(bar.current, s.barFrom, s.bar, 120), [s.ver]); // eslint-disable-line react-hooks/exhaustive-deps
  const track = (w: number) => <span className="tr" style={{ width: w }}><i ref={bar} style={{ width: `${Math.round(s.bar * 100)}%` }} /></span>;
  return (
    <div className="moment moment-hours" role="status" ref={root}>
      <div className={'m-swap' + (s.undone ? ' hide' : '')} aria-hidden={s.undone || undefined}>
        {/* iPhone: без «Сделано» — с полоской иначе не помещается «Отменить» (прототип 9, iPhone). */}
        {!phone && <span className="m-done">Сделано</span>}
        <span className="m-chip"><Glyph d={s.icon} size={13} color="#15171A" />{s.skill} <span ref={cnt} /></span>
        {phone
          ? <span className="m-sk" title={`${s.skill}, ур. ${s.level}`}>{track(32)}</span>
          : <span className="m-sk"><span>ур. {s.level}</span>{track(56)}</span>}
      </div>
      {s.undone && <span className="m-done m-reopened">Задача снова открыта</span>}
      {/* После отмены кнопка гаснет вместе с содержимым (решение Виталия после шага 4). */}
      <button type="button" className={'m-btn m-swap-btn' + (s.undone ? ' hide' : '')} disabled={s.undone} aria-hidden={s.undone || undefined} onClick={() => onUndo(s.taskId)}>Отменить</button>
      <span key={s.run} className="m-timer" aria-hidden="true" style={{ animationDuration: `${DURATION.hours}ms` }} />
    </div>
  );
}

/** Пункт 10. Плашка уровня: число по пружине (+150), ореол вместе с ним, строки через +80; полоски от нуля (+120 к строке). */
function LevelToast({ s, onUndo, onView, root }: { s: Extract<Shown, { kind: 'level' }>; onUndo: (taskId: string) => void; onView: () => void; root: React.RefObject<HTMLDivElement | null> }) {
  const at = (i: number) => 150 + 80 * i;
  useLayoutEffect(() => {
    root.current?.querySelectorAll<HTMLElement>('.m-row').forEach((row, i) => {
      auraIn(row.querySelector('.m-aura'), at(i));
      barFrom(row.querySelector<HTMLElement>('.m-sk i'), 0, s.rows[i]?.progress ?? 0, at(i) + 120);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="moment moment-level" role="status" ref={root}>
      {s.rows.map((r, i) => (
        <div className="m-row" key={r.kind}>
          <span className="m-ico">
            <span className="m-aura" aria-hidden="true" />
            <span className="m-disc" style={{ borderRadius: r.round ? '50%' : 14 }} />
            <Glyph d={r.icon} size={22} color="#C5F25A" />
          </span>
          <span className="m-body">
            <span className="m-kind">{r.kind}</span>
            <span className="m-name">{r.name}<Glyph d="M5 12h14 M13 6l6 6-6 6" size={14} color="#8E9289" /><b>уровень <Roll from={String(r.was)} to={String(r.level)} delay={at(i)} /></b></span>
            <span className="m-sk" style={{ marginTop: 3 }}><span className="tr" style={{ width: 120 }}><i style={{ width: `${Math.round(r.progress * 100)}%` }} /></span></span>
          </span>
        </div>
      ))}
      <div className="m-foot">
        <span className="m-note">{s.note}</span>
        <button type="button" className="m-btn" onClick={() => onUndo(s.taskId)}>Отменить</button>
        <button type="button" className="m-btn lime" onClick={onView}>Посмотреть</button>
      </div>
    </div>
  );
}

const CHARACTER_IMG = `${import.meta.env.BASE_URL}character.png`;

/**
 * Экран поздравления общего уровня: Mac — поверх текущего экрана, персонаж с аурой слева, сводка закрывшейся главы справа.
 * Закрыть: «Готово», крестик ×, Esc — возврат туда, где был.
 */
function Congrats({ level, chapter, onClose }: { level: number; chapter: number; onClose: () => void }) {
  const data = useGrowthData();
  const today = useToday();
  const s = chapterSummary(data, chapter, today);
  const done = useRef<HTMLButtonElement>(null);
  const phone = useIsPhone();
  const root = useRef<HTMLDivElement>(null);
  // Пункт 11 (мера А): затемнение 250 (CSS); герой +60, сводка +110 (320, translateY(8px) scale(.96));
  // уровень по пружине +180; подписи и «Готово» 230 / 275 / 320 / 365. Закрытие — всё вместе гаснет за 160.
  useGhostExit(root, fadeOut);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    cardIn(el.querySelector(phone ? '.pcg-hero' : '.congrats-hero'), phone ? 0 : 60);
    cardIn(el.querySelector(phone ? '.pcg-sheet' : '.sum'), 110);
    ['.kicker', '.ch', '.pts', '.congrats-done'].forEach((sel, i) => riseIn(el.querySelector(sel), 230 + 45 * i));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!phone) done.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, phone]);
  if (phone) {
    // iPhone: тёмный экран с персонажем, ниже белый лист со сводкой (прокрутка); «Готово» закреплена внизу, × — сверху.
    return (
      <div className="pcongrats" role="dialog" aria-modal="true" aria-label="Новый общий уровень" ref={root}>
        <div className="pcg-scroll">
          <div className="pcg-hero">
            <div className="hero-pic sm"><div className="hero-aura" aria-hidden="true" /><div className="hero-floor" aria-hidden="true" /><img src={CHARACTER_IMG} alt="Персонаж" /></div>
            <span className="kicker">Новый общий уровень</span>
            <span className="lvl">Уровень <b><Roll from={String(level - 1)} to={String(level)} delay={180} /></b></span>
            <span className="ch">Глава {chapter} закрыта · начинается глава {chapter + 1}</span>
            <span className="pts">Очки за уровень · скоро</span>
          </div>
          <div className="pcg-sheet">{s && <ChapterSummaryView s={s} framed intro />}</div>
        </div>
        <button type="button" className="congrats-x fixed" aria-label="Закрыть" onClick={onClose}><Glyph d="M6 6l12 12 M18 6L6 18" size={16} color="#15171A" /></button>
        <div className="pcg-foot"><button type="button" ref={done} className="congrats-done wide" onClick={onClose}>Готово</button></div>
      </div>
    );
  }
  return (
    <div className="congrats" role="dialog" aria-modal="true" aria-label="Новый общий уровень" ref={root}>
      <button type="button" className="congrats-x" aria-label="Закрыть (Esc)" title="Закрыть · Esc" onClick={onClose}>
        <Glyph d="M6 6l12 12 M18 6L6 18" size={16} color="#15171A" />
      </button>
      <div className="congrats-hero">
        <div className="hero-pic">
          <div className="hero-aura" aria-hidden="true" />
          <div className="hero-floor" aria-hidden="true" />
          <img src={CHARACTER_IMG} alt="Персонаж" />
        </div>
        <span className="kicker">Новый общий уровень</span>
        <span className="lvl">Уровень <b><Roll from={String(level - 1)} to={String(level)} delay={180} /></b></span>
        <span className="ch">Глава {chapter} закрыта · начинается глава {chapter + 1}</span>
        <span className="pts">Очки за уровень · скоро</span>
        <button type="button" ref={done} className="congrats-done" onClick={onClose}>Готово</button>
      </div>
      {s && <ChapterSummaryView s={s} framed intro />}
    </div>
  );
}
