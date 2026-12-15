-- Private schema for the Terlipupkin story page. Read only by the edge function "terlipupkin-ai".
create schema terlipupkin;
revoke all on schema terlipupkin from public;

create table terlipupkin.settings (
  id smallint primary key default 1 check (id = 1),
  gemini_key text,
  home_code text check (length(btrim(home_code)) >= 6),
  failed_attempts int not null default 0,
  locked_until timestamptz
);
comment on table terlipupkin.settings is 'One row: Gemini API key and the home code that unlocks it on the page';
comment on column terlipupkin.settings.home_code is 'Family password typed on the page, at least 6 characters';
alter table terlipupkin.settings enable row level security;
revoke all on terlipupkin.settings from public, anon, authenticated;
insert into terlipupkin.settings (id) values (1);

-- Checks the home code; 10 wrong tries in a row lock access for 10 minutes
create function terlipupkin.check_code(p_code text) returns text
language plpgsql set search_path = '' as $$
declare s terlipupkin.settings;
begin
  select * into s from terlipupkin.settings where id = 1 for update;
  if s.id is null or btrim(coalesce(s.home_code, '')) = '' or btrim(coalesce(s.gemini_key, '')) = '' then
    return 'unset';
  end if;
  if s.locked_until > now() then return 'locked'; end if;
  if btrim(coalesce(p_code, '')) = btrim(s.home_code) then
    if s.failed_attempts > 0 then
      update terlipupkin.settings set failed_attempts = 0, locked_until = null where id = 1;
    end if;
    return 'ok';
  end if;
  update terlipupkin.settings set
    failed_attempts = case when s.failed_attempts >= 9 then 0 else s.failed_attempts + 1 end,
    locked_until = case when s.failed_attempts >= 9 then now() + interval '10 minutes' end
  where id = 1;
  return 'bad';
end $$;
revoke all on function terlipupkin.check_code(text) from public, anon, authenticated;
