import { createServerFn } from "@tanstack/react-start";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { emTransacao, getSql } from "@/lib/db";
import { num } from "@/lib/money";
import { limparPermissoes, pode } from "@/lib/permissoes";
import { NOMES_MODELOS } from "@/lib/modelos-tema";
import { minutosValidos } from "@/lib/tempo-sessao";
import { cnpjValido, documentoValido } from "@/lib/documento";
import { XMLParser } from "fast-xml-parser";
import { caixaAlta } from "@/lib/mascaras";

const ADMIN_EMAIL = "admin@haloop.com.br";
const ADMIN_PASSWORD = "admin";
const ADMIN_USERNAME = "admin";
const STATUSES = ["pendente", "aprovado", "rejeitado", "venda", "cancelado"];
const PAGS = ["aberto", "parcial", "pago"];
const PAYS = ["", "PIX", "Boleto", "Cartão de Crédito", "Dinheiro", "Transferência"];
function clip(value, max) {
  return String(value ?? "")
    .trim()
    .slice(0, max);
}
function usernameOf(value) {
  const username = clip(value, 32).toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username))
    throw new Error("Use um usuário de 3 a 32 caracteres: letras, números, ponto, _ ou -.");
  return username;
}
function asStatus(value) {
  return STATUSES.includes(value) ? value : "pendente";
}
function asPag(value) {
  return PAGS.includes(value) ? value : "aberto";
}
// rev.68: formas de pagamento vêm de cd_formas_pagamento (Contas e Caixas)
function asPay(value) {
  return clip(value, 40);
}
function parseItens(value) {
  let raw = value;
  if (typeof value === "string")
    try {
      raw = JSON.parse(value);
    } catch {
      return [];
    }
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 80)
    .map((row) => {
      const item = row;
      return {
        desc: caixaAlta(clip(item.desc, 240)),
        qtd: Math.max(0, num(item.qtd)),
        unit: Math.max(0, num(item.unit)),
        // rev.55: código do produto do Catálogo (quando o item veio do Catálogo)
        ...(item.produtoId ? { produtoId: clip(item.produtoId, 20).replace(/\D/g, "") } : {}),
      };
    })
    .filter((item) => item.desc.length > 0);
}
function compute(itens, desconto, descontoPct, imposto) {
  const subtotal = itens.reduce((sum, item) => sum + item.qtd * item.unit, 0);
  const descontoValor = Math.min(
    subtotal,
    Math.max(0, desconto) + (subtotal * Math.max(0, descontoPct)) / 100,
  );
  const base = Math.max(0, subtotal - descontoValor);
  const impostoValor = (base * Math.max(0, imposto)) / 100;
  return {
    subtotal: round2(subtotal),
    total: round2(base + impostoValor),
  };
}
function round2(n) {
  return Math.round(n * 100) / 100;
}
function mapOrc(row) {
  return {
    id: String(row.id),
    estoqueId: row.estoque_id ? String(row.estoque_id) : "",
    seq: num(row.seq),
    numero: String(row.numero ?? ""),
    osSeq: num(row.os_seq),
    osNumero: String(row.os_numero ?? ""),
    data: String(row.data ?? "").slice(0, 10),
    validade: num(row.validade) || 15,
    status: asStatus(row.status),
    clienteNome: String(row.cliente_nome ?? ""),
    clienteDoc: String(row.cliente_doc ?? ""),
    clienteTelefone: String(row.cliente_telefone ?? ""),
    clienteEmail: String(row.cliente_email ?? ""),
    clienteEndereco: String(row.cliente_endereco ?? ""),
    itens: parseItens(row.itens),
    desconto: num(row.desconto),
    descontoPct: num(row.desconto_pct),
    imposto: num(row.imposto),
    pagamento: String(row.pagamento ?? ""),
    pagStatus: asPag(row.pag_status),
    valorPago: num(row.valor_pago),
    parcelas: num(row.parcelas) || 1,
    prazoDias: Number(row.prazo_dias) || 0,
    primeiroVencimento: row.primeiro_vencimento ? String(row.primeiro_vencimento).slice(0, 10) : "",
    observacoes: String(row.observacoes ?? ""),
    subtotal: num(row.subtotal),
    total: num(row.total),
    createdBy: String(row.created_by ?? ""),
    nfeChave: String(row.nfe_chave ?? ""),
    nfeProtocolo: String(row.nfe_protocolo ?? ""),
    nfeNumero: String(row.nfe_numero ?? ""),
    nfseNumero: String(row.nfse_numero ?? ""),
    nfseProtocolo: String(row.nfse_protocolo ?? ""),
  };
}
function senhaVencida(expira, em) {
  if (!expira || !em) return false;
  const momento = new Date(em).getTime();
  if (Number.isNaN(momento)) return false;
  return Date.now() - momento > 2592e6;
}
function montarPerfil(row, id, name, username, role) {
  return {
    userId: id,
    name,
    username,
    role,
    ativo: row ? row.ativo !== false : true,
    trocarSenha:
      Boolean(row?.trocar_senha) || senhaVencida(Boolean(row?.senha_expira), row?.senha_em ?? null),
    senhaExpira: Boolean(row?.senha_expira),
    // rev.63: perfis (vários) e grupo de auditoria; grupoNome = nomes dos perfis (aparece no menu)
    grupoId: "",
    grupoNome: row?.perfis_nome || "",
    perfis: String(row?.perfis_ids ?? "")
      .split(",")
      .filter(Boolean),
    grupoUsuarioId: row?.grupo_usuario_id ? String(row.grupo_usuario_id) : "",
    grupoUsuarioNome: row?.grupo_usuario_nome || "",
    permissoes: row?.permissoes || "",
  };
}
async function member(userId) {
  const id = String(userId);
  const sql = await getSql();
  const existing = await sql`
    select p.user_id, p.name, p.role, p.username, p.ativo, p.trocar_senha, p.senha_expira, p.senha_em,
           p.grupo_usuario_id, gu.nome as grupo_usuario_nome,
           (select coalesce(string_agg(pf.permissoes, ','), '') from cd_usuario_perfis up
              join cd_perfis pf on pf.id = up.perfil_id where up.user_id = p.user_id) as permissoes,
           (select coalesce(string_agg(pf.nome, ', ' order by pf.nome), '') from cd_usuario_perfis up
              join cd_perfis pf on pf.id = up.perfil_id where up.user_id = p.user_id) as perfis_nome,
           (select coalesce(string_agg(up.perfil_id::text, ','), '') from cd_usuario_perfis up
              where up.user_id = p.user_id) as perfis_ids
    from cd_usuarios p
    left join cd_grupos_usuarios gu on gu.id = p.grupo_usuario_id
    where p.user_id = ${id}
  `;
  const account = await sql`
    select name, email from "user" where id = ${id}
  `;
  const email = account[0]?.email ?? "";
  const name = account[0]?.name || existing[0]?.name || "Usuário";
  const derived = (existing[0]?.username || email.split("@")[0] || "usuario").toLowerCase();
  if (existing[0]) {
    if (existing[0].ativo === false) throw new Error("Usuário inativo.");
    const role = papel(existing[0].role, email);
    const username = role === "superadmin" && email === ADMIN_EMAIL ? ADMIN_USERNAME : derived;
    if (existing[0].role !== role || !existing[0].username)
      await sql`update cd_usuarios set role = ${role}, name = ${name}, username = ${username} where user_id = ${id}`;
    return {
      ...montarPerfil(existing[0], id, name, username, role),
      email,
    };
  }
  const count = await sql`select count(*)::int as n from cd_usuarios`;
  const role = num(count[0]?.n) === 0 ? "superadmin" : papel("", email);
  const username = role === "superadmin" && email === ADMIN_EMAIL ? ADMIN_USERNAME : derived;
  await sql`
    insert into cd_usuarios (user_id, name, role, username)
    values (${id}, ${name}, ${role}, ${username})
    on conflict (user_id) do nothing
  `;
  return {
    ...montarPerfil(undefined, id, name, username, role),
    email,
  };
}
function papel(valor, email) {
  if (valor === "superadmin" || email === ADMIN_EMAIL) return "superadmin";
  if (valor === "admin") return "admin";
  return "vendedor";
}
function ehDono(role) {
  return role === "admin" || role === "superadmin";
}
// rev.63: vê todos os orçamentos quem é dono do sistema ou tem "Ver orçamentos de todos"; os demais, só os próprios
function veTodos(who) {
  return ehDono(who.role) || pode(who.role, who.permissoes, "orcamentos_todos");
}
async function exigirOrcamento(who, id) {
  const sql = await getSql();
  const rows = await sql`select created_by::text as created_by from cd_orcamentos where id = ${id}`;
  if (!rows[0]) throw new Error("Orçamento não encontrado.");
  if (veTodos(who)) return;
  if (rows[0].created_by !== who.userId) throw new Error("Esse orçamento é de outro usuário.");
}
function exigir(who, chave) {
  if (!pode(who.role, who.permissoes, chave)) throw new Error("Seu usuário não tem acesso a esta ação.");
}
function exigirAlgum(who, chaves) {
  if (!chaves.some((chave) => pode(who.role, who.permissoes, chave)))
    throw new Error("Seu usuário não tem acesso a esta ação.");
}
// rev.63: inativar/excluir usuário é "editar" na tela Usuários
async function exigirUsuarios(userId) {
  const who = await member(userId);
  exigir(who, "usuarios_editar");
  return who;
}
async function exigirSuper(userId) {
  const who = await member(userId);
  if (who.role !== "superadmin") throw new Error("Apenas o administrador do sistema pode fazer isso.");
  return who;
}
export const bootstrapAdmin = createServerFn({ method: "POST" }).handler(async () => {
  const sql = await getSql();
  const found = await sql`select id from "user" where email = ${ADMIN_EMAIL}`;
  if (found[0]) {
    await sql`
      insert into cd_usuarios (user_id, name, role, username)
      values (${found[0].id}, 'Administrador', 'superadmin', ${ADMIN_USERNAME})
      on conflict (user_id) do update set role = 'superadmin', username = ${ADMIN_USERNAME}
    `;
    return {
      email: ADMIN_EMAIL,
      ready: true,
    };
  }
  const hash = await hashPassword(ADMIN_PASSWORD);
  const now = new Date().toISOString();
  const id = (
    await sql`
    insert into "user" ("name", "email", "emailVerified", "createdAt", "updatedAt")
    values ('Administrador', ${ADMIN_EMAIL}, true, ${now}, ${now})
    returning id
  `
  )[0].id;
  await sql`
    insert into "account" ("accountId", "providerId", "userId", "password", "createdAt", "updatedAt")
    values (${String(id)}, 'credential', ${id}, ${hash}, ${now}, ${now})
  `;
  await sql`
    insert into cd_usuarios (user_id, name, role, username)
    values (${id}, 'Administrador', 'admin', ${ADMIN_USERNAME})
    on conflict (user_id) do update set role = 'admin', username = ${ADMIN_USERNAME}
  `;
  return {
    email: ADMIN_EMAIL,
    ready: true,
  };
});
export const ensureProfile = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => member(context.userId));
function crtOf(value) {
  return value === "2" || value === "3" ? value : "1";
}
function ambienteOf(value) {
  return value === "producao" ? "producao" : "homologacao";
}
function imageOf(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (!/^data:image\/(png|jpeg|jpg|webp);base64,[a-z0-9+/=\s]+$/i.test(raw) || raw.length > 6e5)
    throw new Error("A logo precisa ser PNG, JPG ou WebP de até 400 KB.");
  return raw;
}
function corOf(value) {
  const raw = String(value ?? "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw.toLowerCase() : "#0056b3";
}
function fundoModo(value) {
  return value === "cor" || value === "imagem" ? value : "padrao";
}
function fundoOf(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (!/^data:image\/(png|jpeg|jpg|webp);base64,[a-z0-9+/=\s]+$/i.test(raw) || raw.length > 9e5)
    throw new Error("O fundo precisa ser PNG, JPG ou WebP de até 600 KB.");
  return raw;
}
function corOpcional(value, fallback) {
  const raw = String(value ?? "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw.toLowerCase() : fallback;
}
function logoPosicaoOf(value) {
  return value === "centro" ? "centro" : "lado";
}
function loginLadoOf(value) {
  return value === "esquerda" || value === "direita" ? value : "centro";
}
function faviconOf(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (!/^data:image\/(png|jpeg|jpg|webp);base64,[a-z0-9+/=\s]+$/i.test(raw) || raw.length > 18e4)
    throw new Error("O favicon precisa ser PNG, JPG ou WebP de até 100 KB.");
  return raw;
}
const emptyEmpresa = () => ({
  fantasia: "",
  nome: "Minha empresa",
  cnpj: "",
  telefone: "",
  email: "",
  local: "",
  ie: "",
  im: "",
  crt: "1",
  cep: "",
  logradouro: "",
  numeroEnd: "",
  bairro: "",
  municipio: "",
  uf: "",
  codigoMunicipio: "",
  ambiente: "homologacao",
  serieNfe: "1",
  codigoServico: "0107",
  aliquotaIss: 5,
  logo: "",
  logoClara: "",
  cor: "#0056b3",
  fundoModoLogin: "padrao",
  fundoModoSistema: "padrao",
  fundoLogin: "",
  fundoSistema: "",
  corFundoLogin: "#0a121c",
  corFundoSistema: "#0d1520",
  textoLogin: "",
  subtituloLogin: "",
  corTexto: "#e8eef3",
  corCard: "#15202b",
  corMenu: "#0d1520",
  logoPosicao: "lado",
  nomeRodape: "",
  loginLado: "centro",
  favicon: "",
  logoMenu: "",
  logoLogin: "",
  logoSistema: "",
  tituloAba: "",
});
function mapEmpresa(row) {
  if (!row) return emptyEmpresa();
  return {
    nome: String(row.nome ?? ""),
    fantasia: String(row.nome_fantasia ?? ""),
    cnpj: String(row.cnpj ?? ""),
    telefone: String(row.telefone ?? ""),
    email: String(row.email ?? ""),
    local: String(row.local ?? ""),
    ie: String(row.ie ?? ""),
    im: String(row.im ?? ""),
    crt: crtOf(row.crt),
    cep: String(row.cep ?? ""),
    logradouro: String(row.logradouro ?? ""),
    numeroEnd: String(row.numero_end ?? ""),
    bairro: String(row.bairro ?? ""),
    municipio: String(row.municipio ?? "ARAGUAINA"),
    uf: String(row.uf ?? "TO"),
    codigoMunicipio: String(row.codigo_municipio ?? "1702109"),
    ambiente: ambienteOf(row.ambiente),
    serieNfe: String(row.serie_nfe ?? "1") || "1",
    codigoServico: String(row.codigo_servico ?? "0107"),
    aliquotaIss: num(row.aliquota_iss) || 5,
    logo: String(row.logo ?? ""),
    logoClara: String(row.logo_clara ?? ""),
    cor: corOf(row.cor),
    fundoModoLogin: fundoModo(row.fundo_modo_login),
    fundoModoSistema: fundoModo(row.fundo_modo_sistema),
    fundoLogin: String(row.fundo_login ?? ""),
    fundoSistema: String(row.fundo_sistema ?? ""),
    corFundoLogin: corOpcional(row.cor_fundo_login, "#0a121c"),
    corFundoSistema: corOpcional(row.cor_fundo_sistema, "#0d1520"),
    textoLogin: String(row.texto_login ?? ""),
    subtituloLogin: String(row.subtitulo_login ?? ""),
    corTexto: corOpcional(row.cor_texto, "#e8eef3"),
    corCard: corOpcional(row.cor_card, "#15202b"),
    corMenu: corOpcional(row.cor_menu, "#0d1520"),
    logoPosicao: logoPosicaoOf(row.logo_posicao),
    nomeRodape: String(row.nome_rodape ?? ""),
    loginLado: loginLadoOf(row.login_lado),
    favicon: String(row.favicon ?? ""),
    logoMenu: String(row.logo_menu ?? ""),
    logoLogin: String(row.logo_login ?? ""),
    logoSistema: String(row.logo_sistema ?? ""),
    tituloAba: String(row.titulo_aba ?? ""),
  };
}
export const getEmpresa = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await member(context.userId);
    return mapEmpresa((await (await getSql())`select * from cd_empresa where id = 1`)[0]);
  });
