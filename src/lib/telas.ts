// rev.61: mapa central das telas do sistema.
// Cada tela tem um código fixo `tl_` (aparece discreto no rodapé da tela e na busca Ctrl+K), o nome,
// a rota, o módulo do menu e a permissão que libera o acesso. Só entram aqui as telas que já existem:
// telas futuras (Contas a Pagar, Compras...) entram quando ficarem prontas.
import { pode } from "@/lib/permissoes";

export type Modulo = "principal" | "vendas" | "financeiro" | "suprimentos" | "ti" | "sistema";

export type Tela = {
  code: string;
  name: string; // nome completo (busca e título)
  menu: string; // nome curto no menu
  route: string;
  modulo: Modulo;
  submodulo?: string; // ex.: Almoxarifado dentro de Suprimentos
  perm: string; // permissão necessária ("" = todo usuário logado)
  papeis?: string[]; // quando só alguns papéis entram (admin / superadmin)
  icone: string;
  menuLateral: boolean; // false = só pela busca e pelos botões do rodapé do menu
};

export const MODULOS: { id: Modulo; nome: string }[] = [
  { id: "principal", nome: "Principal" },
  { id: "vendas", nome: "Vendas" },
  { id: "financeiro", nome: "Financeiro" },
  { id: "suprimentos", nome: "Suprimentos" },
  { id: "ti", nome: "Gestão de TI" },
  { id: "sistema", nome: "Sistema" },
];

export const TELAS: Tela[] = [
  {
    code: "tl_painel",
    name: "Painel",
    menu: "Painel",
    route: "/painel",
    modulo: "principal",
    perm: "painel",
    icone: "painel",
    menuLateral: true,
  },
  {
    code: "tl_clientes",
    name: "Clientes",
    menu: "Clientes",
    route: "/clientes",
    modulo: "vendas",
    perm: "clientes",
    icone: "clientes",
    menuLateral: true,
  },
  {
    code: "tl_orcamentos",
    name: "Orçamentos",
    menu: "Orçamentos",
    route: "/orcamentos",
    modulo: "vendas",
    perm: "orcamentos",
    icone: "orcamentos",
    menuLateral: true,
  },
  {
    code: "tl_catalogo",
    name: "Catálogo (consulta)",
    menu: "Catálogo",
    route: "/catalogo",
    modulo: "vendas",
    perm: "produtos",
    icone: "catalogo",
    menuLateral: true,
  },
  {
    code: "tl_rel_vendas",
    name: "Relatórios de Vendas",
    menu: "Relatórios",
    route: "/relatorios",
    modulo: "vendas",
    perm: "relatorios",
    icone: "relatorios",
    menuLateral: true,
  },
  {
    code: "tl_emissao_nf",
    name: "Emissão de NF-e / NFS-e",
    menu: "Emissão de NF-e / NFS-e",
    route: "/emissao-nf",
    modulo: "vendas",
    perm: "emissao_nf",
    icone: "nota",
    menuLateral: true,
  },
  {
    code: "tl_contas_receber",
    name: "Contas a Receber",
    menu: "Contas a Receber",
    route: "/contas-receber",
    modulo: "financeiro",
    perm: "contas_receber",
    icone: "receber",
    menuLateral: true,
  },
  {
    code: "tl_contas_pagar",
    name: "Contas a Pagar",
    menu: "Contas a Pagar",
    route: "/contas-pagar",
    modulo: "financeiro",
    perm: "contas_pagar",
    icone: "pagar",
    menuLateral: true,
  },
  {
    code: "tl_fluxo_caixa",
    name: "Fluxo de Caixa",
    menu: "Fluxo de Caixa",
    route: "/fluxo-caixa",
    modulo: "financeiro",
    perm: "fluxo_caixa",
    icone: "fluxo",
    menuLateral: true,
  },
  {
    code: "tl_rel_financeiro",
    name: "Relatórios Financeiros",
    menu: "Relatórios Financeiros",
    route: "/relatorios-financeiros",
    modulo: "financeiro",
    perm: "rel_financeiro",
    icone: "relatorios",
    menuLateral: true,
  },
  {
    code: "tl_contas_bancarias",
    name: "Contas e Caixas",
    menu: "Contas e Caixas",
    route: "/contas-bancarias",
    modulo: "financeiro",
    perm: "contas_bancarias",
    icone: "banco",
    menuLateral: true,
  },
  {
    code: "tl_locais_estoque",
    name: "Locais de Estoque",
    menu: "Locais de Estoque",
    route: "/locais-estoque",
    modulo: "suprimentos",
    submodulo: "Almoxarifado",
    perm: "locais_estoque",
    icone: "locais",
    menuLateral: true,
  },
  {
    code: "tl_estoque",
    name: "Posição / Mov. de Estoque",
    menu: "Posição de Estoque",
    route: "/estoque",
    modulo: "suprimentos",
    submodulo: "Almoxarifado",
    perm: "estoque",
    icone: "estoque",
    menuLateral: true,
  },
  {
    code: "tl_produtos",
    name: "Cadastro de Produtos e Serviços",
    menu: "Produtos e Serviços",
    route: "/produtos",
    modulo: "suprimentos",
    submodulo: "Almoxarifado",
    perm: "produtos_cadastro",
    icone: "produtos",
    menuLateral: true,
  },
  {
    code: "tl_nfe_entrada",
    name: "Entrada de NF-e",
    menu: "Entrada de NF-e",
    route: "/entrada-nfe",
    modulo: "suprimentos",
    submodulo: "Almoxarifado",
    perm: "entrada_nfe",
    icone: "entrada",
    menuLateral: true,
  },
  {
    code: "tl_usuarios",
    name: "Usuários",
    menu: "Usuários",
    route: "/equipe",
    modulo: "ti",
    perm: "usuarios",
    icone: "usuarios",
    menuLateral: true,
  },
  {
    code: "tl_copia_usuarios",
    name: "Cópia de Usuários",
    menu: "Cópia de Usuários",
    route: "/copia-usuarios",
    modulo: "ti",
    perm: "copia_usuarios",
    icone: "copia",
    menuLateral: true,
  },
  {
    code: "tl_grupos_usuarios",
    name: "Grupos de Usuários",
    menu: "Grupos de Usuários",
    route: "/grupos-usuarios",
    modulo: "ti",
    perm: "grupos_usuarios",
    icone: "grupos",
    menuLateral: true,
  },
  {
    code: "tl_perfis",
    name: "Perfis de Acesso",
    menu: "Perfis de Acesso",
    route: "/perfis",
    modulo: "ti",
    perm: "perfis",
    icone: "perfis",
    menuLateral: true,
  },

  {
    code: "tl_estoque_usuario",
    name: "Estoque por Usuário",
    menu: "Estoque por Usuário",
    route: "/estoque-usuario",
    modulo: "ti",
    perm: "estoque_usuario",
    icone: "estoque",
    menuLateral: true,
  },
  {
    code: "tl_integracoes_bancarias",
    name: "Integrações Bancárias",
    menu: "Integrações Bancárias",
    route: "/integracoes-bancarias",
    modulo: "ti",
    perm: "integracoes_bancarias",
    icone: "banco",
    menuLateral: true,
  },
  {
    code: "tl_rel_ti",
    name: "Relatórios de TI",
    menu: "Relatórios de TI",
    route: "/relatorios-ti",
    modulo: "ti",
    perm: "rel_ti",
    icone: "relatorios",
    menuLateral: true,
  },
  {
    code: "tl_banco_dados",
    name: "Banco de Dados",
    menu: "Banco de Dados",
    route: "/banco-dados",
    modulo: "ti",
    perm: "",
    papeis: ["superadmin"],
    icone: "banco",
    menuLateral: true,
  },
  {
    code: "tl_situacao_instalacao",
    name: "Situação da instalação",
    menu: "Situação da instalação",
    route: "/situacao-instalacao",
    modulo: "ti",
    perm: "",
    papeis: ["superadmin"],
    icone: "checklist",
    menuLateral: true,
  },
  {
    code: "tl_primeira_configuracao",
    name: "Primeira configuração",
    menu: "Primeira configuração",
    route: "/primeira-configuracao",
    modulo: "ti",
    perm: "",
    papeis: ["superadmin"],
    icone: "checklist",
    menuLateral: false,
  },
  {
    code: "tl_certificados",
    name: "Certificados Digitais",
    menu: "Certificados",
    route: "/certificados",
    modulo: "ti",
    perm: "",
    papeis: ["superadmin"],
    icone: "certificado",
    menuLateral: true,
  },
  {
    code: "tl_empresa",
    name: "Cadastro da Empresa",
    menu: "Cadastro da Empresa",
    route: "/empresa",
    modulo: "ti",
    perm: "",
    papeis: ["superadmin"],
    icone: "empresa",
    menuLateral: true,
  },
  {
    code: "tl_email",
    name: "E-mail de Envio",
    menu: "E-mail",
    route: "/email",
    modulo: "ti",
    perm: "",
    papeis: ["superadmin"],
    icone: "email",
    menuLateral: true,
  },
  {
    code: "tl_temas_sistema",
    name: "Temas do Sistema",
    menu: "Temas do Sistema",
    route: "/temas-sistema",
    modulo: "ti",
    perm: "",
    papeis: ["superadmin"],
    icone: "tema",
    menuLateral: true,
  },
  {
    code: "tl_minha_conta",
    name: "Minha conta",
    menu: "Minha conta",
    route: "/conta",
    modulo: "sistema",
    perm: "",
    icone: "conta",
    menuLateral: true,
  },
  {
    code: "tl_tema",
    name: "Tema",
    menu: "Tema",
    route: "/tema",
    modulo: "sistema",
    perm: "",
    papeis: ["admin", "superadmin"],
    icone: "tema",
    menuLateral: false,
  },
];

