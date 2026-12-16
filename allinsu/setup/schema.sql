-- 올인슈 업무 프로그램 DB 구조 (Supabase SQL Editor에 통째로 붙여넣고 Run)
create extension if not exists pg_trgm;

-- 계정 ---------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  login text unique not null,
  name text not null,
  role text not null default 'member' check (role in ('admin','member')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from profiles where id = auth.uid() and role = 'admin' and active)
$$;
create or replace function public.is_active() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from profiles where id = auth.uid() and active)
$$;

-- 새 로그인 계정이 생기면 profiles 자동 생성
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles(id, login, name, role)
  values (new.id,
          coalesce(new.raw_user_meta_data->>'login', split_part(new.email,'@',1)),
          coalesce(new.raw_user_meta_data->>'name', split_part(new.email,'@',1)),
          'member')  -- 관리자 지정은 관리자 기능(서버)에서만
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- 업무 데이터 ---------------------------------------------------------
create table if not exists public.customers (
  id bigint generated always as identity primary key,
  owner uuid not null default auth.uid() references profiles(id),
  name text not null,
  ceo text, biz text, phone text, email text, addr text, source text,
  next_contact date, memo text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.cases (
  id bigint generated always as identity primary key,
  owner uuid not null default auth.uid() references profiles(id),
  writer uuid default auth.uid() references profiles(id),
  customer_id bigint references customers(id) on delete set null,
  received date not null default (now() at time zone 'Asia/Seoul')::date,
  channel text,
  status text not null default '요청' check (status in ('요청','진행 중','보류','완료','취소')),
  kind text not null default '신규' check (kind in ('신규','갱신','장기재물','장기인보험')),
  ins_type text,
  company text not null,
  contact text, phone text, email text, request text,
  insurer text, insurer_person text, policy_no text,
  premium bigint not null default 0,
  contract_date date, expiry date, pay_years text, term text,
  docs_sent jsonb,
  renew_of bigint references cases(id) on delete set null,
  next_contact date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists cases_owner_idx on cases(owner);
create index if not exists cases_expiry_idx on cases(expiry);
create index if not exists cases_email_idx on cases(lower(email));

create table if not exists public.quotes (
  id bigint generated always as identity primary key,
  owner uuid not null default auth.uid() references profiles(id),
  customer_id bigint references customers(id) on delete cascade,
  case_id bigint references cases(id) on delete set null,
  rows jsonb not null,
  memo text,
  created_at timestamptz not null default now()
);

create table if not exists public.logs (
  id bigint generated always as identity primary key,
  owner uuid not null default auth.uid() references profiles(id),
  customer_id bigint references customers(id) on delete cascade,
  case_id bigint references cases(id) on delete cascade,
  kind text not null default '메모',
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.mails (
  id bigint generated always as identity primary key,
  owner uuid not null default auth.uid() references profiles(id),
  case_id bigint references cases(id) on delete set null,
  customer_id bigint references customers(id) on delete set null,
  direction text not null check (direction in ('out','in')),
  addr text, subject text, body text,
  docs jsonb, doc_check jsonb,
  message_id text unique,
  status text, error text,
  read boolean not null default false,
  done boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.files (
  id bigint generated always as identity primary key,
  owner uuid not null default auth.uid() references profiles(id),
  customer_id bigint references customers(id) on delete cascade,
  case_id bigint references cases(id) on delete cascade,
  quote_id bigint references quotes(id) on delete cascade,
  mail_id bigint references mails(id) on delete cascade,
  kind text not null default '기타' check (kind in ('견적','증권','회신','청구','기타','양식')),
  path text not null,
  name text not null,
  size bigint,
  created_at timestamptz not null default now()
);

-- 약관 보관함 (조직 공용) ---------------------------------------------
create table if not exists public.terms (
  id bigint generated always as identity primary key,
  name text not null,
  pages int,
  uploaded_by uuid default auth.uid() references profiles(id),
  created_at timestamptz not null default now()
);
create table if not exists public.term_chunks (
  id bigint generated always as identity primary key,
  term_id bigint not null references terms(id) on delete cascade,
  page int, art text, tx text not null, flat text not null
);
create index if not exists term_chunks_flat_trgm on term_chunks using gin (flat gin_trgm_ops);

-- AI 사용량, 설정 ------------------------------------------------------
create table if not exists public.ai_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id),
  kind text not null,
  tin int default 0, tout int default 0,
  cost numeric(10,5) default 0,
  created_at timestamptz not null default now()
);
create table if not exists public.settings (
  key text primary key,
  value jsonb
);

-- updated_at 자동 갱신
create or replace function public.touch() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists customers_touch on customers;
create trigger customers_touch before update on customers for each row execute function touch();
drop trigger if exists cases_touch on cases;
create trigger cases_touch before update on cases for each row execute function touch();

-- 약관 검색
create or replace function public.search_terms(words text[], lim int default 5)
returns table(id bigint, term_name text, page int, art text, tx text, score int)
language sql stable security invoker as $$
  select c.id, t.name, c.page, c.art, c.tx,
    (select coalesce(sum(case when c.flat like '%'||w||'%' then 10 + least(4, (length(c.flat) - length(replace(c.flat, w, ''))) / greatest(length(w),1)) else 0 end),0)
       from unnest(words) w)::int
    + (case when c.flat like '%보상하지않는%' and exists(select 1 from unnest(words) w where w in ('면책','보상하지','안되','안돼')) then 3 else 0 end) as score
  from term_chunks c join terms t on t.id = c.term_id
  where exists (select 1 from unnest(words) w where c.flat like '%'||w||'%')
  order by score desc
  limit lim
$$;

-- 보안 규칙 (RLS) -----------------------------------------------------
alter table profiles enable row level security;
alter table customers enable row level security;
alter table cases enable row level security;
alter table quotes enable row level security;
alter table logs enable row level security;
alter table mails enable row level security;
alter table files enable row level security;
alter table terms enable row level security;
alter table term_chunks enable row level security;
alter table ai_usage enable row level security;
alter table settings enable row level security;

drop policy if exists p_profiles_read on profiles;
create policy p_profiles_read on profiles for select to authenticated using (is_active());

do $$
declare t text;
begin
  foreach t in array array['customers','cases','quotes','logs','mails'] loop
    execute format('drop policy if exists p_%1$s_all on %1$s', t);
    execute format('drop policy if exists p_%1$s_sel on %1$s', t);
    execute format('drop policy if exists p_%1$s_ins on %1$s', t);
    execute format('drop policy if exists p_%1$s_upd on %1$s', t);
    execute format('drop policy if exists p_%1$s_del on %1$s', t);
    execute format('create policy p_%1$s_sel on %1$s for select to authenticated using (is_active() and (owner = auth.uid() or is_admin()))', t);
    execute format('create policy p_%1$s_ins on %1$s for insert to authenticated with check (is_active() and (owner = auth.uid() or is_admin()))', t);
    execute format('create policy p_%1$s_upd on %1$s for update to authenticated using (is_active() and (owner = auth.uid() or is_admin())) with check (is_active() and (owner = auth.uid() or is_admin()))', t);
    -- 지우기는 지점장(관리자)만: 실수로 날아가는 것 방지
    execute format('create policy p_%1$s_del on %1$s for delete to authenticated using (is_admin())', t);
  end loop;
end $$;

drop policy if exists p_files_read on files;
create policy p_files_read on files for select to authenticated
  using (is_active() and (owner = auth.uid() or is_admin() or kind = '양식'));
drop policy if exists p_files_write on files;
create policy p_files_write on files for insert to authenticated
  with check (is_active() and (owner = auth.uid() or is_admin()) and (kind <> '양식' or is_admin()));
drop policy if exists p_files_del on files;
create policy p_files_del on files for delete to authenticated
  using (is_admin());

drop policy if exists p_terms_read on terms;
create policy p_terms_read on terms for select to authenticated using (is_active());
drop policy if exists p_terms_ins on terms;
create policy p_terms_ins on terms for insert to authenticated with check (is_active());
drop policy if exists p_terms_del on terms;
create policy p_terms_del on terms for delete to authenticated using (uploaded_by = auth.uid() or is_admin());
drop policy if exists p_chunks_read on term_chunks;
create policy p_chunks_read on term_chunks for select to authenticated using (is_active());
drop policy if exists p_chunks_ins on term_chunks;
create policy p_chunks_ins on term_chunks for insert to authenticated
  with check (is_active() and exists(select 1 from terms t where t.id = term_id and (t.uploaded_by = auth.uid() or is_admin())));

drop policy if exists p_ai_read on ai_usage;
create policy p_ai_read on ai_usage for select to authenticated using (user_id = auth.uid() or is_admin());

drop policy if exists p_ai_ext on ai_usage;
create policy p_ai_ext on ai_usage for insert to authenticated with check (user_id = auth.uid() and kind = 'ext' and cost = 0);

drop policy if exists p_settings_admin on settings;
create policy p_settings_admin on settings for all to authenticated using (is_admin()) with check (is_admin());

-- 최초 관리자: oke 계정을 만든 뒤 아래 한 줄 실행
-- update profiles set role = 'admin', name = '오케' where login = 'oke';

-- 파일 저장소 ----------------------------------------------------------
insert into storage.buckets (id, name, public) values ('files','files', false)
  on conflict (id) do nothing;

drop policy if exists s_files_read on storage.objects;
create policy s_files_read on storage.objects for select to authenticated
  using (bucket_id = 'files' and public.is_active() and ((storage.foldername(name))[1] = auth.uid()::text or (storage.foldername(name))[1] = 'forms' or public.is_admin()));
drop policy if exists s_files_ins on storage.objects;
create policy s_files_ins on storage.objects for insert to authenticated
  with check (bucket_id = 'files' and public.is_active() and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
drop policy if exists s_files_del on storage.objects;
create policy s_files_del on storage.objects for delete to authenticated
  using (bucket_id = 'files' and public.is_admin());

-- 사무실 PC 메일 중계 (2026-12-16)
alter table mails add column if not exists file_ids jsonb;
alter table mails add column if not exists label text;
alter table mails add column if not exists sent_at timestamptz;
drop policy if exists p_settings_relay_read on settings;
create policy p_settings_relay_read on settings for select to authenticated using (key = 'relay_seen');
-- 공동 담당 · 증권 보관 (2026-12-16)
alter table cases add column if not exists team jsonb not null default '[]'::jsonb;
alter table cases add column if not exists team_memo text;
create or replace function public.in_team(t jsonb) returns boolean language sql stable as $f$
  select coalesce(t @> jsonb_build_array(jsonb_build_object('id', auth.uid()::text)), false) $f$;
create or replace function public.case_visible(cid bigint) returns boolean language sql stable security definer set search_path = public as $f$
  select exists(select 1 from cases c where c.id = cid and (c.owner = auth.uid() or public.in_team(c.team) or public.is_admin())) $f$;
create or replace function public.file_visible(p text) returns boolean language sql stable security definer set search_path = public as $f$
  select exists(select 1 from files f where f.path = p and (f.owner = auth.uid() or f.kind = '양식' or (f.case_id is not null and public.case_visible(f.case_id)))) $f$;
drop policy if exists p_cases_sel on cases;
create policy p_cases_sel on cases for select to authenticated using (is_active() and (owner = auth.uid() or is_admin() or in_team(team)));
drop policy if exists p_cases_upd on cases;
create policy p_cases_upd on cases for update to authenticated using (is_active() and (owner = auth.uid() or is_admin() or in_team(team))) with check (is_active() and (owner = auth.uid() or is_admin() or in_team(team)));
drop policy if exists p_logs_sel on logs;
create policy p_logs_sel on logs for select to authenticated using (is_active() and (owner = auth.uid() or is_admin() or (case_id is not null and case_visible(case_id))));
drop policy if exists p_logs_ins on logs;
create policy p_logs_ins on logs for insert to authenticated with check (is_active() and (owner = auth.uid() or is_admin() or (case_id is not null and case_visible(case_id))));
drop policy if exists p_mails_sel on mails;
create policy p_mails_sel on mails for select to authenticated using (is_active() and (owner = auth.uid() or is_admin() or (case_id is not null and case_visible(case_id))));
drop policy if exists p_mails_upd on mails;
create policy p_mails_upd on mails for update to authenticated using (is_active() and (owner = auth.uid() or is_admin() or (case_id is not null and case_visible(case_id)))) with check (is_active());
drop policy if exists p_files_read on files;
create policy p_files_read on files for select to authenticated using (is_active() and (owner = auth.uid() or is_admin() or kind = '양식' or (case_id is not null and case_visible(case_id))));
drop policy if exists p_files_write on files;
create policy p_files_write on files for insert to authenticated with check (is_active() and (owner = auth.uid() or is_admin() or (case_id is not null and case_visible(case_id))) and (kind <> '양식' or is_admin()));
drop policy if exists s_files_read on storage.objects;
create policy s_files_read on storage.objects for select to authenticated
  using (bucket_id = 'files' and public.is_active() and ((storage.foldername(name))[1] = auth.uid()::text or (storage.foldername(name))[1] = 'forms' or public.is_admin() or public.file_visible(name)));
