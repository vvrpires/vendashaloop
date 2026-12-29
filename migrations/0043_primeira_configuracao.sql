-- rev.79: assistente de primeira configuração. Data em que o superadmin concluiu o assistente.
-- Instalação que já está em uso (empresa com CNPJ) conta como configurada e não abre o assistente sozinha.
alter table cd_empresa add column if not exists config_inicial_em timestamptz;
update cd_empresa set config_inicial_em = now()
 where config_inicial_em is null and length(regexp_replace(coalesce(cnpj, ''), '\D', '', 'g')) = 14;
