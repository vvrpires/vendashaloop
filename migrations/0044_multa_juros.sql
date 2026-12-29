-- rev.81: multa e juros por atraso conforme a lei (CDC art. 52 §1º; Código Civil art. 406 com a Lei 14.905/2024).
-- Uma regra para cliente CPF (relação de consumo) e outra para CNPJ.
create table if not exists cd_config_encargos (
  id integer primary key default 1 check (id = 1),
  multa_pf numeric(6, 2) not null default 2 check (multa_pf >= 0 and multa_pf <= 2),
  juros_pf_modo text not null default 'legal' check (juros_pf_modo in ('legal', 'fixo', 'nenhum')),
  juros_pf numeric(8, 4) not null default 0 check (juros_pf >= 0),
  multa_pj numeric(6, 2) not null default 2 check (multa_pj >= 0 and multa_pj <= 100),
  juros_pj_modo text not null default 'fixo' check (juros_pj_modo in ('legal', 'fixo', 'nenhum')),
  juros_pj numeric(8, 4) not null default 1 check (juros_pj >= 0),
  enviar_banco boolean not null default true,
  -- taxa legal do mês (% ao mês, 6 casas), do Banco Central ou digitada
  taxa_legal numeric(12, 6),
  taxa_legal_ref text not null default '',
  taxa_legal_origem text not null default '',
  taxa_legal_em timestamptz,
  atualizado_por text not null default '',
  atualizado_em timestamptz not null default now()
);
insert into cd_config_encargos (id) values (1) on conflict (id) do nothing;

-- baixa separa multa de juros; desconto dado na baixa manual pede motivo
alter table cd_baixas_financeiras add column if not exists multa numeric(14, 2) not null default 0;
alter table cd_baixas_financeiras add column if not exists motivo_desconto text not null default '';
do $$ begin
  alter table cd_baixas_financeiras add constraint cd_baixas_multa_chk check (multa >= 0);
exception when duplicate_object then null; end $$;

-- cobrança no banco guarda a multa e os juros que foram no boleto (para separar no aviso de pagamento)
alter table cd_cobrancas_bancarias add column if not exists multa_pct numeric(6, 2) not null default 0;
alter table cd_cobrancas_bancarias add column if not exists juros_pct numeric(8, 4) not null default 0;
