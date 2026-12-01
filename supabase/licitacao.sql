-- Módulo /licitacao (ex-sistema avulso da Licitação 448/2026 Arapongas).
-- Cada licitação é um documento JSON com versão: salvar por cima de uma versão
-- velha dá conflito em vez de apagar o trabalho de outra pessoa.
-- Os dados em si (histórico importado) NÃO ficam neste repositório público.

create table if not exists public.lic_licitacoes (
  id text primary key,
  meta jsonb not null default '{}'::jsonb,
  dados jsonb not null,
  dados_originais jsonb,
  versao integer not null default 1,
  ordem integer not null default 0,
  arquivada boolean not null default false,
  criado_em timestamptz not null default now(),
  criado_por text,
  atualizado_em timestamptz not null default now(),
  atualizado_por text
);

create table if not exists public.lic_versoes (
  id bigserial primary key,
  licitacao_id text not null references public.lic_licitacoes(id) on delete cascade,
  versao integer not null,
  dados jsonb not null,
  salvo_por text,
  salvo_em timestamptz not null default now()
);
create index if not exists lic_versoes_lic_idx on public.lic_versoes (licitacao_id, salvo_em desc);

alter table public.lic_licitacoes enable row level security;
alter table public.lic_versoes enable row level security;

drop policy if exists lic_licitacoes_ver on public.lic_licitacoes;
create policy lic_licitacoes_ver on public.lic_licitacoes for select to authenticated
  using (tem_permissao('licitacao.ver'));
drop policy if exists lic_versoes_ver on public.lic_versoes;
create policy lic_versoes_ver on public.lic_versoes for select to authenticated
  using (tem_permissao('licitacao.administrar'));

create or replace function public.lic_quem() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select nullif(up.nome, '') from user_profiles up where up.user_id = auth.uid()),
    (select email from auth.users where id = auth.uid())
  );
$$;

create or replace function public.lic_salvar(p_id text, p_dados jsonb, p_versao integer, p_motivo text default null)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_nova integer;
  v_quem text := lic_quem();
  v_ultima timestamptz;
begin
  if not tem_permissao('licitacao.editar') then
    raise exception 'sem_permissao' using errcode = '42501';
  end if;
  if p_motivo in ('importacao', 'restauracao') and not tem_permissao('licitacao.administrar') then
    raise exception 'sem_permissao' using errcode = '42501';
  end if;
  if p_dados is null or jsonb_typeof(p_dados->'emp') is distinct from 'array'
     or jsonb_typeof(p_dados->'pendentes') is distinct from 'array' then
    raise exception 'formato_invalido';
  end if;

  update lic_licitacoes
     set dados = p_dados, versao = versao + 1, atualizado_em = now(), atualizado_por = v_quem
   where id = p_id and versao = p_versao
  returning versao into v_nova;

  if v_nova is null then
    if not exists (select 1 from lic_licitacoes where id = p_id) then
      raise exception 'nao_encontrada';
    end if;
    raise exception 'conflito';
  end if;

  -- Cópia de segurança: no máximo uma a cada 15 min por pessoa, mais importação/restauração.
  select max(salvo_em) into v_ultima from lic_versoes
   where licitacao_id = p_id and salvo_por is not distinct from v_quem;
  if p_motivo is not null or v_ultima is null or v_ultima < now() - interval '15 minutes' then
    insert into lic_versoes (licitacao_id, versao, dados, salvo_por) values (p_id, v_nova, p_dados, v_quem);
  end if;
  return v_nova;
end;
$$;

create or replace function public.lic_salvar_meta(p_id text, p_meta jsonb)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not tem_permissao('licitacao.administrar') then
    raise exception 'sem_permissao' using errcode = '42501';
  end if;
  if coalesce(trim(p_meta->>'nome'), '') = '' or coalesce(trim(p_meta->>'cliente'), '') = '' then
    raise exception 'nome_e_cliente_obrigatorios';
  end if;
  insert into lic_licitacoes (id, meta, dados, ordem, criado_por, atualizado_por)
  values (
    p_id, p_meta,
    jsonb_build_object('emp','[]'::jsonb,'pendentes','[]'::jsonb,'orcamentos','[]'::jsonb,'extras','[]'::jsonb,
                       'atividades','[]'::jsonb,'contractItems','[]'::jsonb,'licId',p_id),
    coalesce((select max(ordem) + 1 from lic_licitacoes), 0), lic_quem(), lic_quem())
  on conflict (id) do update
    set meta = lic_licitacoes.meta || excluded.meta, atualizado_em = now(), atualizado_por = lic_quem();
end;
$$;

revoke all on function public.lic_salvar(text, jsonb, integer, text) from public, anon;
revoke all on function public.lic_salvar_meta(text, jsonb) from public, anon;
revoke all on function public.lic_quem() from public, anon;
grant execute on function public.lic_salvar(text, jsonb, integer, text) to authenticated;
grant execute on function public.lic_salvar_meta(text, jsonb) to authenticated;
grant execute on function public.lic_quem() to authenticated;

do $$ begin
  alter publication supabase_realtime add table public.lic_licitacoes;
exception when duplicate_object then null; end $$;

insert into public.access_role_permissions (role_id, permissao)
select r.id, p.codigo from public.access_roles r
cross join (values ('licitacao.ver'), ('licitacao.editar'), ('licitacao.administrar')) p(codigo)
where r.nome = 'Administrador'
on conflict do nothing;
