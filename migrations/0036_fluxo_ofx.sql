-- rev.70: Fluxo de Caixa e conciliação de extrato OFX

create table if not exists cd_ofx_importacoes (
  id serial primary key,
  conta_id integer not null references cd_contas_bancarias (id),
  arquivo text not null default '',
  banco text not null default '',
  conta_extrato text not null default '',
  inicio date,
  fim date,
  transacoes integer not null default 0,
  baixadas integer not null default 0,
  lancadas integer not null default 0,
  ignoradas integer not null default 0,
  usuario_id text not null default '',
  created_at timestamptz not null default now()
);

-- cada transação do extrato entra uma vez por conta (FITID), seja baixada, lançada ou ignorada
create table if not exists cd_ofx_transacoes (
  id serial primary key,
  importacao_id integer not null references cd_ofx_importacoes (id),
  conta_id integer not null references cd_contas_bancarias (id),
  fitid text not null,
  data date not null,
  valor numeric(14, 2) not null,
  descricao text not null default '',
  acao text not null check (acao in ('baixado', 'lancado', 'ignorado')),
  movimento_id integer references cd_movimentos_financeiros (id),
  created_at timestamptz not null default now(),
  unique (conta_id, fitid)
);

update cd_perfis set permissoes = trim(both ',' from permissoes || ',fluxo_caixa,fluxo_conciliar')
where lower(nome) in ('administrador', 'financeiro') and (',' || permissoes || ',') not like '%,fluxo_caixa,%';
