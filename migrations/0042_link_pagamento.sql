-- rev.78: link de pagamento (InfinitePay Checkout Integrado): o cliente escolhe Pix ou cartão em até 12x.
alter table cd_cobrancas_bancarias drop constraint if exists cd_cobrancas_bancarias_tipo_check;
alter table cd_cobrancas_bancarias add constraint cd_cobrancas_bancarias_tipo_check check (tipo in ('boleto', 'pix', 'link'));
alter table cd_cobrancas_bancarias add column if not exists link_url text not null default '';

alter table cd_formas_pagamento drop constraint if exists cd_formas_cobranca_chk;
alter table cd_formas_pagamento add constraint cd_formas_cobranca_chk
  check (cobranca in ('pix', 'boleto', 'transferencia', 'link', 'nenhuma'));

-- forma nova "Link de Pagamento" (Pix ou cartão no link; o parcelamento é no cartão do cliente)
insert into cd_formas_pagamento (nome, ativo, ordem, parcelamento, cobranca, recebe_no_balcao)
select 'Link de Pagamento', true, coalesce((select max(ordem) from cd_formas_pagamento), 0) + 1, 'nao', 'link', false
where not exists (select 1 from cd_formas_pagamento where lower(nome) = 'link de pagamento');
