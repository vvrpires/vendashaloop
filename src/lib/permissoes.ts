// Permissões do sistema (rev.63): cada tela (tl_) tem até 4 ações — visualizar, criar, editar e
// excluir — e algumas ações próprias. Cada ação é uma chave guardada no perfil (cd_perfis.permissoes,
// separadas por vírgula). Um usuário pode ter vários perfis: as chaves se somam.

export type Acao = "ver" | "criar" | "editar" | "excluir";
export const ACOES: { id: Acao; nome: string }[] = [
  { id: "ver", nome: "Visualizar" },
  { id: "criar", nome: "Criar" },
  { id: "editar", nome: "Editar" },
  { id: "excluir", nome: "Excluir" },
];

export type LinhaPermissao = {
  tela: string; // código tl_
  nome: string;
  modulo: string;
  acoes: Partial<Record<Acao, string>>; // ação -> chave
  extras?: { id: string; nome: string }[];
};

export const MATRIZ: LinhaPermissao[] = [
  { tela: "tl_painel", nome: "Painel", modulo: "Principal", acoes: { ver: "painel" } },
  {
    tela: "tl_clientes",
    nome: "Clientes",
    modulo: "Vendas",
    acoes: {
      ver: "clientes",
      criar: "clientes_criar",
      editar: "clientes_editar",
      excluir: "clientes_excluir",
    },
  },
  {
    tela: "tl_orcamentos",
    nome: "Orçamentos",
    modulo: "Vendas",
    acoes: {
      ver: "orcamentos",
      criar: "orcamentos_criar",
      editar: "orcamentos_editar",
      excluir: "orcamentos_excluir",
    },
    extras: [
      { id: "orcamentos_todos", nome: "Ver orçamentos de todos (sem esta: só os próprios)" },
      { id: "orcamentos_venda", nome: "Confirmar e cancelar venda" },
    ],
  },
  { tela: "tl_catalogo", nome: "Catálogo (consulta)", modulo: "Vendas", acoes: { ver: "produtos" } },
  { tela: "tl_rel_vendas", nome: "Relatórios de Vendas", modulo: "Vendas", acoes: { ver: "relatorios" } },
  {
    tela: "tl_emissao_nf",
    nome: "Emissão de NF-e / NFS-e",
    modulo: "Financeiro",
    acoes: { ver: "emissao_nf" },
    extras: [{ id: "orcamentos_nota", nome: "Emitir, compartilhar, imprimir e cancelar notas" }],
  },
  {
    tela: "tl_contas_receber",
    nome: "Contas a Receber",
    modulo: "Financeiro",
    acoes: {
      ver: "contas_receber",
      criar: "contas_receber_criar",
      editar: "contas_receber_editar",
      excluir: "contas_receber_excluir",
    },
    extras: [
      { id: "contas_receber_baixar", nome: "Dar baixa (receber)" },
      { id: "contas_receber_estornar", nome: "Estornar recebimento" },
      { id: "contas_receber_cobrar", nome: "Emitir boleto/Pix no banco" },
    ],
  },
  {
    tela: "tl_contas_pagar",
    nome: "Contas a Pagar",
    modulo: "Financeiro",
    acoes: {
      ver: "contas_pagar",
      criar: "contas_pagar_criar",
      editar: "contas_pagar_editar",
      excluir: "contas_pagar_excluir",
    },
    extras: [
      { id: "contas_pagar_baixar", nome: "Dar baixa (pagar)" },
      { id: "contas_pagar_estornar", nome: "Estornar pagamento" },
    ],
  },
  {
    tela: "tl_fluxo_caixa",
    nome: "Fluxo de Caixa",
    modulo: "Financeiro",
    acoes: { ver: "fluxo_caixa" },
    extras: [{ id: "fluxo_conciliar", nome: "Importar e conciliar extrato OFX" }],
  },
  {
    tela: "tl_rel_financeiro",
    nome: "Relatórios Financeiros",
    modulo: "Financeiro",
    acoes: { ver: "rel_financeiro" },
  },
  {
    tela: "tl_contas_bancarias",
    nome: "Contas e Caixas",
    modulo: "Financeiro",
    acoes: {
      ver: "contas_bancarias",
      criar: "contas_bancarias_criar",
      editar: "contas_bancarias_editar",
      excluir: "contas_bancarias_excluir",
    },
    extras: [
      { id: "contas_transferir", nome: "Transferir entre contas" },
      { id: "financeiro_config", nome: "Formas de pagamento e categorias" },
    ],
  },
  {
    tela: "tl_locais_estoque",
    nome: "Locais de Estoque",
    modulo: "Suprimentos › Almoxarifado",
    acoes: {
      ver: "locais_estoque",
      criar: "locais_estoque_criar",
      editar: "locais_estoque_editar",
      excluir: "locais_estoque_excluir",
    },
  },
  {
    tela: "tl_estoque",
    nome: "Posição / Mov. de Estoque",
    modulo: "Suprimentos › Almoxarifado",
    acoes: { ver: "estoque", criar: "estoque_movimentar" },
  },
  {
    tela: "tl_produtos",
    nome: "Cadastro de Produtos e Serviços",
    modulo: "Suprimentos › Almoxarifado",
    acoes: {
      ver: "produtos_cadastro",
      criar: "produtos_criar",
      editar: "produtos_editar",
      excluir: "produtos_excluir",
    },
  },
  {
    tela: "tl_nfe_entrada",
    nome: "Entrada de NF-e",
    modulo: "Suprimentos › Almoxarifado",
    acoes: { ver: "entrada_nfe", criar: "entrada_nfe_lancar", excluir: "entrada_nfe_estornar" },
  },
  {
    tela: "tl_usuarios",
    nome: "Usuários",
    modulo: "Gestão de TI",
    acoes: { ver: "usuarios", criar: "usuarios_criar", editar: "usuarios_editar" },
  },
  {
    tela: "tl_copia_usuarios",
    nome: "Cópia de Usuários",
    modulo: "Gestão de TI",
    acoes: { ver: "copia_usuarios" },
  },
  {
    tela: "tl_grupos_usuarios",
    nome: "Grupos de Usuários",
    modulo: "Gestão de TI",
    acoes: {
      ver: "grupos_usuarios",
      criar: "grupos_usuarios_criar",
      editar: "grupos_usuarios_editar",
      excluir: "grupos_usuarios_excluir",
    },
  },
  {
    tela: "tl_estoque_usuario",
    nome: "Estoque por Usuário",
    modulo: "Gestão de TI",
    acoes: { ver: "estoque_usuario", editar: "estoque_usuario_editar" },
  },
  {
    tela: "tl_integracoes_bancarias",
    nome: "Integrações Bancárias",
    modulo: "Gestão de TI",
    acoes: {
      ver: "integracoes_bancarias",
      criar: "integracoes_bancarias_criar",
      editar: "integracoes_bancarias_editar",
      excluir: "integracoes_bancarias_excluir",
    },
  },
  {
    tela: "tl_rel_ti",
    nome: "Relatórios de TI",
    modulo: "Gestão de TI",
    acoes: { ver: "rel_ti" },
  },
  {
    tela: "tl_perfis",
    nome: "Perfis de Acesso",
    modulo: "Gestão de TI",
    acoes: { ver: "perfis", criar: "perfis_criar", editar: "perfis_editar", excluir: "perfis_excluir" },
  },
];

