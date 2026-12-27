-- rev.69: Contas a Pagar (duplicatas da Entrada de NF-e, lançamento manual, parcelado ou recorrente)

create table if not exists cd_contas_pagar (
  id serial primary key,
  fornecedor_id integer references cd_fornecedores (id) on delete set null,
  fornecedor_nome text not null default '',
  fornecedor_doc text not null default '',
  nfe_entrada_id integer references cd_nfe_entrada (id) on delete set null,
  documento text not null default '',
  descricao text not null default '',
  categoria_id integer references cd_categorias_financeiras (id),
  forma_pagamento_id integer references cd_formas_pagamento (id) on delete set null,
  parcela integer not null default 1,
  total_parcelas integer not null default 1,
  recorrencia_grupo text,
  emissao date not null default current_date,
  vencimento date not null,
  valor numeric(14, 2) not null check (valor > 0),
  valor_pago numeric(14, 2) not null default 0 check (valor_pago >= 0),
  status text not null default 'aberto' check (status in ('aberto', 'parcial', 'pago', 'cancelado')),
  origem text not null default 'manual' check (origem in ('nfe', 'manual', 'recorrente')),
  usuario_id text not null default '',
  cancelado_em timestamptz,
  cancelado_por text not null default '',
  motivo_cancelamento text not null default '',
  created_at timestamptz not null default now(),
  check (valor_pago <= valor),
  check (parcela >= 1 and parcela <= total_parcelas)
);
create index if not exists cd_contas_pagar_venc on cd_contas_pagar (status, vencimento);
create index if not exists cd_contas_pagar_nfe on cd_contas_pagar (nfe_entrada_id);

do $$
begin
  if not exists (select 1 from information_schema.table_constraints
                 where table_name = 'cd_baixas_financeiras' and constraint_name = 'cd_baixas_financeiras_pagar_fk') then
    alter table cd_baixas_financeiras
      add constraint cd_baixas_financeiras_pagar_fk foreign key (pagar_id) references cd_contas_pagar (id);
  end if;
end
$$;
create index if not exists cd_baixas_pagar on cd_baixas_financeiras (pagar_id);

update cd_perfis set permissoes = trim(both ',' from permissoes ||
  ',contas_pagar,contas_pagar_criar,contas_pagar_editar,contas_pagar_excluir,contas_pagar_baixar,contas_pagar_estornar')
where lower(nome) in ('administrador', 'financeiro') and (',' || permissoes || ',') not like '%,contas_pagar,%';
