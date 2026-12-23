-- rev.48: tempo de sessão por inatividade.
-- empresa.sessao_minutos: vale para o sistema todo (0 = sem limite).
-- grupos.sessao_minutos e profiles.sessao_minutos: null = usa o de cima; 0 = sem limite.
-- Vale o do usuário; se não tiver, o do grupo; se não tiver, o do sistema.
alter table empresa add column if not exists sessao_minutos integer not null default 0;
alter table grupos add column if not exists sessao_minutos integer;
alter table profiles add column if not exists sessao_minutos integer;
alter table "session" add column if not exists ultima_atividade timestamptz not null default now();
