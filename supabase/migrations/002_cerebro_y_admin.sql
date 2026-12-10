-- Administradores preautorizados: al registrarse con este correo, la cuenta nace como admin
create table public.fv_admins_invitados (email text primary key);
alter table public.fv_admins_invitados enable row level security;
revoke all on public.fv_admins_invitados from anon, authenticated;
insert into public.fv_admins_invitados values ('israel.esperanza.h@gmail.com');

create or replace function public.fv_nuevo_usuario()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.fv_perfiles (id, email, es_admin)
  values (new.id, new.email,
          exists (select 1 from public.fv_admins_invitados a where lower(a.email) = lower(new.email)))
  on conflict (id) do nothing;
  return new;
end $$;
revoke all on function public.fv_nuevo_usuario() from public, anon, authenticated;

-- Plan del director guardado con cada video
alter table public.fv_trabajos add column estilo text, add column plan jsonb;
grant select (estilo, plan) on public.fv_trabajos to authenticated;

-- Bitácora de planes para limitar el uso del director
create table public.fv_planes (
  id      bigserial primary key,
  usuario uuid not null references public.fv_perfiles on delete cascade,
  creado  timestamptz not null default now()
);
create index fv_planes_usuario_idx on public.fv_planes (usuario, creado desc);
alter table public.fv_planes enable row level security;
revoke all on public.fv_planes from anon, authenticated;

-- fv_reservar: igual que en 001, ahora también guarda p_datos->>'estilo' en fv_trabajos.estilo
-- (ver la definición completa aplicada en el proyecto).