const marcaVazia = () => ({
  nome: "",
  logo: "",
  logoClara: "",
  cor: "#0056b3",
  local: "",
  fundoModoLogin: "padrao",
  fundoModoSistema: "padrao",
  fundoLogin: "",
  fundoSistema: "",
  corFundoLogin: "#0a121c",
  corFundoSistema: "#0d1520",
  textoLogin: "",
  subtituloLogin: "",
  corTexto: "#e8eef3",
  corCard: "#15202b",
  corMenu: "#0d1520",
  logoPosicao: "lado",
  nomeRodape: "",
  loginLado: "centro",
  favicon: "",
  logoMenu: "",
  logoLogin: "",
  logoSistema: "",
  tituloAba: "",
});
export const getMarca = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const row = (
      await (await getSql())`
      select nome, logo, logo_clara, cor, local, fundo_modo_login, fundo_modo_sistema,
             fundo_login, fundo_sistema, cor_fundo_login, cor_fundo_sistema,
             texto_login, subtitulo_login, cor_texto, cor_card, cor_menu, logo_posicao, nome_rodape, login_lado, favicon, logo_menu, logo_login, logo_sistema, titulo_aba
      from cd_empresa where id = 1
    `
    )[0];
    return {
      nome: String(row?.nome ?? "").trim(),
      logo: String(row?.logo ?? ""),
      logoClara: String(row?.logo_clara ?? ""),
      cor: corOf(row?.cor),
      local: String(row?.local ?? ""),
      fundoModoLogin: fundoModo(row?.fundo_modo_login),
      fundoModoSistema: fundoModo(row?.fundo_modo_sistema),
      fundoLogin: String(row?.fundo_login ?? ""),
      fundoSistema: String(row?.fundo_sistema ?? ""),
      corFundoLogin: corOpcional(row?.cor_fundo_login, "#0a121c"),
      corFundoSistema: corOpcional(row?.cor_fundo_sistema, "#0d1520"),
      textoLogin: String(row?.texto_login ?? ""),
      subtituloLogin: String(row?.subtitulo_login ?? ""),
      corTexto: corOpcional(row?.cor_texto, "#e8eef3"),
      corCard: corOpcional(row?.cor_card, "#15202b"),
      corMenu: corOpcional(row?.cor_menu, "#0d1520"),
      logoPosicao: logoPosicaoOf(row?.logo_posicao),
      nomeRodape: String(row?.nome_rodape ?? ""),
      loginLado: loginLadoOf(row?.login_lado),
      favicon: String(row?.favicon ?? ""),
      logoMenu: String(row?.logo_menu ?? ""),
      logoLogin: String(row?.logo_login ?? ""),
      logoSistema: String(row?.logo_sistema ?? ""),
      tituloAba: String(row?.titulo_aba ?? ""),
    };
  } catch {
    return marcaVazia();
  }
});
export const saveEmpresa = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    // rev.42: Minha empresa em CAIXA ALTA (menos o e-mail)
    const alta = (valor, max) => caixaAlta(clip(valor, max));
    const nome = alta(row.nome, 120);
    return {
      ...emptyEmpresa(),
      nome,
      fantasia: alta(row.fantasia, 120),
      cnpj: (() => {
        const cnpj = clip(row.cnpj, 24);
        // rev.52: confere os dígitos do CNPJ da empresa
        if (cnpj && !cnpjValido(cnpj)) throw new Error("CNPJ da empresa inválido. Confira os números.");
        return cnpj;
      })(),
      telefone: clip(row.telefone, 32),
      email: clip(row.email, 120),
      local: alta(row.local, 160),
      ie: alta(row.ie, 20),
      im: alta(row.im, 20),
      crt: crtOf(row.crt),
      cep: clip(row.cep, 12),
      logradouro: alta(row.logradouro, 120),
      numeroEnd: alta(row.numeroEnd, 16),
      bairro: alta(row.bairro, 60),
      municipio: alta(row.municipio, 60),
      uf: clip(row.uf, 2).toUpperCase(),
      codigoMunicipio: clip(row.codigoMunicipio, 7),
      ambiente: ambienteOf(row.ambiente),
      serieNfe: clip(row.serieNfe, 3) || "1",
      codigoServico: clip(row.codigoServico, 10) || "0107",
      aliquotaIss: Math.min(100, Math.max(0, num(row.aliquotaIss))),
      logo: imageOf(row.logo),
      logoClara: imageOf(row.logoClara),
      cor: corOf(row.cor),
      fundoModoLogin: fundoModo(row.fundoModoLogin),
      fundoModoSistema: fundoModo(row.fundoModoSistema),
      fundoLogin: fundoOf(row.fundoLogin),
      fundoSistema: fundoOf(row.fundoSistema),
      corFundoLogin: corOpcional(row.corFundoLogin, "#0a121c"),
      corFundoSistema: corOpcional(row.corFundoSistema, "#0d1520"),
      textoLogin: clip(row.textoLogin, 80),
      subtituloLogin: clip(row.subtituloLogin, 240),
      corTexto: corOpcional(row.corTexto, "#e8eef3"),
      corCard: corOpcional(row.corCard, "#15202b"),
      corMenu: corOpcional(row.corMenu, "#0d1520"),
      logoPosicao: logoPosicaoOf(row.logoPosicao),
      nomeRodape: clip(row.nomeRodape, 80),
      loginLado: loginLadoOf(row.loginLado),
      favicon: faviconOf(row.favicon),
      logoMenu: imageOf(row.logoMenu),
      logoLogin: imageOf(row.logoLogin),
      logoSistema: imageOf(row.logoSistema),
      tituloAba: clip(row.tituloAba, 80),
    };
  })
  .handler(async ({ context, data }) => {
    await exigirSuper(context.userId);
    await (await getSql())`
      insert into cd_empresa (
        id, nome, nome_fantasia, cnpj, telefone, email, local, ie, im, crt, cep, logradouro, numero_end,
        bairro, municipio, uf, codigo_municipio, ambiente, serie_nfe, codigo_servico, aliquota_iss,
        logo, logo_clara, cor, fundo_modo_login, fundo_modo_sistema, fundo_login, fundo_sistema,
        cor_fundo_login, cor_fundo_sistema, texto_login, subtitulo_login, cor_texto, cor_card, cor_menu, logo_posicao, nome_rodape, login_lado, favicon, logo_menu, logo_login, logo_sistema, titulo_aba
      ) values (
        1, ${data.nome}, ${data.fantasia}, ${data.cnpj}, ${data.telefone}, ${data.email}, ${data.local},
        ${data.ie}, ${data.im}, ${data.crt}, ${data.cep}, ${data.logradouro}, ${data.numeroEnd},
        ${data.bairro}, ${data.municipio}, ${data.uf}, ${data.codigoMunicipio}, ${data.ambiente},
        ${data.serieNfe}, ${data.codigoServico}, ${data.aliquotaIss},
        ${data.logo}, ${data.logoClara}, ${data.cor},
        ${data.fundoModoLogin}, ${data.fundoModoSistema}, ${data.fundoLogin}, ${data.fundoSistema},
        ${data.corFundoLogin}, ${data.corFundoSistema},
        ${data.textoLogin}, ${data.subtituloLogin}, ${data.corTexto}, ${data.corCard}, ${data.corMenu}, ${data.logoPosicao}, ${data.nomeRodape}, ${data.loginLado}, ${data.favicon}, ${data.logoMenu}, ${data.logoLogin}, ${data.logoSistema}, ${data.tituloAba}
      )
      on conflict (id) do update set
        nome = excluded.nome,
        nome_fantasia = excluded.nome_fantasia,
        cnpj = excluded.cnpj,
        telefone = excluded.telefone,
        email = excluded.email,
        local = excluded.local,
        ie = excluded.ie,
        im = excluded.im,
        crt = excluded.crt,
        cep = excluded.cep,
        logradouro = excluded.logradouro,
        numero_end = excluded.numero_end,
        bairro = excluded.bairro,
        municipio = excluded.municipio,
        uf = excluded.uf,
        codigo_municipio = excluded.codigo_municipio,
        ambiente = excluded.ambiente,
        serie_nfe = excluded.serie_nfe,
        codigo_servico = excluded.codigo_servico,
        aliquota_iss = excluded.aliquota_iss,
        logo = excluded.logo,
        logo_clara = excluded.logo_clara,
        cor = excluded.cor,
        fundo_modo_login = excluded.fundo_modo_login,
        fundo_modo_sistema = excluded.fundo_modo_sistema,
        fundo_login = excluded.fundo_login,
        fundo_sistema = excluded.fundo_sistema,
        cor_fundo_login = excluded.cor_fundo_login,
        cor_fundo_sistema = excluded.cor_fundo_sistema,
        texto_login = excluded.texto_login,
        subtitulo_login = excluded.subtitulo_login,
        cor_texto = excluded.cor_texto,
        cor_card = excluded.cor_card,
        cor_menu = excluded.cor_menu,
        logo_posicao = excluded.logo_posicao,
        nome_rodape = excluded.nome_rodape,
        login_lado = excluded.login_lado,
        favicon = excluded.favicon,
        logo_menu = excluded.logo_menu,
        logo_login = excluded.logo_login,
        logo_sistema = excluded.logo_sistema,
        titulo_aba = excluded.titulo_aba
    `;
    return data;
  });
export const listClientes = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    exigirAlgum(await member(context.userId), ["clientes", "orcamentos"]);
    const rows = await (await getSql())`
      select id, nome, documento, telefone, email, endereco, cep, numero, bairro, municipio, uf
      from cd_clientes order by nome
    `;
    // rev.44: o código (id) vai como texto, igual aos produtos; com número o seletor
    // "Cliente cadastrado" do orçamento não encontrava o cliente escolhido.
    return rows.map((row) => ({ ...row, id: String(row.id) }));
  });
async function exigirEmpresa(sql) {
  const rows = await sql`select nome from cd_empresa where id = 1`;
  if (!String(rows[0]?.nome ?? "").trim())
    throw new Error("Cadastre a empresa em Gestão de TI › Cadastro da Empresa antes de continuar.");
}
export const saveCliente = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    // rev.42: cadastro de clientes em CAIXA ALTA (menos o e-mail)
    const alta = (valor, max) => caixaAlta(clip(valor, max));
    const nome = alta(row.nome, 140);
    if (!nome) throw new Error("Informe o nome do cliente.");
    // rev.52: confere os dígitos do CPF/CNPJ
    if (!documentoValido(clip(row.documento, 32)))
      throw new Error("CPF ou CNPJ do cliente inválido. Confira os números.");
    return {
      id: clip(row.id, 80),
      nome,
      documento: alta(row.documento, 32),
      telefone: clip(row.telefone, 32),
      email: clip(row.email, 120),
      endereco: alta(row.endereco, 200),
      cep: clip(row.cep, 12),
      numero: alta(row.numero, 16),
      bairro: alta(row.bairro, 60),
      municipio: alta(row.municipio, 60),
      uf: alta(row.uf, 2),
    };
  })
  .handler(async ({ context, data }) => {
    exigir(await member(context.userId), data.id ? "clientes_editar" : "clientes_criar");
    const sql = await getSql();
    await exigirEmpresa(sql);
    if (data.id) {
      await sql`
        update cd_clientes set
          nome = ${data.nome},
          documento = ${data.documento},
          telefone = ${data.telefone},
          email = ${data.email},
          endereco = ${data.endereco},
          cep = ${data.cep},
          numero = ${data.numero},
          bairro = ${data.bairro},
          municipio = ${data.municipio},
          uf = ${data.uf}
        where id = ${data.id}
      `;
      return data;
    }
    const created = await sql`
      insert into cd_clientes (nome, documento, telefone, email, endereco, cep, numero, bairro, municipio, uf, created_by)
      values (
        ${data.nome}, ${data.documento}, ${data.telefone}, ${data.email}, ${data.endereco},
        ${data.cep}, ${data.numero}, ${data.bairro}, ${data.municipio}, ${data.uf}, ${context.userId}
      )
      returning id
    `;
    return {
      ...data,
      id: String(created[0].id),
    };
  });
export const deleteCliente = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id) => clip(id, 80))
  .handler(async ({ context, data: id }) => {
    exigir(await member(context.userId), "clientes_excluir");
    if (!id) return { ok: false };
    await (await getSql())`delete from cd_clientes where id = ${id}`;
    return { ok: true };
  });
export const listProdutos = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    exigirAlgum(await member(context.userId), ["produtos", "orcamentos", "produtos_cadastro", "entrada_nfe"]);
    return (
      await (await getSql())`
      select id, descricao, valor, unidade, tipo, ncm, cfop, cst,
             controla_estoque, estoque_minimo, estoque_saldo, custo_medio
      from cd_produtos order by descricao
    `
    ).map((row) => ({
      id: String(row.id),
      descricao: String(row.descricao ?? ""),
      valor: num(row.valor),
      unidade: String(row.unidade || "UNI"),
      tipo: row.tipo === "produto" ? "produto" : "servico",
      ncm: String(row.ncm ?? ""),
      cfop: String(row.cfop ?? ""),
      cst: String(row.cst ?? ""),
      // rev.55: estoque
      controlaEstoque: row.tipo === "produto" && Boolean(row.controla_estoque),
      estoqueMinimo: num(row.estoque_minimo),
      estoqueSaldo: num(row.estoque_saldo),
      custoMedio: num(row.custo_medio),
    }));
  });
export const saveProduto = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const descricao = caixaAlta(clip(row.descricao, 180)); // rev.42: caixa alta
    if (!descricao) throw new Error("Informe a descrição.");
    return {
      id: clip(row.id, 80),
      descricao,
      valor: Math.max(0, num(row.valor)),
      unidade: clip(row.unidade, 16).toUpperCase() || "UNI",
      tipo: row.tipo === "produto" ? "produto" : "servico",
      ncm: clip(row.ncm, 8),
      cfop: clip(row.cfop, 4),
      cst: clip(row.cst, 3),
      // rev.55: serviço nunca controla estoque
      controlaEstoque: row.tipo === "produto" && row.controlaEstoque !== false,
      estoqueMinimo: row.tipo === "produto" ? Math.max(0, num(row.estoqueMinimo)) : 0,
    };
  })
  .handler(async ({ context, data }) => {
    exigir(await member(context.userId), data.id ? "produtos_editar" : "produtos_criar");
    const sql = await getSql();
    await exigirEmpresa(sql);
    if (data.id) {
      await sql`
        update cd_produtos set
          descricao = ${data.descricao},
          valor = ${data.valor},
          unidade = ${data.unidade},
          tipo = ${data.tipo},
          ncm = ${data.ncm},
          cfop = ${data.cfop},
          cst = ${data.cst},
          controla_estoque = ${data.controlaEstoque},
          estoque_minimo = ${data.estoqueMinimo}
        where id = ${data.id}
      `;
      return data;
    }
    const created = await sql`
      insert into cd_produtos (descricao, valor, unidade, tipo, ncm, cfop, cst, controla_estoque, estoque_minimo, created_by)
      values (${data.descricao}, ${data.valor}, ${data.unidade}, ${data.tipo}, ${data.ncm}, ${data.cfop}, ${data.cst},
              ${data.controlaEstoque}, ${data.estoqueMinimo}, ${context.userId})
      returning id
    `;
    return {
      ...data,
      id: String(created[0].id),
    };
  });
export const deleteProduto = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id) => clip(id, 80))
  .handler(async ({ context, data: id }) => {
    exigir(await member(context.userId), "produtos_excluir");
    if (!id) return { ok: false };
    const sql = await getSql();
    // rev.55: produto com histórico de estoque não pode ser apagado (o histórico ficaria sem produto)
    const movs = await sql`select 1 from cd_estoque_movimentos where produto_id = ${id} limit 1`;
    if (movs[0]) throw new Error("Este produto já tem movimentação de estoque e não pode ser excluído.");
    await sql`delete from cd_produtos where id = ${id}`;
    return { ok: true };
  });
