-- rev.82: a forma "Link de Pagamento" (rev.78) só faz sentido com a InfinitePay. Sem integração InfinitePay ativa
-- e sem venda usando a forma, ela fica desativada (o assistente acusava "forma sem banco" para quem usa só Cora/Inter).
update cd_formas_pagamento f set ativo = false
 where lower(f.nome) = 'link de pagamento' and f.ativo
   and not exists (select 1 from cd_integracoes_bancarias i where i.provedor = 'infinitepay' and i.ativo)
   and not exists (select 1 from cd_orcamentos o where lower(o.pagamento) = 'link de pagamento');
