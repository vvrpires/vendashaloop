-- rev.59: registro de backups e restaurações (Configuração › Banco de Dados)
create table if not exists backups_registro (
  id serial primary key,
  tipo text not null, -- backup | restauracao | troca_banco
  arquivo text not null default '',
  tamanho integer not null default 0,
  registros integer not null default 0,
  detalhe text not null default '',
  usuario_id text not null default '',
  created_at timestamptz not null default now()
);
