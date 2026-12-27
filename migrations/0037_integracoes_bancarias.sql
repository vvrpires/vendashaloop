-- rev.71: Gestão de TI › Integrações Bancárias (adaptadores por provedor), webhooks e cobranças

create table if not exists cd_integracoes_bancarias (
  id serial primary key,
  provedor text not null,
  nome text not null unique,
  ambiente text not null default 'homologacao' check (ambiente in ('homologacao', 'producao')),
  -- credenciais (Client ID/Secret, API Key, certificado .crt/.key...) em JSON criptografado (AES-256-GCM)
  credenciais_cifradas text not null default '',
  -- só os 4 últimos caracteres de cada campo, para mostrar mascarado (****1234)
  credenciais_dica jsonb not null default '{}'::jsonb,
  -- token do webhook: criptografado (para mostrar a URL ao TI) e em hash (para conferir sem decifrar)
  webhook_token_cifrado text not null default '',
  webhook_token_hash text not null default '',
  ativo boolean not null default false,
  testado_em timestamptz,
  teste_ok boolean,
  teste_mensagem text not null default '',
  criado_por text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from information_schema.table_constraints
                 where table_name = 'cd_contas_bancarias' and constraint_name = 'cd_contas_bancarias_integracao_fk') then
    alter table cd_contas_bancarias add constraint cd_contas_bancarias_integracao_fk
      foreign key (integracao_id) references cd_integracoes_bancarias (id) on delete set null;
  end if;
end
$$;

-- cobranças emitidas no banco (boleto com Pix, Pix imediato) ligadas ao título a receber
create table if not exists cd_cobrancas_bancarias (
  id serial primary key,
  integracao_id integer not null references cd_integracoes_bancarias (id),
  receber_id integer not null references cd_contas_receber (id),
  tipo text not null check (tipo in ('boleto', 'pix')),
  externo_id text not null,
  seu_numero text not null default '',
  valor numeric(14, 2) not null check (valor > 0),
  vencimento date,
  situacao text not null default 'emitida',
  linha_digitavel text not null default '',
  pix_copia_cola text not null default '',
  usuario_id text not null default '',
  created_at timestamptz not null default now(),
  unique (integracao_id, externo_id)
);
create index if not exists cd_cobrancas_receber on cd_cobrancas_bancarias (receber_id);

-- cada evento de webhook é gravado uma vez (idempotência pelo id do evento no banco)
create table if not exists cd_webhook_eventos (
  id serial primary key,
  integracao_id integer not null references cd_integracoes_bancarias (id),
  evento_id text not null,
  recebido_em timestamptz not null default now(),
  resultado text not null default '',
  unique (integracao_id, evento_id)
);

update cd_perfis set permissoes = trim(both ',' from permissoes ||
  ',integracoes_bancarias,integracoes_bancarias_criar,integracoes_bancarias_editar,integracoes_bancarias_excluir')
where lower(nome) in ('administrador', 'ti') and (',' || permissoes || ',') not like '%,integracoes_bancarias,%';
update cd_perfis set permissoes = trim(both ',' from permissoes || ',contas_receber_cobrar')
where lower(nome) in ('administrador', 'financeiro') and (',' || permissoes || ',') not like '%,contas_receber_cobrar,%';

-- o mesmo evento do banco nunca vira dois movimentos no caixa
create unique index if not exists cd_movimentos_financeiros_evento on cd_movimentos_financeiros (evento_id)
  where evento_id is not null and cancelado_em is null;
