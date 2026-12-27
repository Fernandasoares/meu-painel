-- Avisos no celular: aparelhos, lembretes e fila de envio
create extension if not exists pg_cron;
create extension if not exists pg_net;
create schema if not exists privado;
revoke all on schema privado from public, anon, authenticated;
create table privado.chaves (id int primary key check (id = 1), segredo text not null, publica text, privada text);
insert into privado.chaves (id, segredo) values (1, encode(extensions.gen_random_bytes(32), 'hex'));

create table public.push_aparelhos (
  endpoint text primary key check (char_length(endpoint) between 20 and 1000 and endpoint like 'https://%'),
  user_id uuid not null references auth.users(id) on delete cascade,
  p256dh text not null check (char_length(p256dh) < 200),
  auth text not null check (char_length(auth) < 100),
  criado timestamptz not null default now()
);
create index push_aparelhos_user on public.push_aparelhos(user_id);
alter table public.push_aparelhos enable row level security;
revoke all on public.push_aparelhos from anon, authenticated;
grant select, delete on public.push_aparelhos to authenticated;
create policy "ver os meus aparelhos" on public.push_aparelhos for select to authenticated using ((select auth.uid()) = user_id);
create policy "tirar os meus aparelhos" on public.push_aparelhos for delete to authenticated using ((select auth.uid()) = user_id);

create table public.lembretes (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null check (char_length(id) between 1 and 90),
  quando timestamptz not null,
  titulo text not null check (char_length(titulo) <= 120),
  texto text not null default '' check (char_length(texto) <= 200),
  destino text not null default '#today' check (destino ~ '^#[a-z]{1,20}$'),
  enviado boolean not null default false,
  primary key (user_id, id)
);
create index lembretes_fila on public.lembretes(quando) where not enviado;
alter table public.lembretes enable row level security;
revoke all on public.lembretes from anon, authenticated;
grant select on public.lembretes to authenticated;
create policy "ver os meus lembretes" on public.lembretes for select to authenticated using ((select auth.uid()) = user_id);

create function public.salvar_aparelho(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'sem conta'; end if;
  -- só serviços de aviso conhecidos, para o servidor não chamar qualquer endereço
  if p_endpoint !~ '^https://([a-z0-9-]+\.)*(push\.apple\.com|googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)/' then raise exception 'endereco invalido'; end if;
  insert into public.push_aparelhos(endpoint, user_id, p256dh, auth) values (p_endpoint, u, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
  delete from public.push_aparelhos where user_id = u and endpoint not in
    (select endpoint from public.push_aparelhos where user_id = u order by criado desc limit 5);
end $$;

create function public.trocar_lembretes(lista jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'sem conta'; end if;
  if jsonb_typeof(lista) <> 'array' or jsonb_array_length(lista) > 150 then raise exception 'lista invalida'; end if;
  delete from public.lembretes where user_id = u and not enviado and quando > now() + interval '1 minute';
  insert into public.lembretes(user_id, id, quando, titulo, texto, destino)
  select distinct on (x->>'id') u, x->>'id', (x->>'quando')::timestamptz, x->>'titulo', coalesce(x->>'texto',''), coalesce(x->>'destino','#today')
  from jsonb_array_elements(lista) x
  where (x->>'quando')::timestamptz between now() and now() + interval '32 days'
  on conflict (user_id, id) do update set quando = excluded.quando, titulo = excluded.titulo, texto = excluded.texto, destino = excluded.destino
    where not public.lembretes.enviado;
end $$;

create function public.push_publica() returns text language sql stable security definer set search_path = '' as $$
  select publica from privado.chaves where id = 1 $$;

-- Daqui para baixo, só o servidor (service_role)
create function public.push_chaves() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('segredo', segredo, 'publica', publica, 'privada', privada) from privado.chaves where id = 1 $$;
create function public.push_criar_chaves(p_publica text, p_privada text) returns void language sql security definer set search_path = '' as $$
  update privado.chaves set publica = p_publica, privada = p_privada where id = 1 and publica is null $$;
create function public.push_fila() returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  with f as (
    select user_id, id from public.lembretes where not enviado and quando <= now() order by quando limit 300 for update skip locked
  ), m as (
    update public.lembretes l set enviado = true from f where l.user_id = f.user_id and l.id = f.id returning l.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('endpoint', a.endpoint, 'p256dh', a.p256dh, 'auth', a.auth, 'id', m.id, 'titulo', m.titulo, 'texto', m.texto, 'destino', m.destino)), '[]')
  into r from m join public.push_aparelhos a on a.user_id = m.user_id where m.quando > now() - interval '2 hours';
  delete from public.lembretes where enviado and quando < now() - interval '3 days';
  return r;
end $$;
create function public.push_remover(p_endpoint text) returns void language sql security definer set search_path = '' as $$
  delete from public.push_aparelhos where endpoint = p_endpoint $$;

revoke all on function public.salvar_aparelho(text,text,text), public.trocar_lembretes(jsonb), public.push_publica(),
  public.push_chaves(), public.push_criar_chaves(text,text), public.push_fila(), public.push_remover(text) from public, anon, authenticated;
grant execute on function public.salvar_aparelho(text,text,text), public.trocar_lembretes(jsonb), public.push_publica() to authenticated;
grant execute on function public.push_chaves(), public.push_criar_chaves(text,text), public.push_fila(), public.push_remover(text) to service_role;

-- A cada minuto, chama o envio só quando há algo na fila
create function privado.chamar_envio() returns void language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.lembretes where not enviado and quando <= now()) then
    perform net.http_post(url := 'https://pxdnsstlylarpewfowxh.supabase.co/functions/v1/avisos',
      headers := jsonb_build_object('Content-Type','application/json','x-segredo',(select segredo from privado.chaves where id = 1)), body := '{}'::jsonb);
  end if;
end $$;
revoke all on function privado.chamar_envio() from public, anon, authenticated;
select cron.schedule('enviar-avisos', '* * * * *', 'select privado.chamar_envio()');
