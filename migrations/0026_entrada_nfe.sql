-- rev.56: Entrada de NF-e (compras de fornecedores para revenda)

create table if not exists notas_entrada (
  id serial primary key,
  chave text not null default '', -- 44 dígitos; vazio no lançamento manual sem chave
  numero text not null default '',
  serie text not null default '',
  emissao date,
  fornecedor_nome text not null default '',
  fornecedor_cnpj text not null default '',
  valor_total numeric(14, 2) not null default 0,
  origem text not null default 'xml', -- xml | manual
  xml text,
  itens jsonb not null default '[]'::jsonb,
  status text not null default 'lancada', -- lancada | estornada
  motivo_estorno text not null default '',
  usuario_id text not null default '',
  estornada_em timestamptz,
  created_at timestamptz not null default now()
);
-- a mesma chave não entra duas vezes (depois de estornada pode ser lançada de novo)
create unique index if not exists notas_entrada_chave_unica
  on notas_entrada (chave) where chave <> '' and status = 'lancada';

-- código do produto no fornecedor -> produto do Catálogo (vincula sozinho na próxima nota)
create table if not exists produtos_fornecedor (
  fornecedor_cnpj text not null,
  codigo text not null,
  produto_id integer not null references produtos (id) on delete cascade,
  fator numeric(14, 4) not null default 1, -- 1 unidade da nota = fator unidades no estoque (ex.: 1 CX = 10 UNI)
  primary key (fornecedor_cnpj, codigo)
);

alter table estoque_movimentos add column if not exists nota_entrada_id integer references notas_entrada (id);
create index if not exists estoque_movimentos_nota_entrada on estoque_movimentos (nota_entrada_id);

-- permissão da tela Entrada de NF-e para Administrador e Gerente
update grupos set permissoes = permissoes || ',entrada_nfe'
where nome in ('Administrador', 'Gerente')
  and position('entrada_nfe' in permissoes) = 0;