type Perfil = { role: string; permissoes: string } | null | undefined;

export function podeVerTela(tela: Tela, perfil: Perfil): boolean {
  if (!perfil) return false;
  if (tela.papeis && !tela.papeis.includes(perfil.role)) return false;
  return !tela.perm || pode(perfil.role, perfil.permissoes, tela.perm);
}

/** Tela da rota atual (a rota mais longa que bate). */
export function telaDaRota(caminho: string): Tela | undefined {
  return TELAS.filter((t) => caminho === t.route || caminho.startsWith(`${t.route}/`)).sort(
    (a, b) => b.route.length - a.route.length,
  )[0];
}

const semAcento = (texto: string) =>
  texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Busca rápida (Ctrl+K): por código tl_, nome ou módulo. */
export function buscarTelas(termo: string, perfil: Perfil): Tela[] {
  const q = semAcento(termo.trim());
  const visiveis = TELAS.filter((t) => podeVerTela(t, perfil));
  if (!q) return visiveis;
  const nomeModulo = (t: Tela) => MODULOS.find((m) => m.id === t.modulo)?.nome ?? "";
  return visiveis
    .map((t) => {
      const code = t.code.toLowerCase();
      const alvo = semAcento(`${t.name} ${t.menu} ${nomeModulo(t)} ${t.submodulo ?? ""}`);
      const pontos = code === q || code === `tl_${q}` ? 3 : code.includes(q) ? 2 : alvo.includes(q) ? 1 : 0;
      return { t, pontos };
    })
    .filter((x) => x.pontos > 0)
    .sort((a, b) => b.pontos - a.pontos)
    .map((x) => x.t);
}
