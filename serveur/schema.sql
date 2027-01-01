-- Scellix : base Supabase. Peut être relancé sans rien effacer.

-- 1. Collections : une ligne par compte, lisible et modifiable par son seul propriétaire.
create table if not exists public.collections (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  donnees jsonb not null check (jsonb_typeof(donnees) = 'object' and octet_length(donnees::text) < 1000000),
  version integer not null default 1,
  maj timestamptz not null default now()
);
alter table public.collections enable row level security;
revoke all on public.collections from public, anon, authenticated;
grant select, insert, update on public.collections to authenticated;
drop policy if exists "sa collection : lire" on public.collections;
drop policy if exists "sa collection : creer" on public.collections;
drop policy if exists "sa collection : modifier" on public.collections;
create policy "sa collection : lire" on public.collections for select to authenticated using (user_id = (select auth.uid()));
create policy "sa collection : creer" on public.collections for insert to authenticated with check (user_id = (select auth.uid()));
create policy "sa collection : modifier" on public.collections for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- 2. Codes-barres communs : une voix par compte et par code. Table jamais lisible directement.
create table if not exists public.codes_voix (
  code text not null check (code ~ '^([0-9]{8}|[0-9]{13})$'),
  pid integer not null check (pid > 0),
  user_id uuid not null references auth.users(id) on delete cascade,
  le timestamptz not null default now(),
  primary key (code, user_id)
);
create index if not exists codes_voix_user on public.codes_voix (user_id);
alter table public.codes_voix enable row level security;
revoke all on public.codes_voix from public, anon, authenticated;

create or replace function public.ean_valide(c text) returns boolean language sql immutable set search_path = '' as $$
  select case when c ~ '^([0-9]{8}|[0-9]{13})$' then
    (select sum(substr(reverse(c), i, 1)::int * case when i % 2 = 0 then 3 else 1 end) % 10 = 0 from generate_series(1, length(c)) i)
  else false end
$$;

-- Envoi d'associations : [{"c":"0820650853449","p":784963}, …]. Réservé aux comptes connectés.
create or replace function public.proposer_codes(liste jsonb) returns integer language plpgsql security definer set search_path = '' as $$
declare moi uuid := auth.uid(); n integer;
begin
  if moi is null then raise exception 'connexion requise' using errcode = '42501'; end if;
  if jsonb_typeof(liste) <> 'array' or jsonb_array_length(liste) > 500 then raise exception 'liste invalide'; end if;
  if (select count(*) from public.codes_voix where user_id = moi) > 5000 then raise exception 'limite atteinte'; end if;
  insert into public.codes_voix (code, pid, user_id)
    select distinct on (x->>'c') x->>'c', (x->>'p')::integer, moi from jsonb_array_elements(liste) x
    where public.ean_valide(x->>'c') and x->>'p' ~ '^[1-9][0-9]{0,8}$'
  on conflict (code, user_id) do update set pid = excluded.pid, le = now() where public.codes_voix.pid <> excluded.pid;
  get diagnostics n = row_count; return n;
end $$;

-- Lecture publique : pour chaque code, l'item qui a le plus de voix (le plus ancien en cas d'égalité). Jamais qui a voté.
create or replace function public.lire_codes(apres text default '', un text default null) returns table (c text, p integer) language sql stable security definer set search_path = '' as $$
  select distinct on (v.code) v.code, v.pid from (
    select code, pid, count(*) voix, min(le) debut from public.codes_voix where code > apres and (un is null or code = un) group by code, pid
  ) v order by v.code, v.voix desc, v.debut limit 1000
$$;

-- 3. Suppression de son propre compte (collection et voix partent avec).
create or replace function public.supprimer_mon_compte() returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'connexion requise' using errcode = '42501'; end if;
  delete from auth.users where id = auth.uid();
end $$;

revoke all on function public.proposer_codes(jsonb), public.lire_codes(text, text), public.supprimer_mon_compte(), public.ean_valide(text) from public, anon, authenticated;
grant execute on function public.lire_codes(text, text) to anon, authenticated;
grant execute on function public.proposer_codes(jsonb), public.supprimer_mon_compte() to authenticated;
