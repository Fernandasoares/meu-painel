-- Cada pessoa só lê e muda as próprias linhas
create table public.docs (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  path text not null check (char_length(path) between 1 and 200),
  data jsonb not null check (pg_column_size(data) < 400000),
  updated_at timestamptz not null default now(),
  primary key (user_id, path)
);
alter table public.docs enable row level security;
revoke all on public.docs from anon;
grant select, insert, update, delete on public.docs to authenticated;
create policy "so as minhas linhas" on public.docs for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create function public.docs_hora() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := clock_timestamp(); return new; end $$;
create trigger docs_hora before insert or update on public.docs for each row execute function public.docs_hora();

-- Limite de documentos por pessoa, para ninguém encher o banco
create function public.docs_limite() returns trigger language plpgsql set search_path = '' as $$
begin
  if (select count(*) from public.docs where user_id = new.user_id) >= 80
     and not exists (select 1 from public.docs where user_id = new.user_id and path = new.path) then
    raise exception 'limite de documentos';
  end if;
  return new;
end $$;
create trigger docs_limite before insert on public.docs for each row execute function public.docs_limite();

-- Apagar a própria conta e tudo o que é dela
create function public.apagar_conta() returns void language sql security definer set search_path = '' as $$
  delete from auth.users where id = auth.uid();
$$;
revoke all on function public.apagar_conta() from public, anon;
grant execute on function public.apagar_conta() to authenticated;
