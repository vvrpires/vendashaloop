-- rev.76: quem confirma o recebimento.
-- Vendedor só marca "Pago" na venda em formas recebidas no balcão (dinheiro, cartão na maquininha);
-- essas baixas ficam "a conferir" até o Financeiro conferir. Pix, boleto e transferência só ficam pagos
-- pelo aviso do banco ou pela baixa do Financeiro.
alter table cd_formas_pagamento add column if not exists recebe_no_balcao boolean not null default false;
update cd_formas_pagamento set recebe_no_balcao = true
 where lower(nome) in ('dinheiro', 'cartão de crédito', 'cartão de débito', 'cartao de credito', 'cartao de debito');

alter table cd_baixas_financeiras add column if not exists conferida_em timestamptz;
alter table cd_baixas_financeiras add column if not exists conferida_por text not null default '';
-- baixas de venda que já existiam contam como conferidas (o Financeiro já trabalhou com elas)
update cd_baixas_financeiras set conferida_em = created_at, conferida_por = 'migracao'
 where origem = 'venda' and conferida_em is null;
create index if not exists cd_baixas_a_conferir on cd_baixas_financeiras (data)
 where origem = 'venda' and conferida_em is null and estornada_em is null;