function readOrcInput(input, requireId) {
  const row = input ?? {};
  const itens = parseItens(row.itens);
  if (!itens.length) throw new Error("Adicione pelo menos um item.");
  const id = clip(row.id, 80);
  if (requireId && !id) throw new Error("Orçamento inválido.");
  const data = clip(row.data, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) throw new Error("Data inválida.");
  return {
    estoqueId: clip(row.estoqueId, 12),
    id,
    data,
    validade: Math.min(365, Math.max(1, Math.round(num(row.validade) || 15))),
    status: asStatus(row.status),
    clienteNome: caixaAlta(clip(row.clienteNome, 140)),
    clienteDoc: (() => {
      const doc = clip(row.clienteDoc, 32);
      // rev.52: confere os dígitos do CPF/CNPJ do cliente no orçamento
      if (!documentoValido(doc)) throw new Error("CPF ou CNPJ do cliente inválido. Confira os números.");
      return doc;
    })(),
    clienteTelefone: clip(row.clienteTelefone, 32),
    clienteEmail: clip(row.clienteEmail, 120),
    clienteEndereco: caixaAlta(clip(row.clienteEndereco, 200)),
    itens,
    desconto: Math.max(0, num(row.desconto)),
    descontoPct: Math.min(100, Math.max(0, num(row.descontoPct))),
    imposto: Math.min(100, Math.max(0, num(row.imposto))),
    pagamento: asPay(row.pagamento),
    pagStatus: asPag(row.pagStatus),
    valorPago: Math.max(0, num(row.valorPago)),
    parcelas: Math.min(24, Math.max(1, Math.trunc(num(row.parcelas)) || 1)),
    // rev.73: boleto com prazo (10, 15 ou 20 dias), parcela única
    prazoDias:
      String(row.pagamento ?? "")
        .trim()
        .toLowerCase() === "boleto" && [10, 15, 20].includes(Number(row.prazoDias))
        ? Number(row.prazoDias)
        : null,
    primeiroVencimento: /^\d{4}-\d{2}-\d{2}$/.test(String(row.primeiroVencimento ?? ""))
      ? String(row.primeiroVencimento)
      : "",
    observacoes: caixaAlta(clip(row.observacoes, 2e3)),
    numero: clip(row.numero, 32),
  };
}
// rev.48: orçamento pendente com o prazo (data + validade em dias) vencido vira "cancelado".
// Roda sempre que a lista de orçamentos, o painel ou os relatórios são abertos.
async function cancelarVencidos(sql) {
  await sql`
    update cd_orcamentos set status = 'cancelado', updated_at = now()
    where status = 'pendente'
      and data + validade < (now() at time zone 'America/Sao_Paulo')::date
  `;
}
export const listOrcamentos = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const who = await member(context.userId);
    exigirAlgum(who, ["orcamentos", "painel"]);
    const sql = await getSql();
    await cancelarVencidos(sql);
    return (
      veTodos(who)
        ? await sql`select * from cd_orcamentos order by data desc, seq desc`
        : await sql`
            select * from cd_orcamentos where created_by = ${who.userId} order by data desc, seq desc
          `
    ).map(mapOrc);
  });
// rev.38: dados para a tela Relatórios (mesma regra de visibilidade dos orçamentos)
export const dadosRelatorio = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const who = await member(context.userId);
    exigir(who, "relatorios");
    const sql = await getSql();
    await cancelarVencidos(sql);
    // rev.63: o "grupo" do relatório é o grupo de auditoria do vendedor
    const rows = await sql`
      select o.*, coalesce(p.name, '') as vendedor_nome, coalesce(g.nome, '') as grupo_nome
      from cd_orcamentos o
      left join cd_usuarios p on p.user_id = o.created_by
      left join cd_grupos_usuarios g on g.id = p.grupo_usuario_id
      order by o.data desc, o.seq desc
    `;
    const visiveis = veTodos(who) ? rows : rows.filter((row) => String(row.created_by ?? "") === who.userId);
    return visiveis.map((row) => ({
      ...mapOrc(row),
      vendedorNome: String(row.vendedor_nome ?? ""),
      grupoNome: String(row.grupo_nome ?? ""),
    }));
  });
// ---------------------------------------------------------------------------------------------
// rev.55: baixa e estorno do estoque pela venda.
// O saldo baixado por um orçamento é a soma dos seus movimentos "venda"/"estorno_venda".
// Ao salvar, o sistema compara com o que o orçamento pede agora (itens de produtos que controlam
// estoque, só quando o status é "venda") e lança a diferença. Assim confirmar, editar, cancelar
// ou excluir a venda sempre deixa o estoque certo, sem baixar duas vezes.
const fmtQtd = (valor) => Number(valor).toLocaleString("pt-BR", { maximumFractionDigits: 3 });

// rev.55/64: deixa o estoque igual ao que a venda pede. Pedido = itens (só se vendido) no local do orçamento;
// já baixado = movimentos de venda/estorno do orçamento, por produto e local. A diferença vira movimento.
async function sincronizarEstoqueVenda(sql, orcamentoId, numero, itens, vendido, usuarioId, estoqueId = "") {
  const produtos = await sql`
    select id, descricao, controla_estoque from cd_produtos where tipo = 'produto'
  `;
  const porId = new Map(produtos.map((p) => [String(p.id), p]));
  const porNome = new Map(produtos.map((p) => [String(p.descricao).trim().toLowerCase(), p]));
  const chave = (produto, local) => `${produto}|${local}`;
  const pedido = new Map();
  if (vendido) {
    for (const item of itens) {
      const produto =
        porId.get(String(item.produtoId ?? "")) ?? porNome.get(String(item.desc).trim().toLowerCase());
      if (!produto || !produto.controla_estoque) continue;
      if (!estoqueId) throw new Error("Escolha o local de estoque da venda.");
      const k = chave(produto.id, estoqueId);
      pedido.set(k, (pedido.get(k) ?? 0) + num(item.qtd));
    }
  }
  const baixado = new Map(
    (
      await sql`
        select produto_id, estoque_id, -sum(quantidade) as qtd from cd_estoque_movimentos
        where orcamento_id = ${orcamentoId} and tipo in ('venda', 'estorno_venda')
        group by produto_id, estoque_id
      `
    ).map((row) => [chave(row.produto_id, row.estoque_id), num(row.qtd)]),
  );
  const mudancas = [...new Set([...pedido.keys(), ...baixado.keys()])]
    .map((k) => {
      const [produtoId, local] = k.split("|");
      return { produtoId, local, diferenca: r3((pedido.get(k) ?? 0) - (baixado.get(k) ?? 0)) };
    })
    .filter((m) => m.diferenca !== 0)
    // devolve antes de baixar (troca de local)
    .sort((a, b) => a.diferenca - b.diferenca);
  for (const m of mudancas)
    await moverEstoque(sql, {
      produtoId: m.produtoId,
      estoqueId: m.local,
      tipo: m.diferenca > 0 ? "venda" : "estorno_venda",
      variacao: -m.diferenca,
      motivo: m.diferenca > 0 ? `Venda ${numero}` : `Estorno da venda ${numero}`,
      orcamentoId,
      usuarioId,
      mensagemFalta: "Estoque insuficiente para confirmar a venda",
    });
}

// rev.64: local de baixa da venda — o escolhido (se o usuário tiver acesso) ou o padrão dele
async function localDaVenda(sql, who, pedido) {
  if (pedido) {
    await exigirLocal(sql, who, pedido);
    return String(pedido);
  }
  const padrao = await localPadrao(sql, who);
  return padrao ? padrao.id : "";
}
async function notasAtivas(sql, orcamentoId) {
  const rows = await sql`
    select tipo, numero from cd_notas_fiscais where orcamento_id = ${String(orcamentoId)} and status = 'autorizada'
  `;
  return rows.map((row) => `${row.tipo === "nfe" ? "NF-e" : "NFS-e"} ${row.numero}`);
}

export const saveOrcamento = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => readOrcInput(input, false))
  .handler(async ({ context, data }) => {
    const who = await member(context.userId);
    // rev.63: criar, editar e confirmar/cancelar venda são ações separadas do perfil
    if (data.id) exigirAlgum(who, ["orcamentos_editar", "orcamentos_venda"]);
    else exigir(who, "orcamentos_criar");
    const sql = await getSql();
    if (data.id) {
      const antes = (await sql`select status from cd_orcamentos where id = ${data.id}`)[0];
      if (antes && (antes.status === "venda") !== (data.status === "venda")) exigir(who, "orcamentos_venda");
    } else if (data.status === "venda") exigir(who, "orcamentos_venda");
    const totals = compute(data.itens, data.desconto, data.descontoPct, data.imposto);
    const itens = JSON.stringify(data.itens);
    if (data.id) {
      await exigirOrcamento(who, data.id);
      const current =
        await sql`select id, numero, status, estoque_id from cd_orcamentos where id = ${data.id}`;
      if (!current[0]) throw new Error("Orçamento não encontrado.");
      // mesmo local de antes não exige acesso (ex.: o financeiro confirmando a venda de um vendedor)
      const localAntes = current[0].estoque_id ? String(current[0].estoque_id) : "";
      const estoqueId =
        localAntes && (!data.estoqueId || data.estoqueId === localAntes)
          ? localAntes
          : await localDaVenda(sql, who, data.estoqueId);
      // rev.55: venda com nota autorizada não sai do status Venda (cancele a nota antes)
      if (current[0].status === "venda" && data.status !== "venda") {
        const ativas = await notasAtivas(sql, data.id);
        if (ativas.length)
          throw new Error(`Cancele antes a ${ativas.join(" e a ")} deste orçamento para cancelar a venda.`);
      }
      await emTransacao(async (sql) => {
        await sql`
        update cd_orcamentos set
          data = ${data.data},
          validade = ${data.validade},
          status = ${data.status},
          cliente_nome = ${data.clienteNome},
          cliente_doc = ${data.clienteDoc},
          cliente_telefone = ${data.clienteTelefone},
          cliente_email = ${data.clienteEmail},
          cliente_endereco = ${data.clienteEndereco},
          estoque_id = ${estoqueId || null},
          itens = ${itens},
          desconto = ${data.desconto},
          desconto_pct = ${data.descontoPct},
          imposto = ${data.imposto},
          pagamento = ${data.pagamento},
          pag_status = ${data.pagStatus},
          valor_pago = ${data.valorPago},
          parcelas = ${data.prazoDias ? 1 : data.parcelas},
          prazo_dias = ${data.prazoDias},
          primeiro_vencimento = ${data.primeiroVencimento || null},
          observacoes = ${data.observacoes},
          subtotal = ${totals.subtotal},
          total = ${totals.total},
          updated_at = now()
        where id = ${data.id}
      `;
        await sincronizarEstoqueVenda(
          sql,
          data.id,
          current[0].numero,
          data.itens,
          data.status === "venda",
          context.userId,
          estoqueId,
        );
        // rev.68: títulos do Contas a Receber acompanham a venda
        const { sincronizarTitulosVenda } = await import("@/lib/titulos.server");
        await sincronizarTitulosVenda(
          sql,
          { ...data, numero: current[0].numero, total: totals.total },
          data.status === "venda",
          context.userId,
        );
      });
      return {
        id: data.id,
        numero: current[0].numero,
      };
    }
    const seqRow = await sql`select coalesce(max(seq), 0)::int + 1 as n from cd_orcamentos`;
    const seq = num(seqRow[0]?.n) || 1;
    const year = data.data.slice(0, 4);
    const numero = `${String(seq).padStart(3, "0")}/${year}`;
    const estoqueId = await localDaVenda(sql, who, data.estoqueId);
    const created = await emTransacao(async (sql) => {
      const criado = await sql`
      insert into cd_orcamentos (
        seq, numero, data, validade, status,
        cliente_nome, cliente_doc, cliente_telefone, cliente_email, cliente_endereco,
        itens, desconto, desconto_pct, imposto, pagamento, pag_status, valor_pago,
        observacoes, subtotal, total, created_by, estoque_id, parcelas, primeiro_vencimento, prazo_dias
      ) values (
        ${seq}, ${numero}, ${data.data}, ${data.validade}, ${data.status},
        ${data.clienteNome}, ${data.clienteDoc}, ${data.clienteTelefone}, ${data.clienteEmail}, ${data.clienteEndereco},
        ${itens}, ${data.desconto}, ${data.descontoPct}, ${data.imposto}, ${data.pagamento}, ${data.pagStatus}, ${data.valorPago},
        ${data.observacoes}, ${totals.subtotal}, ${totals.total}, ${context.userId}, ${estoqueId || null},
        ${data.prazoDias ? 1 : data.parcelas}, ${data.primeiroVencimento || null}, ${data.prazoDias}
      )
      returning id
    `;
      await sincronizarEstoqueVenda(
        sql,
        criado[0].id,
        numero,
        data.itens,
        data.status === "venda",
        context.userId,
        estoqueId,
      );
      const { sincronizarTitulosVenda } = await import("@/lib/titulos.server");
      await sincronizarTitulosVenda(
        sql,
        { ...data, id: criado[0].id, numero, total: totals.total },
        data.status === "venda",
        context.userId,
      );
      return criado;
    });
    return {
      id: String(created[0].id),
      numero,
    };
  });
export const assignOsNumero = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id) => clip(id, 80))
  .handler(async ({ context, data: id }) => {
    const who = await member(context.userId);
    exigirAlgum(who, ["orcamentos_criar", "orcamentos_editar"]);
    if (!id) throw new Error("Salve o orçamento antes de gerar a ordem de serviço.");
    const sql = await getSql();
    await exigirOrcamento(who, id);
    const rows = await sql`
      select os_numero, os_seq, data::text as data from cd_orcamentos where id = ${id}
    `;
    if (!rows[0]) throw new Error("Orçamento não encontrado.");
    if (rows[0].os_numero)
      return {
        osNumero: rows[0].os_numero,
        osSeq: num(rows[0].os_seq),
      };
    const seqRow = await sql`select coalesce(max(os_seq), 0)::int + 1 as n from cd_orcamentos`;
    const osSeq = num(seqRow[0]?.n) || 1;
    const year = String(rows[0].data).slice(0, 4);
    const osNumero = `OS ${String(osSeq).padStart(3, "0")}/${year}`;
    await sql`
      update cd_orcamentos
      set os_seq = ${osSeq}, os_numero = ${osNumero}, updated_at = now()
      where id = ${id} and coalesce(os_numero, '') = ''
    `;
    const again = await sql`
      select os_numero, os_seq from cd_orcamentos where id = ${id}
    `;
    return {
      osNumero: again[0]?.os_numero || osNumero,
      osSeq: num(again[0]?.os_seq) || osSeq,
    };
  });
export const deleteOrcamento = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id) => clip(id, 80))
  .handler(async ({ context, data: id }) => {
    const who = await member(context.userId);
    exigir(who, "orcamentos_excluir");
    if (!id) return { ok: false };
    const sql = await getSql();
    await exigirOrcamento(who, id);
    // rev.55: não apaga orçamento com nota autorizada; venda apagada devolve o estoque
    const ativas = await notasAtivas(sql, id);
    if (ativas.length)
      throw new Error(`Cancele antes a ${ativas.join(" e a ")} para excluir este orçamento.`);
    const atual = await sql`select numero from cd_orcamentos where id = ${id}`;
    await emTransacao(async (sql) => {
      await sincronizarEstoqueVenda(sql, id, atual[0]?.numero ?? "", [], false, context.userId);
      // rev.68: cancela os títulos em aberto (com recebimento lançado, recusa)
      const { sincronizarTitulosVenda } = await import("@/lib/titulos.server");
      await sincronizarTitulosVenda(sql, { id }, false, context.userId);
      await sql`delete from cd_orcamentos where id = ${id}`;
    });
    return { ok: true };
  });
// ---------------------------------------------------------------------------
// rev.63: Gestão de TI — Usuários, Perfis de Acesso, Grupos de Usuários e Cópia de Usuários
// ---------------------------------------------------------------------------
const PERFIL_ADMIN = "administrador";
async function exigirChave(userId, chave) {
  const who = await member(userId);
  exigir(who, chave);
  return who;
}
async function perfilAdminId(sql) {
  const rows = await sql`select id from cd_perfis where lower(trim(nome)) = ${PERFIL_ADMIN}`;
  return rows[0] ? String(rows[0].id) : "";
}
const idsDe = (lista) => [
  ...new Set((Array.isArray(lista) ? lista : []).map((v) => clip(v, 12)).filter(Boolean)),
];
// papel do usuário acompanha o perfil Administrador
async function ajustarPapel(sql, userId) {
  const adminId = await perfilAdminId(sql);
  const tem = adminId
    ? (await sql`select 1 from cd_usuario_perfis where user_id = ${userId} and perfil_id = ${adminId}`)
        .length > 0
    : false;
  await sql`update cd_usuarios set role = ${tem ? "admin" : "vendedor"} where user_id = ${userId} and role <> 'superadmin'`;
}
async function gravarPerfis(sql, who, userId, perfis, modo = "substituir") {
  const adminId = await perfilAdminId(sql);
  const atuais = (
    await sql`select perfil_id::text as id from cd_usuario_perfis where user_id = ${userId}`
  ).map((r) => r.id);
  const finais = modo === "mesclar" ? [...new Set([...atuais, ...perfis])] : perfis;
  const mexeAdmin = finais.includes(adminId) !== atuais.includes(adminId);
  if (mexeAdmin && who.role !== "superadmin")
    throw new Error("Só o administrador do sistema dá ou tira o perfil Administrador.");
  if (finais.length) {
    const existem = await sql`select id::text as id from cd_perfis where id = any(${finais.map(Number)})`;
    if (existem.length !== finais.length) throw new Error("Perfil não encontrado.");
  }
  await sql`delete from cd_usuario_perfis where user_id = ${userId}`;
  for (const perfilId of finais)
    await sql`insert into cd_usuario_perfis (user_id, perfil_id) values (${userId}, ${perfilId}) on conflict do nothing`;
  await ajustarPapel(sql, userId);
}

