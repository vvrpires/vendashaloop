-- rev.65: Financeiro › Emissão de NF-e/NFS-e e Gestão de TI (certificados, empresa, e-mail, banco, relatórios)

-- 1) certificados digitais A1 no banco: acompanham o backup portável e a troca Local <-> Supabase.
--    O .pfx fica em base64 (ele já é protegido pela própria senha); a senha fica criptografada
--    (AES-256-GCM com chave do BETTER_AUTH_SECRET). Restaurado em outro servidor: só digitar a senha de novo.
create table if not exists cd_certificados (
  id serial primary key,
  arquivo_nome text not null default '',
  pfx_base64 text not null,
  senha_cifrada text not null default '',
  titular text not null default '',
  cnpj text not null default '',
  validade timestamptz,
  ativo boolean not null default false,
  enviado_por text not null default '',
  created_at timestamptz not null default now()
);
create unique index if not exists cd_certificados_um_ativo on cd_certificados (ativo) where ativo;

-- 2) e-mail de envio sai de cd_empresa para cd_config_email (uma linha)
create table if not exists cd_config_email (
  id integer primary key default 1 check (id = 1),
  host text not null default '',
  porta integer not null default 465,
  seguranca text not null default 'ssl',
  usuario text not null default '',
  senha text not null default '',
  remetente_nome text not null default '',
  remetente_email text not null default '',
  testado_em timestamptz
);
do $$
begin
  if exists (select 1 from information_schema.columns where table_name = 'cd_empresa' and column_name = 'smtp_host') then
    insert into cd_config_email (id, host, porta, seguranca, usuario, senha, remetente_nome, remetente_email, testado_em)
    select 1, smtp_host, smtp_porta, smtp_seguranca, smtp_usuario, smtp_senha, smtp_remetente_nome,
           smtp_remetente_email, smtp_testado_em
    from cd_empresa where id = 1
    on conflict (id) do nothing;
    alter table cd_empresa drop column if exists smtp_host, drop column if exists smtp_porta,
      drop column if exists smtp_seguranca, drop column if exists smtp_usuario, drop column if exists smtp_senha,
      drop column if exists smtp_remetente_nome, drop column if exists smtp_remetente_email,
      drop column if exists smtp_testado_em;
  end if;
end
$$;
insert into cd_config_email (id) values (1) on conflict (id) do nothing;

-- 3) permissões: tela de Emissão (Financeiro) para quem já emitia nota; Relatórios de TI para o Administrador
update cd_perfis set permissoes = trim(both ',' from permissoes || ',emissao_nf')
where (',' || permissoes || ',') like '%,orcamentos_nota,%' and (',' || permissoes || ',') not like '%,emissao_nf,%';
update cd_perfis set permissoes = trim(both ',' from permissoes || ',rel_ti')
where lower(nome) = 'administrador' and (',' || permissoes || ',') not like '%,rel_ti,%';
update cd_perfis set descricao = 'Financeiro: emissão de NF-e/NFS-e e vendas confirmadas; vê os orçamentos de todos'
where lower(nome) = 'financeiro';

-- 4) cadastro da empresa: nome fantasia
alter table cd_empresa add column if not exists nome_fantasia text not null default '';
