-- rev.64: locais de estoque, saldo por local e estoque por usuário.
-- Tudo que já existe vai para o "ESTOQUE PRINCIPAL"; cd_produtos.estoque_saldo continua sendo o total.

create table if not exists cd_estoques (
  id serial primary key,
  nome text not null,
  descricao text not null default '',
  ativo boolean not null default true,
  padrao boolean not null default false, -- local padrão do sistema (usuário novo entra nele)
  created_at timestamptz not null default now()
);
create unique index if not exists cd_estoques_nome on cd_estoques (lower(nome));
insert into cd_estoques (nome, descricao, padrao)
select 'ESTOQUE PRINCIPAL', 'Criado na rev.64 com o saldo que já existia', true
where not exists (select 1 from cd_estoques);

create table if not exists cd_estoque_saldos (
  produto_id integer not null references cd_produtos (id) on delete cascade,
  estoque_id integer not null references cd_estoques (id),
  saldo numeric(14, 3) not null default 0,
  primary key (produto_id, estoque_id)
);
insert into cd_estoque_saldos (produto_id, estoque_id, saldo)
select p.id, (select id from cd_estoques where padrao order by id limit 1), p.estoque_saldo
from cd_produtos p
where p.estoque_saldo <> 0
on conflict do nothing;

-- local de cada movimento, de cada venda (baixa) e de cada nota de entrada
alter table cd_estoque_movimentos add column if not exists estoque_id integer references cd_estoques (id);
update cd_estoque_movimentos set estoque_id = (select id from cd_estoques where padrao order by id limit 1)
where estoque_id is null;
create index if not exists cd_estoque_movimentos_estoque on cd_estoque_movimentos (estoque_id, created_at);
alter table cd_orcamentos add column if not exists estoque_id integer references cd_estoques (id) on delete set null;
update cd_orcamentos set estoque_id = (select id from cd_estoques where padrao order by id limit 1)
where estoque_id is null;
alter table cd_nfe_entrada add column if not exists estoque_id integer references cd_estoques (id);
update cd_nfe_entrada set estoque_id = (select id from cd_estoques where padrao order by id limit 1)
where estoque_id is null;

-- quais locais cada usuário vê e movimenta, e o padrão dele (baixa das vendas)
create table if not exists cd_usuario_estoques (
  user_id integer not null references cd_usuarios (user_id) on delete cascade,
  estoque_id integer not null references cd_estoques (id) on delete cascade,
  visualizar boolean not null default true,
  movimentar boolean not null default false,
  padrao boolean not null default false,
  primary key (user_id, estoque_id)
);
insert into cd_usuario_estoques (user_id, estoque_id, visualizar, movimentar, padrao)
select u.user_id, (select id from cd_estoques where padrao order by id limit 1), true,
       exists (
         select 1 from cd_usuario_perfis up join cd_perfis pf on pf.id = up.perfil_id
         where up.user_id = u.user_id and (',' || pf.permissoes || ',') like '%,estoque_movimentar,%'
       ),
       true
from cd_usuarios u
where u.role <> 'superadmin'
on conflict do nothing;

-- permissões das telas novas: Locais de Estoque (Almoxarifado) e Estoque por Usuário (TI)
update cd_perfis set permissoes = trim(both ',' from permissoes || ',locais_estoque')
where (',' || permissoes || ',') like '%,estoque,%' and (',' || permissoes || ',') not like '%,locais_estoque,%';
update cd_perfis set permissoes = trim(both ',' from permissoes || ',locais_estoque_criar,locais_estoque_editar,locais_estoque_excluir')
where lower(nome) in ('administrador', 'almoxarifado', 'suprimentos');
update cd_perfis set permissoes = trim(both ',' from permissoes || ',estoque_usuario,estoque_usuario_editar')
where lower(nome) = 'administrador';
