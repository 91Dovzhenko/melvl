-- ME:LVL — пружина дня (37_ТЗ, раздел 2).
-- Применить: Supabase → SQL Editor → вставить файл целиком → Run. До публикации приложения.
-- tasks.spring_date — день, на который задача назначена пружиной; null — не пружина. Одна на день у владельца.
-- «День прошёл — пометка снята» не хранится: приложение смотрит на spring_date >= сегодня.
-- RLS, updated_at и Realtime у tasks и settings уже есть (0001) — новых политик не нужно.

alter table public.tasks add column if not exists spring_date date;
alter table public.settings add column if not exists spring_place text not null default 'top';
alter table public.settings drop constraint if exists settings_spring_place_chk;
alter table public.settings add constraint settings_spring_place_chk check (spring_place in ('top', 'list'));

create unique index if not exists tasks_spring_uniq on public.tasks (owner, spring_date) where spring_date is not null;

create or replace function public.tasks_spring() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.spring_date is null then return new; end if;
  -- Перенесли на другой день, на вечер, в «Когда-нибудь» или сделали шаблоном повтора — уже не пружина.
  if new.is_template or new.someday or new.when_evening or new.when_date is distinct from new.spring_date then
    new.spring_date := null;
    return new;
  end if;
  -- Новая пружина заменяет прежнюю на этот день (в том числе выполненную и удалённую).
  update public.tasks set spring_date = null
   where owner = new.owner and spring_date = new.spring_date and id <> new.id;
  return new;
end $$;

drop trigger if exists t_tasks_spring on public.tasks;
create trigger t_tasks_spring
  before insert or update of spring_date, when_date, when_evening, someday, is_template on public.tasks
  for each row execute function public.tasks_spring();
