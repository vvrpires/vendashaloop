-- rev.68: Contas a Receber (títulos gerados na venda confirmada + lançamentos manuais) e baixas

alter table cd_orcamentos add column if not exists parcelas integer not null default 1;
alter table cd_orcamentos add column if not exists primeiro_vencimento date;

create table if not exists cd_contas_receber (
  id serial primary key,
  orcamento_id integer references cd_orcamentos (id) on delete set null,
  cliente_id integer references cd_clientes (id) on delete set null,
  cliente_nome text not null default '',
  cliente_doc text not null default '',
  descricao text not null default '',
  categoria_id integer references cd_categorias_financeiras (id),
  forma_pagamento_id integer references cd_formas_pagamento (id) on delete set null,
  parcela integer not null default 1,
  total_parcelas integer not null default 1,
  emissao date not null default current_date,
  vencimento date not null,
  valor numeric(14, 2) not null check (valor > 0),
  valor_recebido numeric(14, 2) not null default 0 check (valor_recebido >= 0),
  status text not null default 'aberto' check (status in ('aberto', 'parcial', 'pago', 'cancelado')),
  origem text not null default 'manual' check (origem in ('venda', 'manual', 'migracao')),
  usuario_id text not null default '',
  cancelado_em timestamptz,
  cancelado_por text not null default '',
  motivo_cancelamento text not null default '',
  created_at timestamptz not null default now(),
  check (valor_recebido <= valor),
  check (parcela >= 1 and parcela <= total_parcelas)
);
create index if not exists cd_contas_receber_venc on cd_contas_receber (status, vencimento);
create index if not exists cd_contas_receber_orc on cd_contas_receber (orcamento_id);

-- baixas (recebimentos e, na rev.69, pagamentos). Cada baixa gera um movimento no livro-caixa.
create table if not exists cd_baixas_financeiras (
  id serial primary key,
  receber_id integer references cd_contas_receber (id),
  pagar_id integer,
  data date not null,
  valor numeric(14, 2) not null check (valor > 0),
  juros numeric(14, 2) not null default 0 check (juros >= 0),
  desconto numeric(14, 2) not null default 0 check (desconto >= 0),
  abatido numeric(14, 2) not null check (abatido > 0),
  conta_id integer not null references cd_contas_bancarias (id),
  forma_pagamento_id integer references cd_formas_pagamento (id) on delete set null,
  movimento_id integer references cd_movimentos_financeiros (id),
  origem text not null default 'manual',
  usuario_id text not null default '',
  estornada_em timestamptz,
  estornada_por text not null default '',
  created_at timestamptz not null default now(),
  check ((receber_id is null) <> (pagar_id is null))
);
create index if not exists cd_baixas_receber on cd_baixas_financeiras (receber_id);

-- vendas confirmadas antes do Financeiro: um título à vista por venda (pago, se estava marcado como pago),
-- sem movimento no caixa (o dinheiro entrou antes do controle financeiro)
insert into cd_contas_receber (orcamento_id, cliente_id, cliente_nome, cliente_doc, descricao, categoria_id,
  forma_pagamento_id, emissao, vencimento, valor, valor_recebido, status, origem)
select o.id,
       (select c.id from cd_clientes c
         where regexp_replace(c.documento, '\D', '', 'g') = regexp_replace(o.cliente_doc, '\D', '', 'g')
           and o.cliente_doc <> '' limit 1),
       o.cliente_nome, o.cliente_doc, 'VENDA ' || o.numero || ' (ANTERIOR AO FINANCEIRO)',
       (select id from cd_categorias_financeiras where nome = 'VENDAS DE PRODUTOS' and tipo = 'receita'),
       (select f.id from cd_formas_pagamento f where lower(f.nome) = lower(o.pagamento)),
       o.data, o.data, o.total,
       case when o.pag_status = 'pago' then o.total
            when o.pag_status = 'parcial' then least(o.total, greatest(o.valor_pago, 0)) else 0 end,
       case when o.pag_status = 'pago' then 'pago'
            when o.pag_status = 'parcial' and o.valor_pago > 0 and o.valor_pago < o.total then 'parcial'
            when o.pag_status = 'parcial' and o.valor_pago >= o.total then 'pago' else 'aberto' end,
       'migracao'
from cd_orcamentos o
where o.status = 'venda' and o.total > 0
  and not exists (select 1 from cd_contas_receber r where r.orcamento_id = o.id);

update cd_perfis set permissoes = trim(both ',' from permissoes ||
  ',contas_receber,contas_receber_criar,contas_receber_editar,contas_receber_excluir,contas_receber_baixar,contas_receber_estornar')
where lower(nome) in ('administrador', 'financeiro') and (',' || permissoes || ',') not like '%,contas_receber,%';
