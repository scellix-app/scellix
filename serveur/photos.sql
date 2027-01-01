-- Photos d'items partagées volontairement. Une par compte et par item, image JPEG réduite, sans identifiant visible.
create table public.photos_items (
  id uuid primary key default gen_random_uuid(),
  pid integer not null check (pid > 0),
  user_id uuid not null references auth.users(id) on delete cascade,
  image bytea not null check (octet_length(image) between 500 and 200000),
  le timestamptz not null default now(),
  unique (pid, user_id)
);
create index photos_items_user on public.photos_items (user_id);
create table public.photos_signalements (
  photo uuid not null references public.photos_items(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (photo, user_id)
);
create index photos_signalements_user on public.photos_signalements (user_id);
alter table public.photos_items enable row level security;
alter table public.photos_signalements enable row level security;
revoke all on public.photos_items, public.photos_signalements from public, anon, authenticated;

create function public.partager_photo(item integer, image text) returns uuid language plpgsql security definer set search_path = '' as $$
declare moi uuid := auth.uid(); b bytea; r uuid;
begin
  if moi is null then raise exception 'connexion requise' using errcode = '42501'; end if;
  if item is null or item < 1 or image is null or length(image) > 270000 then raise exception 'photo invalide'; end if;
  b := decode(image, 'base64');
  if octet_length(b) not between 500 and 200000 or substring(b from 1 for 3) <> '\xffd8ff'::bytea then raise exception 'photo invalide'; end if;
  if (select count(*) from public.photos_items where user_id = moi) >= 300 then raise exception 'limite atteinte'; end if;
  delete from public.photos_items where pid = item and user_id = moi;
  insert into public.photos_items (pid, user_id, image) values (item, moi, b) returning id into r;
  return r;
end $$;

create function public.retirer_photo(item integer) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'connexion requise' using errcode = '42501'; end if;
  delete from public.photos_items where pid = item and user_id = auth.uid();
end $$;

-- Une photo par item : la mienne d'abord, sinon la plus ancienne. Masquée pour qui la signale, et pour tous dès 2 signalements.
create function public.lire_photos(pids integer[]) returns table(i integer, f uuid, m boolean) language sql stable security definer set search_path = '' as $$
  select distinct on (p.pid) p.pid, p.id, coalesce(p.user_id = auth.uid(), false)
  from public.photos_items p
  where p.pid = any(pids[1:200])
    and (coalesce(p.user_id = auth.uid(), false) or (
      (select count(*) from public.photos_signalements s where s.photo = p.id) < 2
      and not exists (select 1 from public.photos_signalements s where s.photo = p.id and s.user_id = auth.uid())))
  order by p.pid, coalesce(p.user_id = auth.uid(), false) desc, p.le
$$;
create function public.lire_photo(photo uuid) returns text language sql stable security definer set search_path = '' as $$
  select translate(encode(p.image, 'base64'), E'\n', '') from public.photos_items p where p.id = photo
    and (coalesce(p.user_id = auth.uid(), false) or (select count(*) from public.photos_signalements s where s.photo = p.id) < 2)
$$;
create function public.mes_photos() returns table(i integer, f uuid) language sql stable security definer set search_path = '' as $$
  select p.pid, p.id from public.photos_items p where p.user_id = auth.uid() order by p.le desc limit 300
$$;
create function public.signaler_photo(f uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'connexion requise' using errcode = '42501'; end if;
  insert into public.photos_signalements (photo, user_id) select p.id, auth.uid() from public.photos_items p where p.id = f and p.user_id <> auth.uid() on conflict do nothing;
end $$;
revoke all on function public.partager_photo(integer, text), public.retirer_photo(integer), public.lire_photos(integer[]), public.lire_photo(uuid), public.mes_photos(), public.signaler_photo(uuid) from public, anon, authenticated;
grant execute on function public.lire_photos(integer[]), public.lire_photo(uuid) to anon, authenticated;
grant execute on function public.partager_photo(integer, text), public.retirer_photo(integer), public.mes_photos(), public.signaler_photo(uuid) to authenticated;
