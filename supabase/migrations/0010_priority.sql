-- ME:LVL — приоритетные задачи (39_ТЗ, раздел 2).
-- Применить: Supabase → SQL Editor → вставить файл целиком → Run. До публикации приложения.
-- tasks.is_priority — задача, без которой день не закрыт; держится, пока её не снимут.
-- settings.priority_place / projects.priority_place — где стоят приоритетные: 'top' — блоком наверху, 'list' — в общем списке.
-- Существующие задачи — не приоритетные; «Сегодня» — блоком, проекты — в общем списке.
-- RLS, updated_at и Realtime у tasks, settings и projects уже есть (0001) — новых политик не нужно.

alter table public.tasks    add column if not exists is_priority boolean not null default false;
alter table public.settings add column if not exists priority_place text not null default 'top';
alter table public.projects add column if not exists priority_place text not null default 'list';
alter table public.settings drop constraint if exists settings_priority_place_chk;
alter table public.settings add constraint settings_priority_place_chk check (priority_place in ('top', 'list'));
alter table public.projects drop constraint if exists projects_priority_place_chk;
alter table public.projects add constraint projects_priority_place_chk check (priority_place in ('top', 'list'));

-- ───────────── Либо приоритетная, либо вечерняя ─────────────
-- Была приоритетной и перенесли на вечер — приоритет снимается. Иначе приоритет главнее: задача становится дневной.
-- Имя раньше t_tasks_spring по алфавиту: пружина проверяется уже после этого правила.
create or replace function public.tasks_priority() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.is_priority and new.when_evening then
    if tg_op = 'UPDATE' and old.is_priority then new.is_priority := false;
    else new.when_evening := false;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists t_tasks_priority on public.tasks;
create trigger t_tasks_priority
  before insert or update of is_priority, when_evening on public.tasks
  for each row execute function public.tasks_priority();

-- ───────────── Копии повторов наследуют приоритет ─────────────
-- Та же функция, что в 0006, плюс is_priority шаблона в копии.
create or replace function public.generate_repeats_for(p_owner uuid, p_today date)
returns int language plpgsql security definer set search_path = public as $$
declare
  r public.repeat_rules;
  t public.tasks;
  nd date;
  nxt date;
  made int := 0;
  cnt int;
begin
  for r in
    select * from public.repeat_rules
    where owner = p_owner and next_date is not null and next_date <= p_today
    for update
  loop
    select * into t from public.tasks where id = r.task_id and deleted_at is null and is_template;
    if not found then continue; end if;

    nd := r.next_date;
    if r.end_date is not null and nd > r.end_date then
      update public.repeat_rules set next_date = null where task_id = r.task_id;
      continue;
    end if;

    if r.kind <> 'after_completion' then
      loop
        nxt := public.repeat_next(r.kind, r.every, r.weekdays, r.month_day, r.anchor_date, nd);
        exit when nxt is null or nxt > p_today or (r.end_date is not null and nxt > r.end_date);
        nd := nxt;
      end loop;
    end if;

    insert into public.tasks (owner, project_id, area_id, title, notes, when_date, when_evening, estimate_min, skill_id,
                              no_skill, sort_order, today_order, repeat_template_id, repeat_date, is_habit, is_priority)
    values (t.owner, t.project_id, t.area_id, t.title, t.notes, nd, t.when_evening, t.estimate_min, t.skill_id,
            t.no_skill, t.sort_order, extract(epoch from now()), t.id, nd, r.is_habit, t.is_priority)
    on conflict (repeat_template_id, repeat_date) where repeat_template_id is not null do nothing;
    get diagnostics cnt = row_count;
    made := made + cnt;

    if r.kind = 'after_completion' then
      nxt := null;
    else
      nxt := public.repeat_next(r.kind, r.every, r.weekdays, r.month_day, r.anchor_date, nd);
      if nxt is not null and r.end_date is not null and nxt > r.end_date then nxt := null; end if;
    end if;
    update public.repeat_rules set next_date = nxt where task_id = r.task_id;
  end loop;
  return made;
end $$;
