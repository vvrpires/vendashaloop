-- rev.55: controle de estoque.
-- Cada produto do Catálogo pode controlar estoque (saldo, mínimo e custo médio).
-- Toda mudança de saldo fica registrada em estoque_movimentos (o histórico / Kardex).
alter table produtos add column if not exists controla_estoque boolean not null default false;
alter table produtos add column if not exists estoque_minimo numeric(14, 3) not null default 0;
alter table produtos add column if not exists estoque_saldo numeric(14, 3) not null default 0;
alter table produtos add column if not exists custo_medio numeric(14, 4) not null default 0;

-- produtos já cadastrados como "Produto" passam a controlar estoque (saldo começa em zero)
update produtos set controla_estoque = true where tipo = 'produto' and controla_estoque = false;

create table if not exists estoque_movimentos (
  id bigserial primary key,
  produto_id integer not null references produtos (id) on delete cascade,
  -- entrada | saida | ajuste | venda | estorno_venda | entrada_nfe
  tipo text not null,
  quantidade numeric(14, 3) not null, -- positiva entra, negativa sai
  saldo_apos numeric(14, 3) not null,
  custo_unitario numeric(14, 4) not null default 0,
  motivo text not null default '',
  orcamento_id integer,
  nota_entrada text not null default '',
  usuario_id text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists estoque_movimentos_produto on estoque_movimentos (produto_id, created_at);
create index if not exists estoque_movimentos_orcamento on estoque_movimentos (orcamento_id);

-- permissão da tela Estoque para Administrador e Gerente
update grupos set permissoes = permissoes || ',estoque'
where nome in ('Administrador', 'Gerente')
  and position('estoque' in permissoes) = 0;
