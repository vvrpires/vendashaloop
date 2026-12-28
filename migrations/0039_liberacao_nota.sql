-- rev.73: nota só após pagamento confirmado (exceção: boleto para CNPJ com prazo de 10, 15 ou 20 dias)
-- e a tela de Emissão passa para o Vendedor (menu Vendas)
alter table cd_orcamentos add column if not exists prazo_dias integer
  check (prazo_dias is null or prazo_dias in (10, 15, 20));

update cd_perfis set permissoes = trim(both ',' from permissoes || ',emissao_nf,orcamentos_nota')
where lower(nome) = 'vendedor' and (',' || permissoes || ',') not like '%,emissao_nf,%';
update cd_perfis set descricao = 'Vendedor: painel, clientes, orçamentos, catálogo, relatórios de vendas e emissão de NF-e/NFS-e das próprias vendas (após o pagamento)'
where lower(nome) = 'vendedor';
