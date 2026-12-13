-- QG Archiva : base temps réel (projet Supabase cloud gratuit, séparé de la base d'Archiva).
-- À coller une fois dans Supabase > SQL Editor > Run. Remplace CHANGE-MOI tout en bas par ton code de pilotage.

create table if not exists public.qg (
  id   text primary key,               -- agent:<id>, fil, tableau, relais, commandes
  data jsonb not null default '{}'::jsonb,
  maj  timestamptz not null default now()
);
alter table public.qg enable row level security;
drop policy if exists "lecture du QG" on public.qg;
create policy "lecture du QG" on public.qg for select to anon, authenticated using (true);
-- Aucune politique d'écriture : seul le relais du PC (clé service_role, jamais publiée) écrit dans qg.

do $$ begin
  alter publication supabase_realtime add table public.qg;
exception when duplicate_object then null; end $$;

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.qg_secret (
  id int primary key default 1 check (id = 1),
  code_hash text not null
);
alter table public.qg_secret enable row level security; -- aucune politique : illisible depuis le site

-- Pause et message au PDG depuis le site, protégés par le code de pilotage.
create or replace function public.qg_commande(code text, p_pause boolean, p_consigne text default null)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare h text; actuel jsonb;
begin
  select code_hash into h from public.qg_secret where id = 1;
  if h is null or encode(extensions.digest(code, 'sha256'), 'hex') <> h then
    perform pg_sleep(1);
    raise exception 'code refusé';
  end if;
  select data into actuel from public.qg where id = 'commandes';
  insert into public.qg(id, data, maj) values ('commandes', jsonb_build_object(
      'pause', coalesce(p_pause, false),
      'consigne', left(coalesce(p_consigne, actuel->>'consigne', ''), 1000),
      'maj', case when p_consigne is null then coalesce((actuel->>'maj')::bigint, 0)
                  else (extract(epoch from now()) * 1000)::bigint end), now())
  on conflict (id) do update set data = excluded.data, maj = now();
end $$;
revoke all on function public.qg_commande(text, boolean, text) from public;
grant execute on function public.qg_commande(text, boolean, text) to anon, authenticated;

-- Ton code de pilotage (long, à garder pour toi) :
insert into public.qg_secret(id, code_hash)
values (1, encode(extensions.digest('CHANGE-MOI', 'sha256'), 'hex'))
on conflict (id) do update set code_hash = excluded.code_hash;
