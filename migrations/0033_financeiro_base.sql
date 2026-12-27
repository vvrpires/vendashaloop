-- rev.67: base do módulo Financeiro (contas e caixas, livro-caixa, transferências, formas de pagamento,
-- categorias, fornecedores) e perfil padrão TI.

-- fornecedores (antes só nome/CNPJ dentro de cd_nfe_entrada)
create table if not exists cd_fornecedores (
  id serial primary key,
  documento text not null unique,
  nome text not null,
  telefone text not null default '',
  email text not null default '',
  created_at timestamptz not null default now()
);
insert into cd_fornecedores (documento, nome)
select distinct on (fornecedor_cnpj) fornecedor_cnpj, fornecedor_nome
from cd_nfe_entrada
where coalesce(fornecedor_cnpj, '') <> ''
order by fornecedor_cnpj, created_at desc
on conflict (documento) do nothing;

-- categorias financeiras
create table if not exists cd_categorias_financeiras (
  id serial primary key,
  nome text not null,
  tipo text not null check (tipo in ('receita', 'despesa')),
  padrao boolean not null default false,
  ativo boolean not null default true,
  unique (tipo, nome)
);
insert into cd_categorias_financeiras (nome, tipo, padrao) values
  ('VENDAS DE PRODUTOS', 'receita', true),
  ('PRESTACAO DE SERVICOS', 'receita', true),
  ('OUTRAS RECEITAS', 'receita', true),
  ('COMPRAS DE MERCADORIA', 'despesa', true),
  ('ALUGUEL', 'despesa', true),
  ('SALARIOS E ENCARGOS', 'despesa', true),
  ('IMPOSTOS E TAXAS', 'despesa', true),
  ('TARIFAS BANCARIAS', 'despesa', true),
  ('ENERGIA, AGUA E INTERNET', 'despesa', true),
  ('OUTRAS DESPESAS', 'despesa', true)
on conflict (tipo, nome) do nothing;

-- contas e caixas
create table if not exists cd_contas_bancarias (
  id serial primary key,
  nome text not null unique,
  tipo text not null check (tipo in ('caixa', 'corrente', 'poupanca', 'carteira')),
  banco text not null default '',
  agencia text not null default '',
  numero text not null default '',
  saldo_inicial numeric(14, 2) not null default 0,
  data_referencia date not null default current_date,
  padrao boolean not null default false,
  integracao_id integer,
  ativo boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists cd_contas_bancarias_uma_padrao on cd_contas_bancarias (padrao) where padrao;
insert into cd_contas_bancarias (nome, tipo, padrao)
select 'CAIXA FISICO', 'caixa', true
where not exists (select 1 from cd_contas_bancarias);

-- formas de pagamento e a conta que recebe/paga por padrão
create table if not exists cd_formas_pagamento (
  id serial primary key,
  nome text not null unique,
  conta_id integer references cd_contas_bancarias (id) on delete set null,
  ordem integer not null default 0,
  ativo boolean not null default true
);
insert into cd_formas_pagamento (nome, ordem, conta_id)
select v.nome, v.ordem, (select id from cd_contas_bancarias where padrao limit 1)
from (values ('PIX', 1), ('Boleto', 2), ('Cartão de Crédito', 3), ('Cartão de Débito', 4), ('Dinheiro', 5),
             ('Transferência', 6)) as v (nome, ordem)
on conflict (nome) do nothing;

-- transferências entre contas (não são receita nem despesa)
create table if not exists cd_transferencias_bancarias (
  id serial primary key,
  origem_id integer not null references cd_contas_bancarias (id),
  destino_id integer not null references cd_contas_bancarias (id),
  valor numeric(14, 2) not null check (valor > 0),
  data date not null,
  descricao text not null default '',
  usuario_id text not null default '',
  cancelada_em timestamptz,
  cancelada_por text not null default '',
  created_at timestamptz not null default now(),
  check (origem_id <> destino_id)
);

-- livro-caixa: saldo da conta = saldo inicial + entradas - saídas (movimentos não cancelados)
create table if not exists cd_movimentos_financeiros (
  id serial primary key,
  conta_id integer not null references cd_contas_bancarias (id),
  data date not null,
  tipo text not null check (tipo in ('entrada', 'saida')),
  valor numeric(14, 2) not null check (valor > 0),
  origem text not null check (origem in ('receber', 'pagar', 'transferencia', 'ajuste', 'ofx', 'webhook')),
  descricao text not null default '',
  receber_id integer,
  pagar_id integer,
  transferencia_id integer references cd_transferencias_bancarias (id),
  fitid text,
  evento_id text,
  usuario_id text not null default '',
  cancelado_em timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists cd_movimentos_financeiros_conta on cd_movimentos_financeiros (conta_id, data);
create unique index if not exists cd_movimentos_financeiros_fitid on cd_movimentos_financeiros (conta_id, fitid)
  where fitid is not null and cancelado_em is null;

-- permissões: Administrador e Financeiro ganham Contas e Caixas
update cd_perfis set permissoes = trim(both ',' from permissoes ||
  ',contas_bancarias,contas_bancarias_criar,contas_bancarias_editar,contas_bancarias_excluir,contas_transferir,financeiro_config')
where lower(nome) in ('administrador', 'financeiro') and (',' || permissoes || ',') not like '%,contas_bancarias,%';

-- perfil padrão TI (Gestão de TI; as Integrações Bancárias entram na rev.71)
insert into cd_perfis (nome, permissoes, descricao, padrao)
select 'TI',
  'painel,usuarios,usuarios_criar,usuarios_editar,copia_usuarios,grupos_usuarios,grupos_usuarios_criar,grupos_usuarios_editar,grupos_usuarios_excluir,perfis,perfis_criar,perfis_editar,perfis_excluir,estoque_usuario,estoque_usuario_editar,rel_ti',
  'TI: usuários, grupos, perfis, estoque por usuário, relatórios de TI e integrações bancárias', true
where not exists (select 1 from cd_perfis where lower(nome) = 'ti');
