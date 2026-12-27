-- rev.72: Relatórios Financeiros
update cd_perfis set permissoes = trim(both ',' from permissoes || ',rel_financeiro')
where lower(nome) in ('administrador', 'financeiro') and (',' || permissoes || ',') not like '%,rel_financeiro,%';
