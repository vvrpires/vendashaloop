-- rev.62: tabelas do sistema passam a usar o prefixo cd_ (padrão de nomes).
-- Só renomeia: nenhum dado é copiado ou apagado. Roda numa transação (o migrate.mjs abre uma por arquivo).
-- Ficam como estão: "user", session, account, verification (biblioteca de login) e _migrations.
-- As sequências dos IDs acompanham (ex.: clientes_id_seq -> cd_clientes_id_seq).

do $$
declare
  par text[];
  pares text[][] := array[
    ['clientes', 'cd_clientes'],
    ['orcamentos', 'cd_orcamentos'],
    ['produtos', 'cd_produtos'],
    ['produtos_fornecedor', 'cd_produtos_fornecedor'],
    ['estoque_movimentos', 'cd_estoque_movimentos'],
    ['notas_entrada', 'cd_nfe_entrada'],
    ['notas_fiscais', 'cd_notas_fiscais'],
    ['inutilizacoes', 'cd_inutilizacoes'],
    ['empresa', 'cd_empresa'],
    ['profiles', 'cd_usuarios'],
    ['grupos', 'cd_perfis'],
    ['temas', 'cd_temas'],
    ['backups_registro', 'cd_backups_registro']
  ];
  seq record;
begin
  foreach par slice 1 in array pares loop
    -- já renomeada (migração rodada de novo) ou tabela ausente: pula
    if to_regclass('public.' || quote_ident(par[1])) is null then
      continue;
    end if;
    execute format('alter table public.%I rename to %I', par[1], par[2]);
    for seq in
      select s.relname as nome
      from pg_class s
      join pg_depend d on d.objid = s.oid and d.deptype in ('a', 'i')
      join pg_class t on t.oid = d.refobjid
      where s.relkind = 'S' and t.relname = par[2] and s.relname like par[1] || '\_%'
    loop
      execute format('alter sequence public.%I rename to %I', seq.nome, par[2] || substr(seq.nome, length(par[1]) + 1));
    end loop;
  end loop;
end
$$;
