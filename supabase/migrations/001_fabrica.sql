-- Fábrica de videos: esquema base
-- Regla de seguridad: el navegador SOLO puede leer lo suyo. Créditos y trabajos
-- se escriben únicamente desde las edge functions (service_role) o funciones
-- security definer con validación propia.

-- ───────── Tarifas (el servidor es la única fuente de verdad del precio)
create table public.fv_tarifas (
  resolucion   text primary key check (resolucion in ('480p','720p','1080p')),
  creditos_seg integer not null check (creditos_seg > 0),
  usd_seg      numeric(8,4) not null check (usd_seg > 0)
);
insert into public.fv_tarifas values
  ('480p', 4, 0.05), ('720p', 7, 0.10), ('1080p', 13, 0.20);

-- ───────── Perfiles
create table public.fv_perfiles (
  id       uuid primary key references auth.users on delete cascade,
  email    text,
  creditos integer not null default 0,
  es_admin boolean not null default false,
  creado   timestamptz not null default now()
);

create or replace function public.fv_nuevo_usuario()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.fv_perfiles (id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end $$;

create trigger fv_al_registrarse after insert on auth.users
  for each row execute function public.fv_nuevo_usuario();

-- ───────── Trabajos
create table public.fv_trabajos (
  id                  uuid primary key default gen_random_uuid(),
  usuario             uuid not null references public.fv_perfiles on delete cascade,
  modo                text not null check (modo in ('texto','imagen','referencias','extender','editar')),
  prompt              text not null check (char_length(prompt) between 3 and 2000),
  prompt_final        text,
  resolucion          text not null references public.fv_tarifas,
  aspecto             text,
  duracion            integer,
  audio               boolean not null default true,
  entradas            jsonb not null default '{}',
  segundos_entrada    numeric(8,2) not null default 0,
  estado              text not null default 'en_cola'
                      check (estado in ('en_cola','procesando','finalizando','listo','error')),
  fal_endpoint        text,
  fal_request_id      text,
  fal_status_url      text,
  fal_response_url    text,
  creditos_reservados integer not null default 0,
  creditos_cobrados   integer,
  costo_usd_est       numeric(10,4) not null default 0,
  salida_path         text,
  duracion_salida     numeric(8,2),
  error               text,
  creado              timestamptz not null default now(),
  actualizado         timestamptz not null default now()
);
create index fv_trabajos_usuario_idx on public.fv_trabajos (usuario, creado desc);
create index fv_trabajos_estado_idx  on public.fv_trabajos (estado, creado);

-- ───────── Movimientos de créditos (bitácora)
create table public.fv_movimientos (
  id      bigserial primary key,
  usuario uuid not null references public.fv_perfiles on delete cascade,
  delta   integer not null,
  motivo  text not null,
  trabajo uuid references public.fv_trabajos on delete set null,
  creado  timestamptz not null default now()
);
create index fv_movimientos_usuario_idx on public.fv_movimientos (usuario, creado desc);
create index fv_movimientos_trabajo_idx on public.fv_movimientos (trabajo);

-- ───────── RLS: solo lectura de lo propio
alter table public.fv_tarifas     enable row level security;
alter table public.fv_perfiles    enable row level security;
alter table public.fv_trabajos    enable row level security;
alter table public.fv_movimientos enable row level security;

create policy fv_tarifas_leer    on public.fv_tarifas     for select to authenticated using (true);
create policy fv_perfil_propio   on public.fv_perfiles    for select to authenticated using (id = (select auth.uid()));
create policy fv_trabajo_propio  on public.fv_trabajos    for select to authenticated using (usuario = (select auth.uid()));
create policy fv_mov_propio      on public.fv_movimientos for select to authenticated using (usuario = (select auth.uid()));

-- El navegador no ve las columnas internas de fal
revoke all on public.fv_trabajos from anon, authenticated;
grant select (id, usuario, modo, prompt, prompt_final, resolucion, aspecto, duracion, audio,
              estado, creditos_reservados, creditos_cobrados, salida_path, duracion_salida,
              error, creado, actualizado)
  on public.fv_trabajos to authenticated;
revoke all on public.fv_perfiles, public.fv_movimientos, public.fv_tarifas from anon, authenticated;
grant select on public.fv_perfiles, public.fv_movimientos, public.fv_tarifas to authenticated;

-- ───────── Reservar créditos y crear trabajo (atómico; solo service_role)
create or replace function public.fv_reservar(
  p_usuario uuid, p_creditos integer, p_costo_usd numeric,
  p_tope_usd numeric, p_max_activos integer, p_datos jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_saldo integer; v_activos integer; v_hoy numeric; v_id uuid;
begin
  if p_creditos <= 0 then raise exception 'CREDITOS_INVALIDOS'; end if;
  select creditos into v_saldo from fv_perfiles where id = p_usuario for update;
  if v_saldo is null then raise exception 'SIN_PERFIL'; end if;
  if v_saldo < p_creditos then raise exception 'SALDO_INSUFICIENTE'; end if;

  select count(*) into v_activos from fv_trabajos
   where usuario = p_usuario and estado in ('en_cola','procesando','finalizando');
  if v_activos >= p_max_activos then raise exception 'DEMASIADOS_ACTIVOS'; end if;

  -- Tope global de gasto diario (protege tu cuenta de fal)
  perform pg_advisory_xact_lock(7240001);
  select coalesce(sum(costo_usd_est), 0) into v_hoy from fv_trabajos
   where creado >= (date_trunc('day', now() at time zone 'America/Mexico_City') at time zone 'America/Mexico_City')
     and estado <> 'error';
  if v_hoy + p_costo_usd > p_tope_usd then raise exception 'TOPE_DIARIO'; end if;

  insert into fv_trabajos (usuario, modo, prompt, resolucion, aspecto, duracion, audio,
                           entradas, segundos_entrada, creditos_reservados, costo_usd_est, fal_endpoint)
  values (p_usuario, p_datos->>'modo', p_datos->>'prompt', p_datos->>'resolucion',
          p_datos->>'aspecto', nullif(p_datos->>'duracion','')::integer,
          coalesce((p_datos->>'audio')::boolean, true), coalesce(p_datos->'entradas', '{}'),
          coalesce((p_datos->>'segundos_entrada')::numeric, 0), p_creditos, p_costo_usd,
          p_datos->>'fal_endpoint')
  returning id into v_id;

  update fv_perfiles set creditos = creditos - p_creditos where id = p_usuario;
  insert into fv_movimientos (usuario, delta, motivo, trabajo) values (p_usuario, -p_creditos, 'Reserva', v_id);
  return v_id;
end $$;

-- ───────── Cerrar trabajo: cobra lo real y devuelve la diferencia (idempotente)
create or replace function public.fv_liquidar(
  p_trabajo uuid, p_estado text, p_creditos_finales integer,
  p_costo_usd numeric, p_salida text, p_duracion numeric, p_error text)
returns void language plpgsql security definer set search_path = public as $$
declare t fv_trabajos; v_delta integer;
begin
  select * into t from fv_trabajos where id = p_trabajo for update;
  if t.id is null or t.estado in ('listo','error') then return; end if;
  if p_estado not in ('listo','error') then raise exception 'ESTADO_INVALIDO'; end if;

  v_delta := t.creditos_reservados - coalesce(p_creditos_finales, 0);
  update fv_perfiles set creditos = creditos + v_delta where id = t.usuario;
  if v_delta <> 0 then
    insert into fv_movimientos (usuario, delta, motivo, trabajo)
    values (t.usuario, v_delta,
            case when p_estado = 'error' then 'Devolución por error'
                 when v_delta > 0 then 'Ajuste a duración real'
                 else 'Cargo adicional por duración real' end,
            t.id);
  end if;

  update fv_trabajos set
    estado = p_estado,
    creditos_cobrados = coalesce(p_creditos_finales, 0),
    costo_usd_est = case when p_estado = 'error' then 0 else coalesce(p_costo_usd, costo_usd_est) end,
    salida_path = p_salida, duracion_salida = p_duracion, error = p_error, actualizado = now()
  where id = t.id;
end $$;

-- ───────── Abonar créditos (solo administradores, desde el portal)
create or replace function public.fv_admin_abonar(p_email text, p_creditos integer)
returns integer language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_saldo integer;
begin
  if not exists (select 1 from fv_perfiles where id = auth.uid() and es_admin) then
    raise exception 'NO_AUTORIZADO';
  end if;
  if p_creditos = 0 or abs(p_creditos) > 100000 then raise exception 'MONTO_INVALIDO'; end if;
  select id into v_id from fv_perfiles where lower(email) = lower(trim(p_email));
  if v_id is null then raise exception 'USUARIO_NO_ENCONTRADO'; end if;
  update fv_perfiles set creditos = creditos + p_creditos where id = v_id returning creditos into v_saldo;
  insert into fv_movimientos (usuario, delta, motivo) values (v_id, p_creditos, 'Recarga');
  return v_saldo;
end $$;

-- Gasto de hoy para el panel de administración
create or replace function public.fv_admin_resumen()
returns json language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from fv_perfiles where id = auth.uid() and es_admin) then
    raise exception 'NO_AUTORIZADO';
  end if;
  return json_build_object(
    'usd_hoy', (select coalesce(sum(costo_usd_est),0) from fv_trabajos
                 where creado >= (date_trunc('day', now() at time zone 'America/Mexico_City') at time zone 'America/Mexico_City')
                   and estado <> 'error'),
    'videos_hoy', (select count(*) from fv_trabajos
                 where creado >= (date_trunc('day', now() at time zone 'America/Mexico_City') at time zone 'America/Mexico_City')),
    'usuarios', (select count(*) from fv_perfiles),
    'creditos_en_circulacion', (select coalesce(sum(creditos),0) from fv_perfiles));
end $$;

revoke all on function public.fv_reservar(uuid,integer,numeric,numeric,integer,jsonb) from public, anon, authenticated;
revoke all on function public.fv_liquidar(uuid,text,integer,numeric,text,numeric,text) from public, anon, authenticated;
revoke all on function public.fv_nuevo_usuario() from public, anon, authenticated;
grant execute on function public.fv_reservar(uuid,integer,numeric,numeric,integer,jsonb) to service_role;
grant execute on function public.fv_liquidar(uuid,text,integer,numeric,text,numeric,text) to service_role;
revoke all on function public.fv_admin_abonar(text,integer) from public, anon;
revoke all on function public.fv_admin_resumen() from public, anon;
grant execute on function public.fv_admin_abonar(text,integer) to authenticated;
grant execute on function public.fv_admin_resumen() to authenticated;

-- ───────── Almacenamiento privado (sin URLs públicas)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('fv-entradas', 'fv-entradas', false, 104857600,
   array['image/jpeg','image/png','image/webp','video/mp4','video/quicktime','video/webm','audio/mpeg','audio/wav','audio/x-wav']),
  ('fv-salidas',  'fv-salidas',  false, 524288000, array['video/mp4']);

create policy fv_entradas_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'fv-entradas' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy fv_entradas_ver on storage.objects for select to authenticated
  using (bucket_id = 'fv-entradas' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy fv_salidas_ver on storage.objects for select to authenticated
  using (bucket_id = 'fv-salidas' and (storage.foldername(name))[1] = (select auth.uid())::text);
