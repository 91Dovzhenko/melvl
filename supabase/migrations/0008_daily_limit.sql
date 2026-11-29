-- ME:LVL — дневной лимит часов у проекта и области (28_ТЗ, раздел 2).
-- Применить: Supabase → SQL Editor → вставить файл целиком → Run.
-- daily_limit_min — лимит «в день» в минутах (6:00 = 360); null — не задан. Значение по умолчанию null,
-- существующие строки не меняются. Перебор не хранится — считается в приложении (src/lib/limits.ts).
-- RLS (owner = auth.uid()), триггер updated_at и Realtime у projects и areas уже есть (0001) — новых политик не нужно.

alter table public.projects add column if not exists daily_limit_min integer;
alter table public.projects drop constraint if exists projects_daily_limit_chk;
alter table public.projects add constraint projects_daily_limit_chk
  check (daily_limit_min is null or daily_limit_min between 1 and 1440);

alter table public.areas add column if not exists daily_limit_min integer;
alter table public.areas drop constraint if exists areas_daily_limit_chk;
alter table public.areas add constraint areas_daily_limit_chk
  check (daily_limit_min is null or daily_limit_min between 1 and 1440);
