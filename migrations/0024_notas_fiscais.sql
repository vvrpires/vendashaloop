-- rev.52: guarda as notas emitidas (XML autorizado, cancelamento) e as inutilizações de numeração da NF-e.
create table if not exists notas_fiscais (
  id bigserial primary key,
  orcamento_id text not null,
  tipo text not null check (tipo in ('nfe', 'nfse')),
  ambiente text not null default 'homologacao',
  numero text not null default '',
  serie text not null default '',
  chave text not null default '',
  protocolo text not null default '',
  status text not null default 'autorizada' check (status in ('autorizada', 'cancelada')),
  xml text not null default '',
  xml_cancelamento text not null default '',
  justificativa_cancelamento text not null default '',
  emitida_por text not null default '',
  cancelada_por text not null default '',
  created_at timestamptz not null default now(),
  cancelada_em timestamptz
);
create index if not exists notas_fiscais_orcamento on notas_fiscais (orcamento_id, tipo);

-- notas emitidas antes desta revisão (sem XML guardado)
insert into notas_fiscais (orcamento_id, tipo, numero, chave, protocolo, created_at)
select o.id::text, 'nfe', o.nfe_numero, o.nfe_chave, o.nfe_protocolo, o.updated_at
from orcamentos o
where o.nfe_numero <> ''
  and not exists (select 1 from notas_fiscais n where n.orcamento_id = o.id::text and n.tipo = 'nfe');
insert into notas_fiscais (orcamento_id, tipo, numero, chave, created_at)
select o.id::text, 'nfse', o.nfse_numero, o.nfse_protocolo, o.updated_at
from orcamentos o
where o.nfse_numero <> ''
  and not exists (select 1 from notas_fiscais n where n.orcamento_id = o.id::text and n.tipo = 'nfse');

create table if not exists inutilizacoes (
  id bigserial primary key,
  ambiente text not null default 'homologacao',
  serie text not null,
  numero_inicial integer not null,
  numero_final integer not null,
  justificativa text not null,
  protocolo text not null default '',
  xml text not null default '',
  feita_por text not null default '',
  created_at timestamptz not null default now()
);
