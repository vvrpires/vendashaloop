-- rev.77: cada forma de pagamento diz se pode parcelar e qual cobrança o sistema gera ao confirmar a venda.
-- parcelamento: nao | sim | cnpj (só para cliente com CNPJ)
-- cobranca: pix (QR Code pelo banco) | boleto (um por parcela, pelo banco) | transferencia (dados da conta) | nenhuma
alter table cd_formas_pagamento add column if not exists parcelamento text not null default 'nao';
alter table cd_formas_pagamento add column if not exists cobranca text not null default 'nenhuma';
do $$ begin
  alter table cd_formas_pagamento add constraint cd_formas_parcelamento_chk check (parcelamento in ('nao', 'sim', 'cnpj'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table cd_formas_pagamento add constraint cd_formas_cobranca_chk check (cobranca in ('pix', 'boleto', 'transferencia', 'nenhuma'));
exception when duplicate_object then null; end $$;
update cd_formas_pagamento set parcelamento = 'sim' where lower(nome) in ('cartão de crédito', 'cartao de credito', 'boleto');
update cd_formas_pagamento set parcelamento = 'cnpj' where lower(nome) in ('transferência', 'transferencia');
update cd_formas_pagamento set cobranca = 'pix' where lower(nome) = 'pix';
update cd_formas_pagamento set cobranca = 'boleto' where lower(nome) = 'boleto';
update cd_formas_pagamento set cobranca = 'transferencia' where lower(nome) in ('transferência', 'transferencia');
