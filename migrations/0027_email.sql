-- rev.57: e-mail de envio (SMTP) usado para mandar notas e avisos
alter table empresa add column if not exists smtp_host text not null default '';
alter table empresa add column if not exists smtp_porta integer not null default 465;
alter table empresa add column if not exists smtp_seguranca text not null default 'ssl'; -- ssl | starttls
alter table empresa add column if not exists smtp_usuario text not null default '';
-- senha criptografada (AES-256-GCM, chave derivada do BETTER_AUTH_SECRET); nunca volta para a tela
alter table empresa add column if not exists smtp_senha text not null default '';
alter table empresa add column if not exists smtp_remetente_nome text not null default '';
alter table empresa add column if not exists smtp_remetente_email text not null default '';
alter table empresa add column if not exists smtp_testado_em timestamptz;