export const listEquipe = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await exigirAlgumaChave(context.userId, ["usuarios", "copia_usuarios", "estoque_usuario"]);
    const rows = await (await getSql())`
      select p.user_id, p.name, p.role, coalesce(p.username, split_part(u.email, '@', 1)) as username,
             p.ativo, p.trocar_senha, p.senha_expira, p.senha_em, p.sessao_minutos, p.created_at,
             p.grupo_usuario_id, gu.nome as grupo_usuario_nome,
             (select coalesce(string_agg(pf.nome, ', ' order by pf.nome), '') from cd_usuario_perfis up
                join cd_perfis pf on pf.id = up.perfil_id where up.user_id = p.user_id) as perfis_nome,
             (select coalesce(string_agg(up.perfil_id::text, ','), '') from cd_usuario_perfis up
                where up.user_id = p.user_id) as perfis_ids
      from cd_usuarios p
      join "user" u on u.id = p.user_id
      left join cd_grupos_usuarios gu on gu.id = p.grupo_usuario_id
      order by p.created_at
    `;
    return rows.map((row) => ({
      sessaoMinutos: row.sessao_minutos ?? null,
      ...montarPerfil(row, String(row.user_id), row.name, row.username || "", papel(row.role, "")),
    }));
  });
// rev.65: Gestão de TI › Relatórios de TI (tl_rel_ti) — usuários, grupos, perfis, permissões e estoques
export const relatorioTi = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await exigirChave(context.userId, "rel_ti");
    const sql = await getSql();
    const usuarios = await sql`
      select p.user_id, p.name, p.role, p.ativo, coalesce(p.username, split_part(u.email, '@', 1)) as username,
             p.grupo_usuario_id, coalesce(gu.nome, '') as grupo, p.created_at,
             (select coalesce(json_agg(up.perfil_id order by up.perfil_id), '[]'::json)
                from cd_usuario_perfis up where up.user_id = p.user_id) as perfis,
             (select coalesce(json_agg(json_build_object('id', ue.estoque_id, 'visualizar', ue.visualizar,
                       'movimentar', ue.movimentar, 'padrao', ue.padrao) order by ue.estoque_id), '[]'::json)
                from cd_usuario_estoques ue where ue.user_id = p.user_id) as estoques
      from cd_usuarios p
      join "user" u on u.id = p.user_id
      left join cd_grupos_usuarios gu on gu.id = p.grupo_usuario_id
      order by p.name
    `;
    const grupos = await sql`select id, nome from cd_grupos_usuarios order by nome`;
    const perfis = await sql`select id, nome, descricao, permissoes, padrao from cd_perfis order by nome`;
    const estoques = await sql`select id, nome, ativo from cd_estoques order by nome`;
    return {
      geradoEm: new Date().toISOString(),
      usuarios: usuarios.map((r) => ({
        id: String(r.user_id),
        nome: String(r.name ?? ""),
        usuario: String(r.username ?? ""),
        papel: String(r.role ?? ""),
        ativo: r.ativo !== false,
        grupoId: r.grupo_usuario_id ? Number(r.grupo_usuario_id) : null,
        grupo: String(r.grupo ?? ""),
        perfis: (r.perfis ?? []).map(Number),
        estoques: (r.estoques ?? []).map((e) => ({
          id: Number(e.id),
          visualizar: Boolean(e.visualizar),
          movimentar: Boolean(e.movimentar),
          padrao: Boolean(e.padrao),
        })),
      })),
      grupos: grupos.map((g) => ({ id: Number(g.id), nome: String(g.nome) })),
      perfis: perfis.map((p) => ({
        id: Number(p.id),
        nome: String(p.nome),
        descricao: String(p.descricao ?? ""),
        padrao: Boolean(p.padrao),
        permissoes: String(p.permissoes ?? "")
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      })),
      estoques: estoques.map((e) => ({ id: Number(e.id), nome: String(e.nome), ativo: e.ativo !== false })),
    };
  });
async function exigirAlgumaChave(userId, chaves) {
  const who = await member(userId);
  exigirAlgum(who, chaves);
  return who;
}

function lerNovoUsuario(input) {
  const row = input ?? {};
  const name = caixaAlta(clip(row.name, 80));
  const username = usernameOf(row.username);
  const password = String(row.password ?? "");
  if (!name) throw new Error("Informe o nome do usuário.");
  if (password.length < 8) throw new Error("A senha precisa ter pelo menos 8 caracteres.");
  return {
    name,
    username,
    password,
    trocarSenha: row.trocarSenha !== false,
    senhaExpira: row.senhaExpira === true,
    perfis: idsDe(row.perfis),
    grupoUsuarioId: clip(row.grupoUsuarioId, 12),
  };
}
async function criarUsuario(sql, who, data) {
  if (data.username === ADMIN_USERNAME) throw new Error("Esse usuário já está reservado.");
  if ((await sql`select user_id from cd_usuarios where lower(username) = ${data.username}`)[0])
    throw new Error("Já existe uma conta com esse usuário.");
  const hash = await hashPassword(data.password);
  const now = new Date().toISOString();
  const email = `${data.username}@users.local`;
  const id = (
    await sql`
      insert into "user" ("name", "email", "emailVerified", "createdAt", "updatedAt")
      values (${data.name}, ${email}, true, ${now}, ${now})
      returning id
    `
  )[0].id;
  await sql`
    insert into "account" ("accountId", "providerId", "userId", "password", "createdAt", "updatedAt")
    values (${String(id)}, 'credential', ${id}, ${hash}, ${now}, ${now})
  `;
  await sql`
    insert into cd_usuarios (user_id, name, role, username, trocar_senha, senha_expira, senha_em, grupo_usuario_id)
    values (${id}, ${data.name}, 'vendedor', ${data.username}, ${data.trocarSenha}, ${data.senhaExpira}, now(),
            ${data.grupoUsuarioId || null})
  `;
  await gravarPerfis(sql, who, String(id), data.perfis);
  // rev.64: usuário novo enxerga o local de estoque padrão (vende dele); movimentar é dado no TI
  await sql`
    insert into cd_usuario_estoques (user_id, estoque_id, visualizar, movimentar, padrao)
    select ${id}, id, true, false, true from cd_estoques where padrao and ativo
    on conflict do nothing
  `;
  return String(id);
}
export const createVendedor = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(lerNovoUsuario)
  .handler(async ({ context, data }) => {
    const who = await exigirChave(context.userId, "usuarios_criar");
    const userId = await emTransacao((sql) => criarUsuario(sql, who, data));
    return { userId };
  });

export const setPerfisUsuario = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const userId = clip(input?.userId, 20);
    if (!userId) throw new Error("Usuário inválido.");
    return { userId, perfis: idsDe(input?.perfis), grupoUsuarioId: clip(input?.grupoUsuarioId, 12) };
  })
  .handler(async ({ context, data }) => {
    const who = await exigirChave(context.userId, "usuarios_editar");
    return emTransacao(async (sql) => {
      const alvo = (await sql`select role from cd_usuarios where user_id = ${data.userId}`)[0];
      if (!alvo) throw new Error("Usuário não encontrado.");
      if (alvo.role === "superadmin") throw new Error("O administrador do sistema não usa perfis.");
      if (alvo.role === "admin" && who.role !== "superadmin")
        throw new Error("Só o administrador do sistema altera outro administrador.");
      await gravarPerfis(sql, who, data.userId, data.perfis);
      await sql`update cd_usuarios set grupo_usuario_id = ${data.grupoUsuarioId || null} where user_id = ${data.userId}`;
      return { ok: true };
    });
  });

async function gravarSenha(userId, password, trocar, expira) {
  const sql = await getSql();
  await sql`update account set password = ${await hashPassword(password)}, "updatedAt" = now() where "userId" = ${userId} and "providerId" = 'credential'`;
  if (expira === undefined)
    await sql`update cd_usuarios set trocar_senha = ${trocar}, senha_em = now() where user_id = ${userId}`;
  else
    await sql`update cd_usuarios set trocar_senha = ${trocar}, senha_expira = ${expira}, senha_em = now() where user_id = ${userId}`;
}
export const definirSenha = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const nova = String(row.nova ?? "");
    const atual = String(row.atual ?? "");
    if (nova.length < 8) throw new Error("A nova senha precisa ter pelo menos 8 caracteres.");
    return { atual, nova };
  })
  .handler(async ({ context, data }) => {
    const who = await member(context.userId);
    const sql = await getSql();
    if (!who.trocarSenha) {
      const conta = await sql`
        select password from account where "userId" = ${who.userId} and "providerId" = 'credential'
      `;
      if (
        !(conta[0]?.password
          ? await verifyPassword({ hash: conta[0].password, password: data.atual })
          : false)
      )
        throw new Error("Senha atual incorreta.");
    }
    await gravarSenha(who.userId, data.nova, false);
    return { ok: true };
  });
export const redefinirSenha = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const userId = clip(row.userId, 20);
    const password = String(row.password ?? "");
    if (!userId) throw new Error("Usuário inválido.");
    if (password.length < 8) throw new Error("A senha precisa ter pelo menos 8 caracteres.");
    return { userId, password, senhaExpira: row.senhaExpira === true };
  })
  .handler(async ({ context, data }) => {
    const who = await exigirChave(context.userId, "usuarios_editar");
    await protegerConta(who.userId, data.userId);
    await gravarSenha(data.userId, data.password, true, data.senhaExpira);
    return { ok: true };
  });

// --- Perfis de Acesso (tl_perfis) -----------------------------------------------------------
export const listPerfis = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const who = await exigirAlgumaChave(context.userId, ["perfis", "usuarios", "copia_usuarios"]);
    const rows = await (await getSql())`
      select p.id, p.nome, p.descricao, p.padrao, p.permissoes, p.sessao_minutos,
             (select count(*)::int from cd_usuario_perfis up where up.perfil_id = p.id) as usuarios
      from cd_perfis p order by p.padrao desc, p.nome
    `;
    return rows.map((row) => ({
      id: String(row.id),
      nome: String(row.nome),
      descricao: String(row.descricao ?? ""),
      padrao: Boolean(row.padrao),
      administrador: String(row.nome).trim().toLowerCase() === PERFIL_ADMIN,
      permissoes: limparPermissoes(row.permissoes),
      sessaoMinutos: row.sessao_minutos ?? null,
      usuarios: Number(row.usuarios),
      // só o administrador do sistema mexe no perfil Administrador e o atribui
      bloqueado: String(row.nome).trim().toLowerCase() === PERFIL_ADMIN && who.role !== "superadmin",
    }));
  });
export const savePerfil = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const nome = clip(row.nome, 40);
    if (nome.length < 2) throw new Error("Informe o nome do perfil.");
    return {
      id: clip(row.id, 12),
      nome,
      descricao: clip(row.descricao, 160),
      permissoes: limparPermissoes(row.permissoes),
    };
  })
  .handler(async ({ context, data }) => {
    const who = await exigirChave(context.userId, data.id ? "perfis_editar" : "perfis_criar");
    const sql = await getSql();
    if (
      data.nome.trim().toLowerCase() === PERFIL_ADMIN ||
      (data.id && data.id === (await perfilAdminId(sql)))
    )
      if (who.role !== "superadmin")
        throw new Error("Só o administrador do sistema altera o perfil Administrador.");
    const igual = await sql`
      select id from cd_perfis where lower(trim(nome)) = ${data.nome.trim().toLowerCase()} and id::text <> ${data.id || "0"}
    `;
    if (igual[0]) throw new Error("Já existe um perfil com esse nome.");
    if (data.id) {
      const r = await sql`
        update cd_perfis set nome = ${data.nome}, descricao = ${data.descricao}, permissoes = ${data.permissoes}
        where id = ${data.id} returning id
      `;
      if (!r[0]) throw new Error("Perfil não encontrado.");
      return { id: data.id };
    }
    const r = await sql`
      insert into cd_perfis (nome, descricao, permissoes) values (${data.nome}, ${data.descricao}, ${data.permissoes})
      returning id
    `;
    return { id: String(r[0].id) };
  });
export const deletePerfil = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => clip(input, 12))
  .handler(async ({ context, data: id }) => {
    await exigirChave(context.userId, "perfis_excluir");
    const sql = await getSql();
    const perfil = (await sql`select nome, padrao from cd_perfis where id = ${id}`)[0];
    if (!perfil) throw new Error("Perfil não encontrado.");
    if (perfil.padrao) throw new Error("Perfil padrão não pode ser excluído (dá para editar ou duplicar).");
    const n = Number(
      (await sql`select count(*)::int as n from cd_usuario_perfis where perfil_id = ${id}`)[0]?.n,
    );
    if (n) throw new Error(`Esse perfil está em ${n} usuário(s). Tire o perfil deles antes de excluir.`);
    await sql`delete from cd_perfis where id = ${id}`;
    return { ok: true };
  });

// --- Grupos de Usuários (tl_grupos_usuarios): só auditoria e filtros -------------------------
export const listGruposUsuarios = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await exigirAlgumaChave(context.userId, ["grupos_usuarios", "usuarios", "copia_usuarios", "relatorios"]);
    const rows = await (await getSql())`
      select g.id, g.nome, g.descricao, g.ativo,
             (select count(*)::int from cd_usuarios u where u.grupo_usuario_id = g.id) as usuarios
      from cd_grupos_usuarios g order by g.nome
    `;
    return rows.map((row) => ({
      id: String(row.id),
      nome: String(row.nome),
      descricao: String(row.descricao ?? ""),
      ativo: Boolean(row.ativo),
      usuarios: Number(row.usuarios),
    }));
  });
export const saveGrupoUsuario = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const nome = caixaAlta(clip(row.nome, 40));
    if (nome.length < 2) throw new Error("Informe o nome do grupo.");
    return { id: clip(row.id, 12), nome, descricao: clip(row.descricao, 160), ativo: row.ativo !== false };
  })
  .handler(async ({ context, data }) => {
    await exigirChave(context.userId, data.id ? "grupos_usuarios_editar" : "grupos_usuarios_criar");
    const sql = await getSql();
    const igual = await sql`
      select id from cd_grupos_usuarios where lower(nome) = ${data.nome.toLowerCase()} and id::text <> ${data.id || "0"}
    `;
    if (igual[0]) throw new Error("Já existe um grupo com esse nome.");
    if (data.id) {
      await sql`update cd_grupos_usuarios set nome = ${data.nome}, descricao = ${data.descricao}, ativo = ${data.ativo}
                where id = ${data.id}`;
      return { id: data.id };
    }
    const r = await sql`insert into cd_grupos_usuarios (nome, descricao, ativo)
                        values (${data.nome}, ${data.descricao}, ${data.ativo}) returning id`;
    return { id: String(r[0].id) };
  });
export const deleteGrupoUsuario = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => clip(input, 12))
  .handler(async ({ context, data: id }) => {
    await exigirChave(context.userId, "grupos_usuarios_excluir");
    const sql = await getSql();
    const n = Number(
      (await sql`select count(*)::int as n from cd_usuarios where grupo_usuario_id = ${id}`)[0]?.n,
    );
    if (n) throw new Error(`Esse grupo tem ${n} usuário(s). Mude o grupo deles ou inative o grupo.`);
    await sql`delete from cd_grupos_usuarios where id = ${id}`;
    return { ok: true };
  });