/** Todas as chaves que existem (na ordem da matriz). */
export const TODAS: string[] = MATRIZ.flatMap((l) => [
  ...ACOES.map((a) => l.acoes[a.id]).filter((c): c is string => Boolean(c)),
  ...(l.extras ?? []).map((e) => e.id),
]);

/** Nome de cada chave (para relatórios e mensagens). */
export const NOME_CHAVE: Record<string, string> = Object.fromEntries(
  MATRIZ.flatMap((l) => [
    ...ACOES.filter((a) => l.acoes[a.id]).map((a) => [l.acoes[a.id] as string, `${l.nome}: ${a.nome}`]),
    ...(l.extras ?? []).map((e) => [e.id, `${l.nome}: ${e.nome}`]),
  ]),
);

// compatibilidade: lista simples usada por telas antigas
export type PermissaoId = string;
export const PERMISSOES = TODAS.map((id) => ({ id, label: NOME_CHAVE[id] ?? id, grupo: "" }));
export const PADRAO_NOVO: string[] = ["painel", "orcamentos", "orcamentos_criar", "clientes", "produtos"];

export function listaPermissoes(role: string, salvo: string): string[] {
  // superadmin e administrador (perfil Administrador) podem tudo
  if (role === "superadmin" || role === "admin") return TODAS;
  return [
    ...new Set(
      String(salvo ?? "")
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

export function pode(role: string, salvo: string, chave: string): boolean {
  return listaPermissoes(role, salvo).includes(chave);
}

/** Só chaves conhecidas, sem repetir, na ordem da matriz. */
export function limparPermissoes(valor: unknown): string {
  const lista = Array.isArray(valor) ? valor.map(String) : String(valor ?? "").split(",");
  const pedidas = new Set(lista.map((c) => c.trim()));
  return TODAS.filter((c) => pedidas.has(c)).join(",");
}
