-- 待办清单 · Supabase 数据库结构
-- 在 Supabase 控制台的 SQL Editor 里整段粘贴并运行一次。
-- 设计原则:每份清单(list)有自己的成员;所有数据都按清单隔离,
-- 由数据库的行级权限(RLS)在服务器上检查,不是只在界面上隐藏。

-- ---------- 用户资料 ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null default '',
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, name)
  values (new.id, coalesce(nullif(new.raw_user_meta_data->>'name',''), split_part(new.email,'@',1)))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- 清单、成员、加入申请 ----------
create table if not exists public.lists (
  id text primary key,
  name text not null check (char_length(name) between 1 and 40),
  emoji text not null default '📋',
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.list_members (
  list_id text not null references public.lists(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','member')),
  joined_at timestamptz not null default now(),
  primary key (list_id, user_id)
);

create table if not exists public.list_requests (
  list_id text not null references public.lists(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','approved','declined')),
  created_at timestamptz not null default now(),
  primary key (list_id, user_id)
);

-- ---------- 清单里的所有数据(任务、想做、留言、打卡、动态、分类、主题……) ----------
create table if not exists public.docs (
  list_id text not null references public.lists(id) on delete cascade,
  coll text not null,
  id text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (list_id, coll, id)
);

-- ---------- 只属于自己的数据(私人清单):连创建者也看不到 ----------
create table if not exists public.private_docs (
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  coll text not null,
  id text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (owner, coll, id)
);

-- ---------- 权限辅助函数 ----------
create or replace function public.is_member(l text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.list_members where list_id = l and user_id = auth.uid())
$$;

create or replace function public.is_owner(l text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.list_members where list_id = l and user_id = auth.uid() and role = 'owner')
$$;

-- 新建清单后,自动把创建者加为 owner 成员
create or replace function public.add_owner_member() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.list_members (list_id, user_id, role) values (new.id, new.owner, 'owner')
  on conflict do nothing;
  return new;
end $$;

drop trigger if exists on_list_created on public.lists;
create trigger on_list_created after insert on public.lists
  for each row execute function public.add_owner_member();

-- 申请加入时,对方只需要知道清单码;这个函数只告诉申请人清单的名字,不泄露别的
create or replace function public.request_join(code text) returns text
language plpgsql security definer set search_path = public as $$
declare lname text;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select name into lname from public.lists where id = code;
  if lname is null then raise exception 'list not found'; end if;
  if exists (select 1 from public.list_members where list_id = code and user_id = auth.uid()) then
    return lname;
  end if;
  insert into public.list_requests (list_id, user_id, status) values (code, auth.uid(), 'pending')
  on conflict (list_id, user_id) do update set status = 'pending', created_at = now();
  return lname;
end $$;

-- 创建者同意或拒绝申请
create or replace function public.answer_request(code text, who uuid, accept boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner(code) then raise exception 'only the owner can answer'; end if;
  if accept then
    insert into public.list_members (list_id, user_id, role) values (code, who, 'member') on conflict do nothing;
    update public.list_requests set status = 'approved' where list_id = code and user_id = who;
  else
    update public.list_requests set status = 'declined' where list_id = code and user_id = who;
  end if;
end $$;

-- 创建者移除成员(不能移除自己)
create or replace function public.remove_member(code text, who uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner(code) then raise exception 'only the owner can remove'; end if;
  if who = auth.uid() then raise exception 'owner cannot be removed'; end if;
  delete from public.list_members where list_id = code and user_id = who;
  update public.list_requests set status = 'declined' where list_id = code and user_id = who;
end $$;

-- 创建者或成员能看到同一份清单里其他人的名字;创建者也能看到申请人的名字
create or replace function public.can_see_profile(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p = auth.uid()
    or exists (select 1 from public.list_members a join public.list_members b on a.list_id = b.list_id
               where a.user_id = auth.uid() and b.user_id = p)
    or exists (select 1 from public.list_requests r join public.list_members m on m.list_id = r.list_id
               where r.user_id = p and m.user_id = auth.uid() and m.role = 'owner')
$$;

-- ---------- 行级权限 ----------
alter table public.profiles      enable row level security;
alter table public.lists         enable row level security;
alter table public.list_members  enable row level security;
alter table public.list_requests enable row level security;
alter table public.docs          enable row level security;
alter table public.private_docs  enable row level security;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated using (public.can_see_profile(id));
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists lists_select on public.lists;
create policy lists_select on public.lists for select to authenticated using (public.is_member(id) or owner = auth.uid());
drop policy if exists lists_insert on public.lists;
create policy lists_insert on public.lists for insert to authenticated with check (owner = auth.uid());
drop policy if exists lists_update on public.lists;
create policy lists_update on public.lists for update to authenticated using (public.is_owner(id)) with check (public.is_owner(id));
drop policy if exists lists_delete on public.lists;
create policy lists_delete on public.lists for delete to authenticated using (public.is_owner(id));

drop policy if exists members_select on public.list_members;
create policy members_select on public.list_members for select to authenticated using (public.is_member(list_id));
drop policy if exists members_leave on public.list_members;
create policy members_leave on public.list_members for delete to authenticated using (user_id = auth.uid() and role <> 'owner');

drop policy if exists requests_select on public.list_requests;
create policy requests_select on public.list_requests for select to authenticated using (user_id = auth.uid() or public.is_owner(list_id));

drop policy if exists docs_all on public.docs;
create policy docs_all on public.docs for all to authenticated
  using (public.is_member(list_id)) with check (public.is_member(list_id));

drop policy if exists private_all on public.private_docs;
create policy private_all on public.private_docs for all to authenticated
  using (owner = auth.uid()) with check (owner = auth.uid());

-- ---------- 接口权限:匿名用户什么都碰不到 ----------
revoke all on all tables in schema public from anon, authenticated;
revoke execute on function public.request_join(text), public.answer_request(text, uuid, boolean), public.remove_member(text, uuid),
  public.is_member(text), public.is_owner(text), public.can_see_profile(uuid) from public, anon;
grant usage on schema public to authenticated;
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.lists to authenticated;
grant select, delete on public.list_members to authenticated;
grant select on public.list_requests to authenticated;
grant select, insert, update, delete on public.docs to authenticated;
grant select, insert, update, delete on public.private_docs to authenticated;
grant execute on function public.request_join(text) to authenticated;
grant execute on function public.answer_request(text, uuid, boolean) to authenticated;
grant execute on function public.remove_member(text, uuid) to authenticated;
grant execute on function public.is_member(text) to authenticated;
grant execute on function public.is_owner(text) to authenticated;
grant execute on function public.can_see_profile(uuid) to authenticated;

-- ---------- 实时同步 ----------
alter table public.docs replica identity full;
alter table public.lists replica identity full;
alter table public.list_members replica identity full;
alter table public.list_requests replica identity full;
alter table public.private_docs replica identity full;

do $$ begin
  begin alter publication supabase_realtime add table public.docs; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.lists; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.list_members; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.list_requests; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.private_docs; exception when duplicate_object then null; end;
end $$;