// --- Cópia de Usuários (tl_copia_usuarios) -------------------------------------------------
// copia perfis, grupo e tempo de sessão do usuário de origem para um usuário novo ou existente
export const copiarUsuario = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const origemId = clip(row.origemId, 20);
    if (!origemId) throw new Error("Escolha o usuário de origem.");
    const tipo = row.destino?.tipo === "novo" ? "novo" : "existente";
    const modo = row.modo === "mesclar" ? "mesclar" : "substituir";
    if (tipo === "novo")
      return { origemId, tipo, modo, novo: lerNovoUsuario({ ...row.destino, perfis: [] }), destinoId: "" };
    const destinoId = clip(row.destino?.userId, 20);
    if (!destinoId) throw new Error("Escolha o usuário de destino.");
    if (destinoId === origemId) throw new Error("Origem e destino são o mesmo usuário.");
    return { origemId, tipo, modo, novo: null, destinoId };
  })
  .handler(async ({ context, data }) => {
    const who = await exigirChave(context.userId, "copia_usuarios");
    exigir(who, data.tipo === "novo" ? "usuarios_criar" : "usuarios_editar");
    return emTransacao(async (sql) => {
      const origem = (
        await sql`select user_id, role, grupo_usuario_id, sessao_minutos from cd_usuarios where user_id = ${data.origemId}`
      )[0];
      if (!origem) throw new Error("Usuário de origem não encontrado.");
      const perfis = (
        await sql`select perfil_id::text as id from cd_usuario_perfis where user_id = ${data.origemId}`
      ).map((r) => r.id);
      let destinoId = data.destinoId;
      if (data.tipo === "novo") destinoId = await criarUsuario(sql, who, data.novo);
      else {
        const alvo = (await sql`select role from cd_usuarios where user_id = ${destinoId}`)[0];
        if (!alvo) throw new Error("Usuário de destino não encontrado.");
        if (alvo.role === "superadmin") throw new Error("O administrador do sistema não recebe cópia.");
        if (alvo.role === "admin" && who.role !== "superadmin")
          throw new Error("Só o administrador do sistema altera outro administrador.");
      }
      await gravarPerfis(sql, who, destinoId, perfis, data.tipo === "novo" ? "substituir" : data.modo);
      if (data.tipo === "novo" || data.modo === "substituir" || !origem.grupo_usuario_id)
        await sql`update cd_usuarios set grupo_usuario_id = ${origem.grupo_usuario_id ?? null},
                  sessao_minutos = ${origem.sessao_minutos ?? null} where user_id = ${destinoId}`;
      // mesclar: mantém o grupo do destino se ele já tiver um
      else
        await sql`update cd_usuarios set grupo_usuario_id = coalesce(grupo_usuario_id, ${origem.grupo_usuario_id}),
                  sessao_minutos = coalesce(sessao_minutos, ${origem.sessao_minutos ?? null}) where user_id = ${destinoId}`;
      // rev.64: estoques vinculados também são copiados (mesclar soma, substituir troca)
      const vinculos = (
        await sql`select estoque_id, visualizar, movimentar, padrao from cd_usuario_estoques where user_id = ${data.origemId}`
      ).map((v) => ({
        estoqueId: String(v.estoque_id),
        visualizar: v.visualizar,
        movimentar: v.movimentar,
        padrao: v.padrao,
      }));
      const modoEstoque = data.tipo === "novo" ? "substituir" : data.modo;
      await gravarEstoquesUsuario(
        sql,
        destinoId,
        modoEstoque === "mesclar" ? vinculos.map((v) => ({ ...v, padrao: false })) : vinculos,
        modoEstoque,
      );
      const total = (
        await sql`select count(*)::int as n from cd_usuario_perfis where user_id = ${destinoId}`
      )[0];
      return { userId: destinoId, perfis: Number(total?.n ?? 0) };
    });
  });

async function protegerConta(actorId, userId) {
  if (actorId === userId) throw new Error("Você não pode alterar a própria conta por aqui.");
  const sql = await getSql();
  const ator = await sql`select role from cd_usuarios where user_id = ${actorId}`;
  const alvo = await sql`select role from cd_usuarios where user_id = ${userId}`;
  if (alvo[0]?.role === "superadmin")
    throw new Error("O administrador do sistema não pode ser alterado por aqui.");
  if (alvo[0]?.role === "admin" && ator[0]?.role !== "superadmin")
    throw new Error("Só o administrador do sistema altera outro administrador.");
  const donos =
    await sql`select count(*)::int as n from cd_usuarios where role = 'superadmin' and ativo = true and user_id <> ${userId}`;
  if (alvo[0]?.role === "superadmin" && num(donos[0]?.n) === 0)
    throw new Error("Deixe pelo menos um administrador do sistema ativo.");
}
export const setAtivo = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const userId = clip(row.userId, 20);
    if (!userId) throw new Error("Usuário inválido.");
    return {
      userId,
      ativo: row.ativo !== false,
    };
  })
  .handler(async ({ context, data }) => {
    const who = await exigirUsuarios(context.userId);
    if (!data.ativo) await protegerConta(who.userId, data.userId);
    const sql = await getSql();
    await sql`update cd_usuarios set ativo = ${data.ativo} where user_id = ${data.userId}`;
    if (!data.ativo) await sql`delete from session where "userId" = ${data.userId}`;
    return { ok: true };
  });
export const deleteUsuario = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const userId = clip(input, 20);
    if (!userId) throw new Error("Usuário inválido.");
    return userId;
  })
  .handler(async ({ context, data: userId }) => {
    await protegerConta((await exigirUsuarios(context.userId)).userId, userId);
    const sql = await getSql();
    await sql`delete from session where "userId" = ${userId}`;
    await sql`delete from account where "userId" = ${userId}`;
    await sql`delete from cd_usuarios where user_id = ${userId}`;
    await sql`delete from "user" where id = ${userId}`;
    return { ok: true };
  });
export const findLoginEmail = createServerFn({ method: "POST" })
  .validator((input) => usernameOf(input?.username))
  .handler(async ({ data: username }) => {
    const sql = await getSql();
    const rows = await sql`
      select u.email
      from cd_usuarios p
      join "user" u on u.id = p.user_id
      where lower(p.username) = ${username}
    `;
    if (!rows[0]?.email) throw new Error("Usuário ou senha incorretos.");
    if (
      (
        await sql`
      select p.ativo from cd_usuarios p join "user" u on u.id = p.user_id where u.email = ${rows[0].email}
    `
      )[0]?.ativo === false
    )
      throw new Error("Usuário inativo.");
    return { email: rows[0].email };
  });
function temaVisual(value) {
  const row = value ?? {};
  const imagem = (campo) => {
    try {
      return imageOf(campo);
    } catch {
      return "";
    }
  };
  const fundo = (campo) => {
    try {
      return fundoOf(campo);
    } catch {
      return "";
    }
  };
  const icone = (campo) => {
    try {
      return faviconOf(campo);
    } catch {
      return "";
    }
  };
  return {
    cor: corOpcional(row.cor, "#0056b3"),
    corTexto: corOpcional(row.corTexto, "#e8eef3"),
    corCard: corOpcional(row.corCard, "#15202b"),
    corMenu: corOpcional(row.corMenu, "#0d1520"),
    corFundoLogin: corOpcional(row.corFundoLogin, "#0a121c"),
    corFundoSistema: corOpcional(row.corFundoSistema, "#0d1520"),
    fundoModoLogin: fundoModo(row.fundoModoLogin),
    fundoModoSistema: fundoModo(row.fundoModoSistema),
    fundoLogin: fundo(row.fundoLogin),
    fundoSistema: fundo(row.fundoSistema),
    logo: imagem(row.logo),
    logoClara: imagem(row.logoClara),
    favicon: icone(row.favicon),
    logoMenu: imagem(row.logoMenu),
    logoLogin: imagem(row.logoLogin),
    logoSistema: imagem(row.logoSistema),
    tituloAba: clip(row.tituloAba, 80),
    textoLogin: clip(row.textoLogin, 80),
    nomeRodape: clip(row.nomeRodape, 80),
    loginLado: loginLadoOf(row.loginLado),
  };
}
export const listTemas = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    if (!ehDono((await member(context.userId)).role))
      throw new Error("Seu usuário não tem acesso a esta ação.");
    return (await (await getSql())`select id, nome, dados from cd_temas order by nome`).map((row) => ({
      id: String(row.id),
      nome: row.nome,
      dados: temaVisual(JSON.parse(row.dados || "{}")),
    }));
  });
export const saveTema = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const nome = caixaAlta(clip(row.nome, 40));
    if (nome.length < 2) throw new Error("Informe o nome do tema.");
    // rev.46: os temas padrão não podem ser substituídos nem modificados
    if (NOMES_MODELOS.includes(nome)) throw new Error("Esse nome é de um tema padrão. Escolha outro nome.");
    return {
      id: clip(row.id, 12),
      nome,
      dados: JSON.stringify(temaVisual(row.dados)),
    };
  })
  .handler(async ({ context, data }) => {
    await exigirSuper(context.userId);
    const sql = await getSql();
    // rev.46: com id = editar o tema (pode trocar o nome); sem id = tema novo
    const outro = await sql`select id from cd_temas where upper(nome) = ${data.nome}`;
    if (outro[0] && String(outro[0].id) !== data.id) throw new Error("Já existe um tema com esse nome.");
    const rows = data.id
      ? await sql`update cd_temas set nome = ${data.nome}, dados = ${data.dados} where id = ${data.id} returning id`
      : await sql`insert into cd_temas (nome, dados) values (${data.nome}, ${data.dados}) returning id`;
    if (!rows[0]) throw new Error("Tema não encontrado.");
    return {
      id: String(rows[0].id),
      nome: data.nome,
    };
  });
export const deleteTema = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const id = clip(typeof input === "object" && input && "id" in input ? input.id : input, 12);
    if (!id) throw new Error("Tema inválido.");
    return { id };
  })
  .handler(async ({ context, data }) => {
    await exigirSuper(context.userId);
    await (await getSql())`delete from cd_temas where id = ${data.id}`;
    return { ok: true };
  });
export const usarTema = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const id = clip(typeof input === "object" && input && "id" in input ? input.id : input, 12);
    if (!id) throw new Error("Tema inválido.");
    return { id };
  })
  .handler(async ({ context, data }) => {
    if (!ehDono((await member(context.userId)).role))
      throw new Error("Seu usuário não tem acesso a esta ação.");
    const sql = await getSql();
    const rows = await sql`select dados from cd_temas where id = ${data.id}`;
    if (!rows[0]) throw new Error("Tema não encontrado.");
    const tema = temaVisual(JSON.parse(rows[0].dados || "{}"));
    await sql`
      update cd_empresa set
        cor = ${tema.cor},
        cor_texto = ${tema.corTexto},
        cor_card = ${tema.corCard},
        cor_menu = ${tema.corMenu},
        cor_fundo_login = ${tema.corFundoLogin},
        cor_fundo_sistema = ${tema.corFundoSistema},
        fundo_modo_login = ${tema.fundoModoLogin},
        fundo_modo_sistema = ${tema.fundoModoSistema},
        fundo_login = ${tema.fundoLogin},
        fundo_sistema = ${tema.fundoSistema},
        logo = ${tema.logo},
        logo_clara = ${tema.logoClara},
        favicon = ${tema.favicon},
        logo_menu = ${tema.logoMenu},
        logo_login = ${tema.logoLogin},
        logo_sistema = ${tema.logoSistema},
        titulo_aba = ${tema.tituloAba},
        texto_login = ${tema.textoLogin},
        nome_rodape = ${tema.nomeRodape},
        login_lado = ${tema.loginLado}
      where id = 1
    `;
    return { ok: true };
  });
export const usarModelo = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    return {
      cor: corOf(row.cor),
      corTexto: corOpcional(row.corTexto, "#e8eef3"),
      corCard: corOpcional(row.corCard, "#15202b"),
      corMenu: corOpcional(row.corMenu, "#0d1520"),
      corFundoLogin: corOpcional(row.corFundoLogin, "#0a121c"),
      corFundoSistema: corOpcional(row.corFundoSistema, "#0d1520"),
      fundoModoLogin: fundoModo(row.fundoModoLogin),
      fundoModoSistema: fundoModo(row.fundoModoSistema),
    };
  })
  .handler(async ({ context, data }) => {
    if (!ehDono((await member(context.userId)).role))
      throw new Error("Seu usuário não tem acesso a esta ação.");
    await (await getSql())`
      update cd_empresa set
        cor = ${data.cor},
        cor_texto = ${data.corTexto},
        cor_card = ${data.corCard},
        cor_menu = ${data.corMenu},
        cor_fundo_login = ${data.corFundoLogin},
        cor_fundo_sistema = ${data.corFundoSistema},
        fundo_modo_login = ${data.fundoModoLogin},
        fundo_modo_sistema = ${data.fundoModoSistema}
      where id = 1
    `;
    return { ok: true };
  });

// rev.48: tempo de sessão por inatividade. Só o superadmin define: sistema todo, grupo ou usuário.
// Vale o do usuário; se não tiver, o do grupo; se não tiver, o do sistema.
export const getTempoSessao = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await exigirSuper(context.userId);
    const rows = await (await getSql())`select sessao_minutos from cd_empresa where id = 1`;
    return { sistema: Number(rows[0]?.sessao_minutos ?? 0) };
  });
export const setTempoSessao = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const alvo = ["sistema", "grupo", "usuario"].includes(row.alvo) ? row.alvo : "";
    if (!alvo) throw new Error("Escolha onde aplicar o tempo de sessão.");
    const minutos = minutosValidos(row.minutos);
    if (alvo === "sistema" && minutos === null) throw new Error("Escolha o tempo de sessão do sistema.");
    return { alvo, id: clip(row.id, 20), minutos };
  })
  .handler(async ({ context, data }) => {
    await exigirSuper(context.userId);
    const sql = await getSql();
    if (data.alvo === "sistema") {
      await sql`update cd_empresa set sessao_minutos = ${data.minutos} where id = 1`;
    } else if (data.alvo === "grupo") {
      const feito =
        await sql`update cd_perfis set sessao_minutos = ${data.minutos} where id = ${data.id} returning id`;
      if (!feito[0]) throw new Error("Grupo não encontrado.");
    } else {
      const feito =
        await sql`update cd_usuarios set sessao_minutos = ${data.minutos} where user_id = ${data.id} returning user_id`;
      if (!feito[0]) throw new Error("Usuário não encontrado.");
    }
    return { ok: true };
  });
// Checagem periódica da tela: não conta como atividade.
export const verificarSessao = createServerFn({ method: "POST" })
  .validator((input) => ({ bearer: clip(input?.bearer, 400) }))
  .handler(async ({ data }) => {
    const { getSessionUser } = await import("@/lib/auth/verify.server");
    return { ativa: Boolean(await getSessionUser(data.bearer || undefined, false)) };
  });
// Clique ou digitação na tela: conta como atividade (o authMiddleware registra).
export const sinalAtividade = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async () => ({ ok: true }));

// ---------------------------------------------------------------------------------------------
// rev.55/rev.64: Estoque — locais, saldo por local, movimentações e histórico
const TIPOS_MOVIMENTO = {
  entrada: "Entrada",
  saida: "Saída",
  ajuste: "Ajuste (balanço)",
  transferencia: "Transferência",
  venda: "Venda",
  estorno_venda: "Estorno de venda",
  entrada_nfe: "Entrada NF-e",
  estorno_nfe: "Estorno de entrada NF-e",
};
// locais de estoque que o usuário enxerga (admin: todos os ativos)
async function locaisDoUsuario(sql, who) {
  if (ehDono(who.role)) {
    const rows = await sql`select id, nome, padrao from cd_estoques where ativo order by padrao desc, nome`;
    return rows.map((r) => ({
      id: String(r.id),
      nome: r.nome,
      visualizar: true,
      movimentar: true,
      padrao: r.padrao,
    }));
  }
  const rows = await sql`
    select e.id, e.nome, ue.visualizar, ue.movimentar, ue.padrao
    from cd_usuario_estoques ue join cd_estoques e on e.id = ue.estoque_id
    where ue.user_id = ${who.userId} and e.ativo and (ue.visualizar or ue.movimentar)
    order by ue.padrao desc, e.nome
  `;
  return rows.map((r) => ({
    id: String(r.id),
    nome: r.nome,
    visualizar: true,
    movimentar: Boolean(r.movimentar),
    padrao: Boolean(r.padrao),
  }));
}
async function exigirLocal(sql, who, estoqueId, acao: "visualizar" | "movimentar" = "visualizar") {
  const local = (await locaisDoUsuario(sql, who)).find((l) => l.id === String(estoqueId));
  if (!local)
    throw new Error(
      "Você não tem acesso a esse local de estoque. Peça ao TI em Gestão de TI › Estoque por Usuário.",
    );
  if (acao === "movimentar" && !local.movimentar)
    throw new Error(`Seu usuário só consulta o local ${local.nome}; não pode movimentar.`);
  return local;
}
async function localPadrao(sql, who) {
  const meus = await locaisDoUsuario(sql, who);
  return meus.find((l) => l.padrao) ?? meus[0] ?? null;
}

/**
 * Movimenta um produto num local: trava as linhas, confere o saldo do local (saídas),
 * atualiza o saldo do local e o total do produto, recalcula o custo médio (entradas com custo)
 * e grava o movimento. `saldo_apos` do movimento é o saldo do LOCAL.
 */
