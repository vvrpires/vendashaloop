-- rev.63: Gestão de TI (parte 1) — perfis de acesso (vários por usuário), grupos só para auditoria,
-- permissões por ação em cada tela e visibilidade de orçamentos pelo perfil.

-- 1) grupos de usuários (setores) — só auditoria e filtros de relatório
create table if not exists cd_grupos_usuarios (
  id serial primary key,
  nome text not null,
  descricao text not null default '',
  ativo boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists cd_grupos_usuarios_nome on cd_grupos_usuarios (lower(nome));
insert into cd_grupos_usuarios (nome)
select v from unnest(array['Comercial', 'Financeiro', 'Almoxarifado', 'Diretoria', 'TI']) as v
where not exists (select 1 from cd_grupos_usuarios g where lower(g.nome) = lower(v));
alter table cd_usuarios add column if not exists grupo_usuario_id integer references cd_grupos_usuarios (id) on delete set null;

-- 2) perfis: descrição e marca de perfil padrão; usuário com vários perfis
alter table cd_perfis add column if not exists descricao text not null default '';
alter table cd_perfis add column if not exists padrao boolean not null default false;
create table if not exists cd_usuario_perfis (
  user_id integer not null references cd_usuarios (user_id) on delete cascade,
  perfil_id integer not null references cd_perfis (id) on delete cascade,
  primary key (user_id, perfil_id)
);
-- o "grupo" de cada usuário (que guardava as permissões) vira o primeiro perfil dele
insert into cd_usuario_perfis (user_id, perfil_id)
select user_id, grupo_id from cd_usuarios where grupo_id is not null
on conflict do nothing;
-- setor de auditoria sugerido pelo perfil antigo (pode ser trocado na tela Usuários)
update cd_usuarios u set grupo_usuario_id = g.id
from cd_perfis p, cd_grupos_usuarios g
where p.id = u.grupo_id and u.grupo_usuario_id is null
  and lower(g.nome) = case lower(p.nome)
    when 'vendedor' then 'comercial'
    when 'financeiro' then 'financeiro'
    when 'gerente' then 'diretoria'
    when 'administrador' then 'diretoria'
    when 'técnico' then 'ti'
    when 'tecnico' then 'ti'
    else '' end;

-- 3) permissões por ação: quem já podia fazer algo continua podendo
create or replace function pg_temp.dar(quem text, novas text) returns void language sql as $$
  update cd_perfis set permissoes = trim(both ',' from permissoes || ',' || novas)
  where (',' || permissoes || ',') like '%,' || quem || ',%';
$$;
select pg_temp.dar('clientes_editar', 'clientes_criar,clientes_excluir');
select pg_temp.dar('orcamentos_criar', 'orcamentos_editar');
select pg_temp.dar('produtos_editar', 'produtos_cadastro,produtos_criar,produtos_excluir');
select pg_temp.dar('estoque', 'estoque_movimentar');
select pg_temp.dar('entrada_nfe', 'entrada_nfe_lancar,entrada_nfe_estornar');
select pg_temp.dar('usuarios', 'usuarios_criar,usuarios_editar');
-- antes cada grupo via os orçamentos do grupo; o gerente passa a ver todos
update cd_perfis set permissoes = trim(both ',' from permissoes || ',orcamentos_todos') where lower(nome) = 'gerente';
-- tira repetidos
update cd_perfis set permissoes = (
  select coalesce(string_agg(distinct t, ',' order by t), '') from unnest(string_to_array(permissoes, ',')) t where t <> ''
);

-- 4) perfis padrão (regras aprovadas em 27/12/2026)
insert into cd_perfis (nome, permissoes)
select v, '' from unnest(array['Administrador', 'Vendedor', 'Financeiro', 'Almoxarifado', 'Suprimentos']) as v
where not exists (select 1 from cd_perfis p where lower(p.nome) = lower(v));
update cd_perfis set padrao = true, descricao = 'Acesso total (menos Configuração)', permissoes =
  'painel,clientes,clientes_criar,clientes_editar,clientes_excluir,orcamentos,orcamentos_criar,orcamentos_editar,orcamentos_excluir,orcamentos_venda,orcamentos_nota,orcamentos_todos,produtos,relatorios,estoque,estoque_movimentar,produtos_cadastro,produtos_criar,produtos_editar,produtos_excluir,entrada_nfe,entrada_nfe_lancar,entrada_nfe_estornar,usuarios,usuarios_criar,usuarios_editar,perfis,perfis_criar,perfis_editar,perfis_excluir,grupos_usuarios,grupos_usuarios_criar,grupos_usuarios_editar,grupos_usuarios_excluir,copia_usuarios'
where lower(nome) = 'administrador';
update cd_perfis set padrao = true, descricao = 'Painel, Clientes, Orçamentos (só os próprios), Catálogo e Relatórios de Vendas', permissoes =
  'painel,clientes,clientes_criar,clientes_editar,orcamentos,orcamentos_criar,orcamentos_editar,orcamentos_venda,produtos,relatorios'
where lower(nome) = 'vendedor';
update cd_perfis set padrao = true, descricao = 'Vendas confirmadas e emissão de notas; vê os orçamentos de todos', permissoes =
  'painel,clientes,orcamentos,orcamentos_venda,orcamentos_nota,orcamentos_todos,relatorios'
where lower(nome) = 'financeiro';
update cd_perfis set padrao = true, descricao = 'Estoque, cadastro de produtos e serviços e entrada de NF-e', permissoes =
  'painel,produtos,estoque,estoque_movimentar,produtos_cadastro,produtos_criar,produtos_editar,produtos_excluir,entrada_nfe,entrada_nfe_lancar,entrada_nfe_estornar'
where lower(nome) in ('almoxarifado', 'suprimentos');
update cd_perfis set descricao = 'Suprimentos: hoje igual ao Almoxarifado; ganha Compras quando o módulo existir'
where lower(nome) = 'suprimentos';