async function moverEstoque(sql, m) {
  const produto = (
    await sql`select id, descricao, unidade, estoque_saldo, custo_medio, tipo, controla_estoque
              from cd_produtos where id = ${m.produtoId} for update`
  )[0];
  if (!produto || produto.tipo !== "produto" || !produto.controla_estoque)
    throw new Error("Produto não encontrado ou sem controle de estoque.");
  await sql`insert into cd_estoque_saldos (produto_id, estoque_id, saldo) values (${m.produtoId}, ${m.estoqueId}, 0)
            on conflict do nothing`;
  const local = (
    await sql`select s.saldo, e.nome from cd_estoque_saldos s join cd_estoques e on e.id = s.estoque_id
              where s.produto_id = ${m.produtoId} and s.estoque_id = ${m.estoqueId} for update of s`
  )[0];
  const saldoLocal = num(local.saldo);
  const variacao = r3(m.variacao);
  if (variacao < 0 && saldoLocal + variacao < -0.0005 && !m.permitirNegativo)
    throw new Error(
      `${m.mensagemFalta ?? "Estoque insuficiente"}: ${produto.descricao} no local ${local.nome} (em estoque: ${fmtQtd(saldoLocal)} ${produto.unidade}, precisa: ${fmtQtd(-variacao)}).`,
    );
  let custo = num(produto.custo_medio);
  if (variacao > 0 && num(m.custoUnitario) > 0 && m.recalcularCusto !== false) {
    const base = Math.max(0, num(produto.estoque_saldo));
    custo = (base * custo + variacao * num(m.custoUnitario)) / (base + variacao);
  }
  const novoLocal = (
    await sql`update cd_estoque_saldos set saldo = saldo + ${variacao}
              where produto_id = ${m.produtoId} and estoque_id = ${m.estoqueId} returning saldo`
  )[0];
  await sql`update cd_produtos set estoque_saldo = estoque_saldo + ${variacao}, custo_medio = ${custo}
            where id = ${m.produtoId}`;
  await sql`
    insert into cd_estoque_movimentos (produto_id, estoque_id, tipo, quantidade, saldo_apos, custo_unitario, motivo,
      orcamento_id, nota_entrada, nota_entrada_id, usuario_id)
    values (${m.produtoId}, ${m.estoqueId}, ${m.tipo}, ${variacao}, ${novoLocal.saldo},
            ${num(m.custoUnitario) > 0 ? num(m.custoUnitario) : custo}, ${String(m.motivo ?? "").slice(0, 240)},
            ${m.orcamentoId ?? null}, ${m.notaEntrada ?? ""}, ${m.notaEntradaId ?? null}, ${String(m.usuarioId ?? "")})
  `;
  return { saldoLocal: num(novoLocal.saldo), produto: produto.descricao, unidade: produto.unidade };
}

// --- Locais de Estoque (tl_locais_estoque) ---------------------------------------------------
export const listLocais = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const who = await member(context.userId);
    exigirAlgum(who, ["locais_estoque", "estoque_usuario"]);
    const rows = await (await getSql())`
      select e.id, e.nome, e.descricao, e.ativo, e.padrao,
             (select coalesce(sum(s.saldo), 0) from cd_estoque_saldos s where s.estoque_id = e.id) as saldo,
             (select count(*)::int from cd_estoque_saldos s where s.estoque_id = e.id and s.saldo <> 0) as produtos,
             (select count(*)::int from cd_usuario_estoques ue where ue.estoque_id = e.id) as usuarios
      from cd_estoques e order by e.padrao desc, e.nome
    `;
    return rows.map((r) => ({
      id: String(r.id),
      nome: r.nome,
      descricao: String(r.descricao ?? ""),
      ativo: Boolean(r.ativo),
      padrao: Boolean(r.padrao),
      produtos: Number(r.produtos),
      usuarios: Number(r.usuarios),
    }));
  });
// locais do próprio usuário (selects do orçamento, da entrada de NF-e e da tela Estoque)
export const meusLocais = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => locaisDoUsuario(await getSql(), await member(context.userId)));

export const saveLocal = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const nome = caixaAlta(clip(row.nome, 60));
    if (nome.length < 2) throw new Error("Informe o nome do local.");
    return {
      id: clip(row.id, 12),
      nome,
      descricao: clip(row.descricao, 160),
      ativo: row.ativo !== false,
      padrao: row.padrao === true,
    };
  })
  .handler(async ({ context, data }) => {
    exigir(await member(context.userId), data.id ? "locais_estoque_editar" : "locais_estoque_criar");
    return emTransacao(async (sql) => {
      const igual =
        await sql`select id from cd_estoques where lower(nome) = ${data.nome.toLowerCase()} and id::text <> ${data.id || "0"}`;
      if (igual[0]) throw new Error("Já existe um local com esse nome.");
      if (data.padrao && !data.ativo) throw new Error("O local padrão precisa estar ativo.");
      let id = data.id;
      if (id) {
        const atual = (await sql`select padrao from cd_estoques where id = ${id}`)[0];
        if (!atual) throw new Error("Local não encontrado.");
        if (atual.padrao && !data.padrao)
          throw new Error("Escolha outro local como padrão antes (marque nele).");
        if (!data.ativo) {
          const tem = (
            await sql`select count(*)::int as n from cd_estoque_saldos where estoque_id = ${id} and saldo <> 0`
          )[0];
          if (Number(tem.n))
            throw new Error("Esse local ainda tem produtos com saldo. Transfira antes de inativar.");
        }
        await sql`update cd_estoques set nome = ${data.nome}, descricao = ${data.descricao}, ativo = ${data.ativo} where id = ${id}`;
      } else {
        id = String(
          (
            await sql`insert into cd_estoques (nome, descricao, ativo) values (${data.nome}, ${data.descricao}, ${data.ativo}) returning id`
          )[0].id,
        );
      }
      if (data.padrao) {
        await sql`update cd_estoques set padrao = false where id <> ${id}`;
        await sql`update cd_estoques set padrao = true where id = ${id}`;
      }
      return { id };
    });
  });
export const deleteLocal = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => clip(input, 12))
  .handler(async ({ context, data: id }) => {
    exigir(await member(context.userId), "locais_estoque_excluir");
    const sql = await getSql();
    const local = (await sql`select nome, padrao from cd_estoques where id = ${id}`)[0];
    if (!local) throw new Error("Local não encontrado.");
    if (local.padrao) throw new Error("O local padrão não pode ser excluído.");
    const usado = (
      await sql`select count(*)::int as n from cd_estoque_movimentos where estoque_id = ${id}`
    )[0];
    if (Number(usado.n)) throw new Error("Esse local já tem movimentações. Inative em vez de excluir.");
    await sql`delete from cd_estoque_saldos where estoque_id = ${id}`;
    await sql`delete from cd_estoques where id = ${id}`;
    return { ok: true };
  });

// --- Estoque por Usuário (tl_estoque_usuario) ------------------------------------------------
export const getEstoqueUsuario = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => clip(input, 20))
  .handler(async ({ context, data: userId }) => {
    exigir(await member(context.userId), "estoque_usuario");
    const rows = await (await getSql())`
      select e.id, e.nome, e.ativo, e.padrao as padrao_sistema,
             coalesce(ue.visualizar, false) as visualizar, coalesce(ue.movimentar, false) as movimentar,
             coalesce(ue.padrao, false) as padrao
      from cd_estoques e
      left join cd_usuario_estoques ue on ue.estoque_id = e.id and ue.user_id = ${userId}
      order by e.padrao desc, e.nome
    `;
    return rows.map((r) => ({
      estoqueId: String(r.id),
      nome: r.nome,
      ativo: Boolean(r.ativo),
      visualizar: Boolean(r.visualizar),
      movimentar: Boolean(r.movimentar),
      padrao: Boolean(r.padrao),
    }));
  });
async function gravarEstoquesUsuario(sql, userId, vinculos, modo = "substituir") {
  const limpos = vinculos
    .map((v) => ({
      estoqueId: clip(v.estoqueId, 12),
      visualizar: Boolean(v.visualizar) || Boolean(v.movimentar) || Boolean(v.padrao),
      movimentar: Boolean(v.movimentar),
      padrao: Boolean(v.padrao),
    }))
    .filter((v) => v.estoqueId && v.visualizar);
  if (limpos.filter((v) => v.padrao).length > 1) throw new Error("Escolha só um local padrão.");
  if (modo === "substituir") await sql`delete from cd_usuario_estoques where user_id = ${userId}`;
  const temPadrao = limpos.some((v) => v.padrao);
  if (temPadrao) await sql`update cd_usuario_estoques set padrao = false where user_id = ${userId}`;
  for (const v of limpos)
    await sql`
      insert into cd_usuario_estoques (user_id, estoque_id, visualizar, movimentar, padrao)
      values (${userId}, ${v.estoqueId}, true, ${v.movimentar}, ${v.padrao})
      on conflict (user_id, estoque_id) do update set visualizar = true,
        movimentar = cd_usuario_estoques.movimentar or excluded.movimentar,
        padrao = excluded.padrao or (cd_usuario_estoques.padrao and not ${temPadrao})
    `;
  // com locais e nenhum padrão: o primeiro vira o padrão
  const padrao = await sql`select 1 from cd_usuario_estoques where user_id = ${userId} and padrao`;
  if (!padrao[0])
    await sql`update cd_usuario_estoques set padrao = true where user_id = ${userId}
              and estoque_id = (select min(estoque_id) from cd_usuario_estoques where user_id = ${userId})`;
}
export const saveEstoqueUsuario = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const userId = clip(input?.userId, 20);
    if (!userId) throw new Error("Escolha o usuário.");
    return { userId, vinculos: Array.isArray(input?.vinculos) ? input.vinculos.slice(0, 200) : [] };
  })
  .handler(async ({ context, data }) => {
    exigir(await member(context.userId), "estoque_usuario_editar");
    return emTransacao(async (sql) => {
      const alvo = (await sql`select role from cd_usuarios where user_id = ${data.userId}`)[0];
      if (!alvo) throw new Error("Usuário não encontrado.");
      if (alvo.role === "superadmin") throw new Error("O administrador do sistema vê todos os locais.");
      await gravarEstoquesUsuario(sql, data.userId, data.vinculos);
      return { ok: true };
    });
  });

// --- Posição de estoque (tl_estoque) --------------------------------------------------------
export const listEstoque = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input) => ({ estoqueId: clip(input?.estoqueId, 12) }))
  .handler(async ({ context, data }) => {
    const who = await member(context.userId);
    exigir(who, "estoque");
    const sql = await getSql();
    const locais = await locaisDoUsuario(sql, who);
    if (data.estoqueId && !locais.some((l) => l.id === data.estoqueId))
      throw new Error("Você não tem acesso a esse local de estoque.");
    const ids = (data.estoqueId ? [data.estoqueId] : locais.map((l) => l.id)).map(Number);
    const rows = await sql`
      select p.id, p.descricao, p.unidade, p.valor, p.estoque_minimo, p.custo_medio,
             coalesce((select sum(s.saldo) from cd_estoque_saldos s
                       where s.produto_id = p.id and s.estoque_id = any(${ids})), 0) as saldo,
             coalesce((select json_agg(json_build_object('estoqueId', s.estoque_id::text, 'saldo', s.saldo))
                       from cd_estoque_saldos s where s.produto_id = p.id and s.estoque_id = any(${ids})
                         and s.saldo <> 0), '[]') as por_local
      from cd_produtos p where p.tipo = 'produto' and p.controla_estoque
      order by p.descricao
    `;
    const itens = rows.map((row) => {
      const saldo = num(row.saldo);
      const minimo = num(row.estoque_minimo);
      const custo = num(row.custo_medio);
      return {
        id: String(row.id),
        descricao: String(row.descricao ?? ""),
        unidade: String(row.unidade || "UNI"),
        valorVenda: num(row.valor),
        saldo,
        minimo,
        custoMedio: custo,
        valorEstoque: Math.round(Math.max(0, saldo) * custo * 100) / 100,
        abaixoMinimo: saldo <= minimo,
        porLocal: (Array.isArray(row.por_local) ? row.por_local : []).map((l) => ({
          estoqueId: l.estoqueId,
          saldo: num(l.saldo),
        })),
      };
    });
    return {
      locais,
      itens,
      totalProdutos: itens.length,
      abaixoMinimo: itens.filter((item) => item.abaixoMinimo).length,
      valorTotal: Math.round(itens.reduce((soma, item) => soma + item.valorEstoque, 0) * 100) / 100,
    };
  });

export const movimentarEstoque = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const tipo = ["entrada", "saida", "ajuste", "transferencia"].includes(row.tipo) ? row.tipo : "";
    if (!tipo) throw new Error("Escolha Entrada, Saída, Ajuste ou Transferência.");
    const quantidade = r3(row.quantidade);
    if (tipo === "ajuste" ? quantidade < 0 : quantidade <= 0)
      throw new Error(
        tipo === "ajuste" ? "Informe o saldo contado (zero ou mais)." : "Informe a quantidade.",
      );
    const motivo = caixaAlta(clip(row.motivo, 200));
    if ((tipo === "saida" || tipo === "ajuste") && motivo.length < 3)
      throw new Error("Informe o motivo (ex.: avaria, uso interno).");
    const estoqueId = clip(row.estoqueId, 12);
    const destinoId = clip(row.destinoId, 12);
    if (!estoqueId) throw new Error("Escolha o local de estoque.");
    if (tipo === "transferencia" && (!destinoId || destinoId === estoqueId))
      throw new Error("Escolha um local de destino diferente do de origem.");
    return {
      produtoId: clip(row.produtoId, 20).replace(/\D/g, ""),
      tipo,
      quantidade,
      custoUnitario: Math.max(0, num(row.custoUnitario)),
      motivo,
      estoqueId,
      destinoId,
    };
  })
  .handler(async ({ context, data }) => {
    const who = await member(context.userId);
    exigir(who, "estoque_movimentar");
    return emTransacao(async (sql) => {
      const origem = await exigirLocal(sql, who, data.estoqueId, "movimentar");
      const base = { produtoId: data.produtoId, estoqueId: data.estoqueId, usuarioId: context.userId };
      if (data.tipo === "transferencia") {
        const destino = await exigirLocal(sql, who, data.destinoId, "movimentar");
        await moverEstoque(sql, {
          ...base,
          tipo: "transferencia",
          variacao: -data.quantidade,
          motivo: `PARA ${destino.nome}${data.motivo ? `: ${data.motivo}` : ""}`,
          mensagemFalta: "Transferência maior que o saldo",
        });
        const r = await moverEstoque(sql, {
          ...base,
          estoqueId: data.destinoId,
          tipo: "transferencia",
          variacao: data.quantidade,
          recalcularCusto: false,
          motivo: `DE ${origem.nome}${data.motivo ? `: ${data.motivo}` : ""}`,
        });
        return { saldo: r.saldoLocal, local: destino.nome };
      }
      let variacao = data.quantidade;
      if (data.tipo === "saida") variacao = -data.quantidade;
      if (data.tipo === "ajuste") {
        const atual = (
          await sql`select saldo from cd_estoque_saldos where produto_id = ${data.produtoId} and estoque_id = ${data.estoqueId}`
        )[0];
        variacao = r3(data.quantidade - num(atual?.saldo));
        if (variacao === 0) throw new Error("O saldo contado é igual ao saldo atual; nada a ajustar.");
      }
      const r = await moverEstoque(sql, {
        ...base,
        tipo: data.tipo,
        variacao,
        custoUnitario: data.tipo === "entrada" ? data.custoUnitario : 0,
        motivo: data.motivo || (data.tipo === "entrada" ? "ENTRADA MANUAL" : ""),
        mensagemFalta: "Saída maior que o estoque",
      });
      return { saldo: r.saldoLocal, local: origem.nome };
    });
  });

export const listMovimentos = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const data = (valor) => (/^\d{4}-\d{2}-\d{2}$/.test(String(valor ?? "")) ? String(valor) : "");
    return {
      produtoId: clip(row.produtoId, 20).replace(/\D/g, ""),
      tipo: Object.keys(TIPOS_MOVIMENTO).includes(row.tipo) ? row.tipo : "",
      estoqueId: clip(row.estoqueId, 12),
      de: data(row.de),
      ate: data(row.ate),
    };
  })
  .handler(async ({ context, data }) => {
    const who = await member(context.userId);
    exigir(who, "estoque");
    const sql = await getSql();
    const ids = (await locaisDoUsuario(sql, who)).map((l) => Number(l.id));
    const rows = await sql`
      select m.id, m.created_at, m.tipo, m.quantidade, m.saldo_apos, m.custo_unitario, m.motivo,
             m.orcamento_id, m.nota_entrada, p.descricao, p.unidade, o.numero as orcamento_numero,
             coalesce(pr.name, '') as usuario, coalesce(e.nome, '') as local
      from cd_estoque_movimentos m
      join cd_produtos p on p.id = m.produto_id
      left join cd_estoques e on e.id = m.estoque_id
      left join cd_orcamentos o on o.id = m.orcamento_id
      left join cd_usuarios pr on pr.user_id::text = m.usuario_id
      where m.estoque_id = any(${ids})
        and (${data.estoqueId} = '' or m.estoque_id::text = ${data.estoqueId})
        and (${data.produtoId} = '' or m.produto_id::text = ${data.produtoId})
        and (${data.tipo} = '' or m.tipo = ${data.tipo})
        and (${data.de} = '' or m.created_at >= ${data.de || "1900-01-01"}::date)
        and (${data.ate} = '' or m.created_at < ${data.ate || "1900-01-01"}::date + 1)
      order by m.created_at desc, m.id desc
      limit 500
    `;
    return rows.map((row) => ({
      id: String(row.id),
      quando: row.created_at ? new Date(row.created_at).toISOString() : "",
      tipo: row.tipo,
      tipoNome: TIPOS_MOVIMENTO[row.tipo] ?? row.tipo,
      produto: String(row.descricao ?? ""),
      unidade: String(row.unidade ?? ""),
      local: String(row.local ?? ""),
      quantidade: num(row.quantidade),
      saldoApos: num(row.saldo_apos),
      custoUnitario: num(row.custo_unitario),
      motivo: String(row.motivo ?? ""),
      orcamento: row.orcamento_numero
        ? String(row.orcamento_numero)
        : row.orcamento_id
          ? `#${row.orcamento_id}`
          : "",
      notaEntrada: String(row.nota_entrada ?? ""),
      usuario: String(row.usuario ?? ""),
    }));
  });

// ---------------------------------------------------------------------------
// rev.56: Entrada de NF-e (compras de fornecedores para revenda)
// ---------------------------------------------------------------------------

const so = (valor) => String(valor ?? "").replace(/\D/g, "");
const r2 = (valor) => Math.round(num(valor) * 100) / 100;
const r3 = (valor) => Math.round(num(valor) * 1000) / 1000;

// unidade comercial da nota -> unidade do Catálogo (CX, MT ou UNI)
function unidadeCatalogo(unidade) {
  const u = String(unidade ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
  if (["CX", "CXA", "CAIXA"].includes(u)) return "CX";
  if (["M", "MT", "MTS", "METRO", "METROS", "ML"].includes(u)) return "MT";
  return "UNI";
}

function textoXml(valor) {
  if (valor === undefined || valor === null) return "";
  if (typeof valor === "object") return String(valor["#text"] ?? "");
  return String(valor);
}

// Lê o XML da NF-e de compra (nfeProc ou NFe) e devolve cabeçalho e itens.
function lerNfeCompra(xml) {
  const texto = String(xml ?? "").trim();
  if (!texto) throw new Error("Arquivo XML vazio.");
  // rev.69: NF-e não usa DTD; recusar DOCTYPE/ENTITY evita expansão de entidades e XXE
  if (/<!DOCTYPE|<!ENTITY/i.test(texto)) throw new Error("XML com DOCTYPE/ENTITY não é aceito.");
  let doc;
  try {
    doc = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: "@_",
      removeNSPrefix: true,
      parseTagValue: false,
      isArray: (nome) => nome === "det" || nome === "dup",
    }).parse(texto);
  } catch {
    throw new Error("Não consegui ler o arquivo. Confira se é o XML da NF-e.");
  }
  const nfe = doc?.nfeProc?.NFe ?? doc?.NFe ?? doc?.procNFe?.NFe;
  const inf = nfe?.infNFe;
  if (!inf) throw new Error("Esse XML não é de uma NF-e (modelo 55).");
  const ide = inf.ide ?? {};
  if (textoXml(ide.mod) && textoXml(ide.mod) !== "55")
    throw new Error(`Esse XML é do modelo ${textoXml(ide.mod)}; a entrada aceita só NF-e (modelo 55).`);
  const chave = so(inf["@_Id"]);
  const prot = doc?.nfeProc?.protNFe?.infProt ?? doc?.procNFe?.protNFe?.infProt;
  const emit = inf.emit ?? {};
  const dest = inf.dest ?? {};
  const itens = (inf.det ?? []).map((det, i) => {
    const prod = det?.prod ?? {};
    const imposto = det?.imposto ?? {};
    const icms = Object.values(imposto.ICMS ?? {})[0] ?? {};
    const quantidade = r3(textoXml(prod.qCom));
    // custo de aquisição: produto + frete + seguro + outras - desconto + IPI + ICMS-ST
    const total = r2(
      num(textoXml(prod.vProd)) +
        num(textoXml(prod.vFrete)) +
        num(textoXml(prod.vSeg)) +
        num(textoXml(prod.vOutro)) -
        num(textoXml(prod.vDesc)) +
        num(textoXml(imposto.IPI?.IPITrib?.vIPI)) +
        num(textoXml(icms?.vICMSST)),
    );
    return {
      item: Number(det?.["@_nItem"] ?? i + 1),
      codigo: textoXml(prod.cProd).trim().slice(0, 60),
      ean: so(textoXml(prod.cEAN)).slice(0, 14),
      descricao: caixaAlta(textoXml(prod.xProd).trim()).slice(0, 140),
      ncm: so(textoXml(prod.NCM)).slice(0, 8),
      cfop: so(textoXml(prod.CFOP)).slice(0, 4),
      unidadeNota: textoXml(prod.uCom).trim().toUpperCase().slice(0, 6),
      unidade: unidadeCatalogo(textoXml(prod.uCom)),
      quantidadeNota: quantidade,
      quantidade,
      valorUnitario: num(textoXml(prod.vUnCom)),
      total,
    };
  });
  if (!itens.length) throw new Error("A nota não tem itens.");
  return {
    chave: chave.length === 44 ? chave : "",
    numero: so(textoXml(ide.nNF)),
    serie: so(textoXml(ide.serie)),
    emissao: textoXml(ide.dhEmi || ide.dEmi).slice(0, 10),
    fornecedorNome: caixaAlta(textoXml(emit.xNome).trim()).slice(0, 140),
    fornecedorCnpj: so(textoXml(emit.CNPJ || emit.CPF)),
    destinatarioDoc: so(textoXml(dest.CNPJ || dest.CPF)),
    valorTotal: r2(textoXml(inf.total?.ICMSTot?.vNF)),
    situacao: textoXml(prot?.cStat),
    motivoSituacao: textoXml(prot?.xMotivo),
    // rev.69: duplicatas (<cobr><dup>) viram as contas a pagar
    duplicatas: (inf.cobr?.dup ?? [])
      .map((d) => ({
        numero: textoXml(d?.nDup).trim().slice(0, 20),
        vencimento: textoXml(d?.dVenc).slice(0, 10),
        valor: r2(textoXml(d?.vDup)),
      }))
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.vencimento) && d.valor > 0),
    itens,
  };
}

async function entradaDuplicada(sql, chave) {
  if (!chave) return null;
  return (
    await sql`
      select id, numero, created_at from cd_nfe_entrada
      where chave = ${chave} and status = 'lancada' limit 1
    `
  )[0];
}
const avisoDuplicada = (row) =>
  `Esta NF-e já foi lançada (entrada nº ${row.id}, em ${new Date(row.created_at).toLocaleDateString("pt-BR")}).`;

export const lerXmlEntrada = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const xml = String(input?.xml ?? "");
    if (xml.length > 3_000_000) throw new Error("Arquivo grande demais para um XML de NF-e.");
    return { xml };
  })
  .handler(async ({ context, data }) => {
    exigir(await member(context.userId), "entrada_nfe_lancar");
    const nota = lerNfeCompra(data.xml);
    const sql = await getSql();
    const dup = await entradaDuplicada(sql, nota.chave);
    if (dup) throw new Error(avisoDuplicada(dup));
    const avisos = [];
    if (!nota.chave) avisos.push("Não encontrei a chave de acesso no XML.");
    if (!nota.situacao) avisos.push("O XML não tem o protocolo de autorização da SEFAZ.");
    else if (!["100", "150"].includes(nota.situacao))
      avisos.push(`Situação da nota na SEFAZ: ${nota.situacao} - ${nota.motivoSituacao}.`);
    const empresa = so((await sql`select cnpj from cd_empresa where id = 1`)[0]?.cnpj);
    if (empresa && nota.destinatarioDoc && empresa !== nota.destinatarioDoc)
      avisos.push("Esta nota não foi emitida para o CNPJ da sua empresa (Cadastro da Empresa).");
    // sugere o vínculo: 1º pelo código do fornecedor já usado antes, 2º pela mesma descrição
    const mapa = await sql`
      select pf.codigo, pf.produto_id::text as produto_id, pf.fator from cd_produtos_fornecedor pf
      join cd_produtos p on p.id = pf.produto_id and p.tipo = 'produto'
      where pf.fornecedor_cnpj = ${nota.fornecedorCnpj}
    `;
    const porCodigo = new Map(mapa.map((row) => [row.codigo, row]));
    const produtos = await sql`select id::text as id, descricao from cd_produtos where tipo = 'produto'`;
    const porDescricao = new Map(produtos.map((row) => [String(row.descricao).trim().toUpperCase(), row.id]));
    return {
      ...nota,
      avisos,
      itens: nota.itens.map((item) => {
        const pelaNota = porCodigo.get(item.codigo);
        const pelaDescricao = porDescricao.get(item.descricao);
        // usa a mesma conversão da última nota deste fornecedor (ex.: 1 CX = 10 UNI)
        const fator = pelaNota ? num(pelaNota.fator) || 1 : 1;
        return {
          ...item,
          quantidade: r3(item.quantidadeNota * fator),
          fator,
          produtoId: pelaNota?.produto_id || pelaDescricao || "",
          vinculo: pelaNota ? "codigo" : pelaDescricao ? "descricao" : "",
        };
      }),
    };
  });

export const confirmarEntrada = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const origem = row.origem === "manual" ? "manual" : "xml";
    const xml = origem === "xml" ? String(row.xml ?? "") : "";
    if (xml.length > 3_000_000) throw new Error("Arquivo grande demais para um XML de NF-e.");
    const cab = row.cabecalho ?? {};
    const itens = (Array.isArray(row.itens) ? row.itens : []).slice(0, 500).map((item, i) => {
      const quantidade = r3(item?.quantidade);
      const total = r2(item?.total);
      const descricao = caixaAlta(clip(item?.descricao, 140));
      const linha = `Item ${i + 1}${descricao ? ` (${descricao})` : ""}`;
      if (quantidade <= 0) throw new Error(`${linha}: informe a quantidade que entra no estoque.`);
      if (total < 0) throw new Error(`${linha}: custo inválido.`);
      const produtoId = so(item?.produtoId).slice(0, 20);
      if (!produtoId && descricao.length < 2) throw new Error(`${linha}: informe a descrição do produto.`);
      return {
        produtoId,
        codigo: clip(item?.codigo, 60),
        descricao,
        ncm: so(item?.ncm).slice(0, 8),
        unidade: ["CX", "MT", "UNI"].includes(item?.unidade) ? item.unidade : "UNI",
        quantidade,
        total,
        precoVenda: r2(item?.precoVenda),
        quantidadeNota: r3(item?.quantidadeNota),
      };
    });
    if (!itens.length) throw new Error("Inclua ao menos um item.");
    const estoqueId = clip(row.estoqueId, 12);
    // rev.69: duplicatas que viram contas a pagar
    const duplicatas = (Array.isArray(row.duplicatas) ? row.duplicatas : []).slice(0, 60).map((d, i) => {
      const valor = r2(d?.valor);
      const vencimento = String(d?.vencimento ?? "");
      if (!(valor > 0)) throw new Error(`Duplicata ${i + 1}: valor precisa ser maior que zero.`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(vencimento) || Number.isNaN(Date.parse(vencimento)))
        throw new Error(`Duplicata ${i + 1}: vencimento inválido.`);
      return { numero: clip(d?.numero, 20), vencimento, valor };
    });
    return {
      origem,
      estoqueId,
      gerarPagar: row.gerarPagar !== false,
      formaId: Number(row.formaId) || 0,
      duplicatas,
      xml,
      cabecalho: {
        chave: so(cab.chave).slice(0, 44),
        numero: so(cab.numero).slice(0, 9),
        serie: so(cab.serie).slice(0, 3),
        emissao: /^\d{4}-\d{2}-\d{2}$/.test(String(cab.emissao ?? "")) ? cab.emissao : "",
        fornecedorNome: caixaAlta(clip(cab.fornecedorNome, 140)),
        fornecedorCnpj: so(cab.fornecedorCnpj).slice(0, 14),
        valorTotal: r2(cab.valorTotal),
      },
      itens,
    };
  })
  .handler(async ({ context, data }) => {
    const who = await member(context.userId);
    exigir(who, "entrada_nfe_lancar");
    let cab = data.cabecalho;
    // rev.64: local de estoque que recebe a mercadoria (o padrão do usuário se não escolher)
    const estoqueId = await (async () => {
      const sql0 = await getSql();
      const local = data.estoqueId ? { id: data.estoqueId } : await localPadrao(sql0, who);
      if (!local) throw new Error("Seu usuário não tem local de estoque. Peça ao TI em Estoque por Usuário.");
      await exigirLocal(sql0, who, local.id, "movimentar");
      return String(local.id);
    })();
    if (data.origem === "xml") {
      // os dados da nota vêm do próprio XML, não da tela
      const nota = lerNfeCompra(data.xml);
      cab = {
        chave: nota.chave,
        numero: nota.numero,
        serie: nota.serie,
        emissao: nota.emissao,
        fornecedorNome: nota.fornecedorNome,
        fornecedorCnpj: nota.fornecedorCnpj,
        valorTotal: nota.valorTotal,
      };
    } else {
      if (!cab.numero) throw new Error("Informe o número da nota.");
      if (!cab.fornecedorNome) throw new Error("Informe o fornecedor.");
      if (cab.chave && cab.chave.length !== 44) throw new Error("A chave de acesso tem 44 números.");
      if (cab.fornecedorCnpj && !documentoValido(cab.fornecedorCnpj))
        throw new Error("CNPJ/CPF do fornecedor inválido. Confira os números.");
      if (!cab.valorTotal) cab.valorTotal = r2(data.itens.reduce((soma, item) => soma + item.total, 0));
    }
    const rotulo = cab.serie ? `${cab.numero}/${cab.serie}` : cab.numero;
    try {
      return await emTransacao(async (sql) => {
        const dup = await entradaDuplicada(sql, cab.chave);
        if (dup) throw new Error(avisoDuplicada(dup));
        const itensSalvos = [];
        const nota = (
          await sql`
            insert into cd_nfe_entrada (chave, numero, serie, emissao, fornecedor_nome, fornecedor_cnpj,
              valor_total, origem, xml, usuario_id, estoque_id)
            values (${cab.chave}, ${cab.numero}, ${cab.serie}, ${cab.emissao || null}, ${cab.fornecedorNome},
              ${cab.fornecedorCnpj}, ${cab.valorTotal}, ${data.origem}, ${data.xml || null}, ${who.userId}, ${estoqueId})
            returning id
          `
        )[0];
        // rev.67: fornecedor entra (ou é atualizado) no cadastro de fornecedores
        const fornecedor = cab.fornecedorCnpj
          ? (
              await sql`
            insert into cd_fornecedores (documento, nome) values (${cab.fornecedorCnpj}, ${cab.fornecedorNome || cab.fornecedorCnpj})
            on conflict (documento) do update set nome = excluded.nome
            returning id`
            )[0]
          : null;
        // rev.69: contas a pagar das duplicatas (sem duplicata: uma à vista no valor da nota)
        if (data.gerarPagar) {
          // lançamento manual não tem o total da nota: vale a soma dos itens
          const totalNota =
            cab.valorTotal > 0 ? cab.valorTotal : r2(data.itens.reduce((t, i) => t + num(i.total), 0));
          const dups = data.duplicatas.length
            ? data.duplicatas
            : [
                {
                  numero: "",
                  vencimento: cab.emissao || new Date().toISOString().slice(0, 10),
                  valor: totalNota,
                },
              ];
          const soma = Math.round(dups.reduce((t, d) => t + d.valor, 0) * 100);
          if (!(totalNota > 0)) throw new Error("Informe o valor da nota para gerar as contas a pagar.");
          if (soma !== Math.round(totalNota * 100))
            throw new Error(
              `A soma das duplicatas (${(soma / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}) é diferente do total da nota (${totalNota.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}).`,
            );
          const categoria = (
            await sql`select id from cd_categorias_financeiras where tipo = 'despesa' and nome = 'COMPRAS DE MERCADORIA'`
          )[0];
          const rotuloNota = cab.serie ? `${cab.numero}/${cab.serie}` : cab.numero;
          for (const [i, d] of dups.entries()) {
            await sql`
              insert into cd_contas_pagar (fornecedor_id, fornecedor_nome, fornecedor_doc, nfe_entrada_id, documento,
                descricao, categoria_id, forma_pagamento_id, parcela, total_parcelas, emissao, vencimento, valor, origem,
                usuario_id)
              values (${fornecedor?.id ?? null}, ${cab.fornecedorNome}, ${cab.fornecedorCnpj}, ${nota.id},
                      ${d.numero || String(i + 1).padStart(3, "0")}, ${`NF-E ${rotuloNota}`}, ${categoria?.id ?? null},
                      ${data.formaId || null}, ${i + 1}, ${dups.length}, ${cab.emissao || new Date().toISOString().slice(0, 10)},
                      ${d.vencimento}, ${d.valor}, 'nfe', ${who.userId})
            `;
          }
        }
        let novos = 0;
        for (const item of data.itens) {
          const custo = item.total / item.quantidade;
          let produtoId = item.produtoId;
          if (produtoId) {
            const atual = (
              await sql`select id, tipo, descricao from cd_produtos where id = ${produtoId} for update`
            )[0];
            if (!atual) throw new Error(`Produto ${item.descricao} não encontrado no Catálogo.`);
            if (atual.tipo !== "produto")
              throw new Error(`${atual.descricao} é um serviço e não pode receber entrada de estoque.`);
            await sql`
              update cd_produtos set controla_estoque = true,
                valor = case when ${item.precoVenda} > 0 then ${item.precoVenda} else valor end
              where id = ${produtoId}
            `;
          } else {
            produtoId = String(
              (
                await sql`
                  insert into cd_produtos (descricao, valor, unidade, tipo, ncm, cfop, cst, controla_estoque,
                    estoque_minimo, created_by)
                  values (${item.descricao}, ${item.precoVenda}, ${item.unidade}, 'produto', ${item.ncm},
                    '5102', '102', true, 0, ${who.userId})
                  returning id
                `
              )[0].id,
            );
            novos += 1;
          }
          const p = await moverEstoque(sql, {
            produtoId,
            estoqueId,
            tipo: "entrada_nfe",
            variacao: item.quantidade,
            custoUnitario: custo,
            motivo: `NF-e ${rotulo} · ${cab.fornecedorNome}`,
            notaEntrada: rotulo,
            notaEntradaId: nota.id,
            usuarioId: who.userId,
          });
          if (cab.fornecedorCnpj && item.codigo)
            await sql`
              insert into cd_produtos_fornecedor (fornecedor_cnpj, codigo, produto_id, fator)
              values (${cab.fornecedorCnpj}, ${item.codigo}, ${produtoId},
                ${item.quantidadeNota > 0 ? item.quantidade / item.quantidadeNota : 1})
              on conflict (fornecedor_cnpj, codigo)
              do update set produto_id = excluded.produto_id, fator = excluded.fator
            `;
          itensSalvos.push({ ...item, produtoId, produto: p.produto, custoUnitario: custo });
        }
        await sql`update cd_nfe_entrada set itens = ${JSON.stringify(itensSalvos)}::jsonb where id = ${nota.id}`;
        return { id: nota.id, itens: itensSalvos.length, novos };
      });
    } catch (err) {
      if (String(err?.code) === "23505") throw new Error("Esta NF-e já foi lançada.");
      throw err;
    }
  });

export const listEntradas = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    exigir(await member(context.userId), "entrada_nfe");
    const sql = await getSql();
    const rows = await sql`
      select n.id, n.chave, n.numero, n.serie, n.emissao::text as emissao, n.fornecedor_nome, n.fornecedor_cnpj,
             n.valor_total, n.origem, n.status, n.motivo_estorno, n.created_at, n.itens,
             (n.xml is not null) as tem_xml, coalesce(pr.name, '') as usuario
      from cd_nfe_entrada n
      left join cd_usuarios pr on pr.user_id::text = n.usuario_id
      order by n.id desc
      limit 300
    `;
    return rows.map((row) => ({
      id: String(row.id),
      chave: row.chave,
      numero: row.numero,
      serie: row.serie,
      emissao: row.emissao ?? "",
      fornecedor: row.fornecedor_nome,
      fornecedorCnpj: row.fornecedor_cnpj,
      valorTotal: num(row.valor_total),
      origem: row.origem,
      status: row.status,
      motivoEstorno: row.motivo_estorno,
      lancadaEm: new Date(row.created_at).toISOString(),
      temXml: Boolean(row.tem_xml),
      usuario: row.usuario,
      itens: (Array.isArray(row.itens) ? row.itens : []).map((item) => ({
        produto: String(item.produto ?? item.descricao ?? ""),
        codigo: String(item.codigo ?? ""),
        unidade: String(item.unidade ?? ""),
        quantidade: num(item.quantidade),
        custoUnitario: num(item.custoUnitario),
        total: num(item.total),
      })),
    }));
  });

export const baixarXmlEntrada = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({ id: so(input?.id).slice(0, 12) }))
  .handler(async ({ context, data }) => {
    exigir(await member(context.userId), "entrada_nfe");
    const sql = await getSql();
    const row = (await sql`select chave, numero, xml from cd_nfe_entrada where id = ${data.id}`)[0];
    if (!row?.xml) throw new Error("Esta entrada não tem XML (lançamento manual).");
    return { nome: `NFe-entrada-${row.chave || row.numero}.xml`, xml: row.xml };
  });

export const estornarEntrada = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const motivo = caixaAlta(clip(input?.motivo, 240));
    if (motivo.length < 3) throw new Error("Informe o motivo do estorno.");
    return { id: so(input?.id).slice(0, 12), motivo };
  })
  .handler(async ({ context, data }) => {
    const who = await member(context.userId);
    exigir(who, "entrada_nfe_estornar");
    return emTransacao(async (sql) => {
      const nota = (await sql`select * from cd_nfe_entrada where id = ${data.id} for update`)[0];
      if (!nota) throw new Error("Entrada não encontrada.");
      if (nota.status !== "lancada") throw new Error("Esta entrada já foi estornada.");
      // rev.69: com conta a pagar já paga (total ou parcial), não estorna
      const pagas = await sql`
        select 1 from cd_contas_pagar where nfe_entrada_id = ${data.id} and status <> 'cancelado' and valor_pago > 0 limit 1
      `;
      if (pagas[0])
        throw new Error("Esta nota já tem pagamento lançado no Contas a Pagar. Estorne os pagamentos antes.");
      await sql`
        update cd_contas_pagar set status = 'cancelado', cancelado_em = now(), cancelado_por = ${who.userId},
          motivo_cancelamento = ${`ESTORNO DA NF-E: ${data.motivo}`}
        where nfe_entrada_id = ${data.id} and status <> 'cancelado'
      `;
      const rotulo = nota.serie ? `${nota.numero}/${nota.serie}` : nota.numero;
      const movs = await sql`
        select produto_id, estoque_id, sum(quantidade) as quantidade from cd_estoque_movimentos
        where nota_entrada_id = ${data.id} and tipo = 'entrada_nfe'
        group by produto_id, estoque_id
      `;
      for (const mov of movs) {
        // rev.64: devolve do mesmo local que recebeu; bloqueia se parte já saiu de lá
        await moverEstoque(sql, {
          produtoId: mov.produto_id,
          estoqueId: mov.estoque_id,
          tipo: "estorno_nfe",
          variacao: -num(mov.quantidade),
          motivo: `Estorno da NF-e ${rotulo}: ${data.motivo}`,
          notaEntrada: rotulo,
          notaEntradaId: data.id,
          usuarioId: who.userId,
          mensagemFalta: "Não dá para estornar: parte já saiu do estoque",
        });
      }
      await sql`
        update cd_nfe_entrada set status = 'estornada', motivo_estorno = ${data.motivo}, estornada_em = now()
        where id = ${data.id}
      `;
      return { ok: true };
    });
  });

// ---------------------------------------------------------------------------
// rev.57: E-mail de envio (SMTP) — Configuração › E-mail (só o superadmin)
// ---------------------------------------------------------------------------

const emailValido = (valor) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(valor ?? ""));

function lerFormSmtp(input) {
  const row = input ?? {};
  const host = clip(row.host, 120).toLowerCase().replace(/\s/g, "");
  const porta = Math.trunc(num(row.porta));
  const usuario = clip(row.usuario, 160).toLowerCase().replace(/\s/g, "");
  const remetenteEmail = clip(row.remetenteEmail, 160).toLowerCase().replace(/\s/g, "");
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host))
    throw new Error("Informe o servidor SMTP (ex.: mail.haloop.com.br).");
  if (porta < 1 || porta > 65535) throw new Error("Porta inválida. Use 465 (SSL) ou 587 (STARTTLS).");
  if (!emailValido(usuario))
    throw new Error("O usuário é o próprio endereço de e-mail (ex.: nfe@haloop.com.br).");
  if (remetenteEmail && !emailValido(remetenteEmail)) throw new Error("E-mail do remetente inválido.");
  return {
    host,
    porta,
    seguranca: row.seguranca === "starttls" ? "starttls" : "ssl",
    usuario,
    // senha vazia = manter a que já está salva
    senha: String(row.senha ?? "").slice(0, 200),
    remetenteNome: clip(row.remetenteNome, 80),
    remetenteEmail,
  };
}

export const getEmailConfig = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await exigirSuper(context.userId);
    const { lerSmtp } = await import("@/lib/email.server");
    const c = await lerSmtp();
    return {
      host: c.host,
      porta: c.porta,
      seguranca: c.seguranca,
      usuario: c.usuario,
      remetenteNome: c.remetenteNome,
      remetenteEmail: c.remetenteEmail,
      senhaSalva: Boolean(c.senhaCifrada),
      testadoEm: c.testadoEm,
    };
  });

export const saveEmailConfig = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(lerFormSmtp)
  .handler(async ({ context, data }) => {
    await exigirSuper(context.userId);
    const { cifrarSenha, lerSmtp } = await import("@/lib/email.server");
    const atual = await lerSmtp();
    if (!data.senha && !atual.senhaCifrada) throw new Error("Informe a senha do e-mail.");
    const senha = data.senha ? cifrarSenha(data.senha) : atual.senhaCifrada;
    // mudou servidor, porta, usuário ou senha: o teste anterior deixa de valer
    const mudou =
      Boolean(data.senha) ||
      data.host !== atual.host ||
      data.porta !== atual.porta ||
      data.seguranca !== atual.seguranca ||
      data.usuario !== atual.usuario;
    const sql = await getSql();
    await sql`
      insert into cd_config_email (id, host, porta, seguranca, usuario, senha, remetente_nome, remetente_email)
      values (1, ${data.host}, ${data.porta}, ${data.seguranca}, ${data.usuario}, ${senha}, ${data.remetenteNome},
              ${data.remetenteEmail})
      on conflict (id) do update set host = excluded.host, porta = excluded.porta, seguranca = excluded.seguranca,
        usuario = excluded.usuario, senha = excluded.senha, remetente_nome = excluded.remetente_nome,
        remetente_email = excluded.remetente_email,
        testado_em = case when ${mudou} then null else cd_config_email.testado_em end
    `;
    return { ok: true };
  });

export const testarEmail = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const para = clip(input?.para, 160).toLowerCase().replace(/\s/g, "");
    if (!emailValido(para)) throw new Error("Informe para qual e-mail mandar o teste.");
    return { para, form: lerFormSmtp(input?.form) };
  })
  .handler(async ({ context, data }) => {
    await exigirSuper(context.userId);
    const { decifrarSenha, enviarEmail, lerSmtp } = await import("@/lib/email.server");
    const atual = await lerSmtp();
    // testa o que está na tela (antes de salvar); sem senha digitada, usa a salva
    const senha = data.form.senha || decifrarSenha(atual.senhaCifrada);
    if (!senha) throw new Error("Informe a senha do e-mail.");
    const quando = new Date().toLocaleString("pt-BR", { timeZone: "America/Araguaina" });
    await enviarEmail({
      para: data.para,
      assunto: "Teste de e-mail do sistema de vendas",
      texto:
        `Este é um e-mail de teste enviado pelo sistema de vendas em ${quando}.\n\n` +
        `Servidor: ${data.form.host}:${data.form.porta} (${data.form.seguranca.toUpperCase()})\n` +
        `Conta: ${data.form.usuario}\n\nSe você recebeu esta mensagem, o envio de notas por e-mail está pronto.`,
      cfg: { ...data.form, senha },
    });
    // marca como testado só se o teste foi com a configuração que está salva
    const igual =
      atual.host === data.form.host &&
      atual.porta === data.form.porta &&
      atual.seguranca === data.form.seguranca &&
      atual.usuario === data.form.usuario &&
      (!data.form.senha || data.form.senha === decifrarSenha(atual.senhaCifrada));
    if (igual) {
      const sql = await getSql();
      await sql`update cd_config_email set testado_em = now() where id = 1`;
    }
    return { ok: true, salvo: igual };
  });

// rev.61: Catálogo (tl_catalogo) — consulta comercial somente leitura: preço e disponibilidade, sem custo
export const listCatalogo = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const who = await member(context.userId);
    exigirAlgum(who, ["produtos", "orcamentos"]);
    const sql = await getSql();
    // rev.64: disponibilidade nos locais que o usuário enxerga
    const ids = (await locaisDoUsuario(sql, who)).map((l) => Number(l.id));
    const rows = await sql`
      select p.id, p.descricao, p.valor, p.unidade, p.tipo, p.controla_estoque, p.estoque_minimo,
             coalesce((select sum(s.saldo) from cd_estoque_saldos s
                       where s.produto_id = p.id and s.estoque_id = any(${ids})), 0) as estoque_saldo
      from cd_produtos p order by p.descricao
    `;
    return rows.map((row) => {
      const produto = row.tipo === "produto";
      const controla = produto && Boolean(row.controla_estoque);
      const saldo = num(row.estoque_saldo);
      return {
        id: String(row.id),
        descricao: String(row.descricao ?? ""),
        tipo: produto ? "produto" : "servico",
        unidade: String(row.unidade || "UNI"),
        valor: num(row.valor),
        controlaEstoque: controla,
        saldo: controla ? saldo : null,
        situacao: !produto
          ? "servico"
          : !controla
            ? "sem_controle"
            : saldo <= 0
              ? "sem_estoque"
              : saldo <= num(row.estoque_minimo)
                ? "baixo"
                : "disponivel",
      };
    });
  });

// rev.77: pedido de pagamento da venda conforme a forma (Pix com QR Code, boletos, dados para transferência)
export const pagamentoVenda = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input) => ({ id: String(input?.id ?? "").replace(/\D/g, "") }))
  .handler(async ({ context, data }) => {
    const who = await member(context.userId);
    exigir(who, "orcamentos");
    if (!data.id) throw new Error("Venda não encontrada.");
    await exigirOrcamento(who, data.id);
    const { cobrancaDaVenda } = await import("@/lib/cobranca-venda.server");
    return cobrancaDaVenda(await getSql(), data.id);
  });

export const solicitarPagamento = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({ id: String(input?.id ?? "").replace(/\D/g, "") }))
  .handler(async ({ context, data }) => {
    const who = await member(context.userId);
    exigirAlgum(who, ["orcamentos_venda", "orcamentos_editar"]);
    if (!data.id) throw new Error("Venda não encontrada.");
    await exigirOrcamento(who, data.id);
    const { solicitarPagamentoVenda } = await import("@/lib/cobranca-venda.server");
    return solicitarPagamentoVenda(await getSql(), data.id, who.userId);
  });

export const trocarPixBanco = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({
    id: String(input?.id ?? "").replace(/\D/g, ""),
    receberId: Number(input?.receberId) || 0,
  }))
  .handler(async ({ context, data }) => {
    const who = await member(context.userId);
    exigirAlgum(who, ["orcamentos_venda", "orcamentos_editar"]);
    if (!data.id) throw new Error("Venda não encontrada.");
    await exigirOrcamento(who, data.id);
    const { trocarPixDeBanco } = await import("@/lib/cobranca-venda.server");
    return trocarPixDeBanco(await getSql(), data.id, data.receberId, who.userId);
  });
