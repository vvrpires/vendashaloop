import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";

// rev.79: assistente de primeira configuração e Gestão de TI › Situação da instalação (só o superadmin).
// Só lê o que as telas de sempre gravam; não cria um segundo jeito de configurar.

async function exigirSuperadmin(userId) {
  const row = (await (await getSql())`select role from cd_usuarios where user_id = ${userId}`)[0];
  if (row?.role !== "superadmin")
    throw new Error("Apenas o administrador do sistema vê a situação da instalação.");
}

type Nivel = "ok" | "aviso" | "erro";
type Item = { id: string; passo: number; titulo: string; nivel: Nivel; detalhe: string };

const so = (v) => String(v ?? "").replace(/\D/g, "");

export async function verificarInstalacao() {
  const sql = await getSql();
  const itens: Item[] = [];
  const emp = (await sql`select * from cd_empresa where id = 1`)[0] ?? {};
  const cnpj = so(emp.cnpj);

  // 1. empresa
  const faltaEmp = [
    !String(emp.nome ?? "").trim() && "razão social",
    cnpj.length !== 14 && "CNPJ",
    !(so(emp.cep).length === 8 && String(emp.municipio ?? "").trim() && String(emp.uf ?? "").trim()) &&
      "endereço (CEP, município e UF)",
  ].filter(Boolean);
  itens.push({
    id: "empresa",
    passo: 1,
    titulo: "Dados da empresa",
    nivel: faltaEmp.length ? "erro" : "ok",
    detalhe: faltaEmp.length ? `Falta: ${faltaEmp.join(", ")}.` : `${emp.nome} · CNPJ ${cnpj}`,
  });

  // 2. certificado A1
  const { listarCertificados } = await import("@/lib/certificado.server");
  const cert = (await listarCertificados()).find((c) => c.ativo);
  let cNivel: Nivel = "ok";
  let cDet = "";
  if (!cert) {
    cNivel = "aviso";
    cDet = "Nenhum certificado ativo: o sistema não emite NF-e/NFS-e.";
  } else if (!cert.senhaOk) {
    cNivel = "erro";
    cDet = "A senha do certificado não pôde ser lida (o segredo do servidor mudou). Digite a senha de novo.";
  } else if (cert.dias !== null && cert.dias < 0) {
    cNivel = "erro";
    cDet = `Certificado vencido em ${new Date(cert.validade).toLocaleDateString("pt-BR")}.`;
  } else if (cnpj && so(cert.cnpj) && so(cert.cnpj).slice(0, 8) !== cnpj.slice(0, 8)) {
    cNivel = "erro";
    cDet = `O certificado é do CNPJ ${so(cert.cnpj)}, de outra empresa (CNPJ da empresa: ${cnpj}).`;
  } else if (cnpj && so(cert.cnpj) && so(cert.cnpj) !== cnpj) {
    // mesma raiz (matriz/filial): pode ser intencional
    cNivel = "aviso";
    cDet = `O certificado é do CNPJ ${so(cert.cnpj)} (mesma empresa, outro estabelecimento). Confira se é o certo.`;
  } else if (cert.dias !== null && cert.dias <= 30) {
    cNivel = "aviso";
    cDet = `Vence em ${cert.dias} dia(s): renove o certificado.`;
  } else cDet = `${cert.titular || cert.arquivo} · válido por ${cert.dias} dias`;
  itens.push({ id: "certificado", passo: 2, titulo: "Certificado A1", nivel: cNivel, detalhe: cDet });

  // 3. contas e caixas
  const contas = await sql`select id, nome, integracao_id from cd_contas_bancarias where ativo order by id`;
  itens.push({
    id: "contas",
    passo: 3,
    titulo: "Contas e caixas",
    nivel: contas.length ? "ok" : "erro",
    detalhe: contas.length
      ? contas.map((c) => c.nome).join(", ")
      : "Nenhuma conta ou caixa ativo: o Financeiro não tem onde lançar.",
  });

  // 4. formas de pagamento
  const formas = await sql`
    select f.nome, f.conta_id, f.cobranca, c.integracao_id
    from cd_formas_pagamento f left join cd_contas_bancarias c on c.id = f.conta_id and c.ativo
    where f.ativo order by f.ordem, f.id`;
  const semConta = formas.filter((f) => !f.conta_id).map((f) => f.nome);
  itens.push({
    id: "formas",
    passo: 4,
    titulo: "Formas de pagamento",
    nivel: !formas.length ? "erro" : semConta.length ? "aviso" : "ok",
    detalhe: !formas.length
      ? "Nenhuma forma de pagamento ativa."
      : semConta.length
        ? `Sem conta de recebimento: ${semConta.join(", ")}.`
        : `${formas.length} forma(s) ativa(s).`,
  });

  // 5. bancos
  const integ =
    await sql`select id, nome, provedor, ativo, teste_ok from cd_integracoes_bancarias order by id`;
  const ativas = integ.filter((i) => i.ativo);
  const { provedorPorId } = await import("@/lib/bancos/provedores");
  const precisam = formas.filter((f) => ["pix", "boleto", "link"].includes(String(f.cobranca)));
  const semBanco = precisam
    .filter((f) => {
      const serve = (i) => provedorPorId(i.provedor)?.recursos.includes(f.cobranca);
      const daConta = ativas.find((i) => Number(i.id) === Number(f.integracao_id) && serve(i));
      return !daConta && ativas.filter(serve).length !== 1;
    })
    .map((f) => f.nome);
  const falhou = ativas.filter((i) => i.teste_ok === false).map((i) => i.nome);
  itens.push({
    id: "bancos",
    passo: 5,
    titulo: "Bancos",
    nivel: falhou.length || semBanco.length || !ativas.length ? "aviso" : "ok",
    detalhe: !ativas.length
      ? "Nenhum banco integrado: Pix, boleto e link não são gerados e a baixa é feita pelo Financeiro."
      : falhou.length
        ? `O último teste falhou: ${falhou.join(", ")}.`
        : semBanco.length
          ? `Formas que geram cobrança sem banco ligado à conta: ${semBanco.join(", ")}. Ligue a conta dessas formas a um banco ativo (Contas e caixas) ou desative a forma (Formas de pagamento).`
          : ativas.map((i) => i.nome).join(", "),
  });

  // 6. e-mail
  const { lerSmtp } = await import("@/lib/email.server");
  const smtp = await lerSmtp();
  itens.push({
    id: "email",
    passo: 6,
    titulo: "E-mail de envio",
    nivel: smtp.host && smtp.testadoEm ? "ok" : "aviso",
    detalhe: !smtp.host
      ? "Não configurado: as notas não são enviadas por e-mail."
      : smtp.testadoEm
        ? `${smtp.usuario} · testado em ${new Date(smtp.testadoEm).toLocaleString("pt-BR")}`
        : "Configurado, mas ainda sem um envio de teste com sucesso.",
  });

  // 7. endereço público (avisos de pagamento) e equipe
  const { acessoPublico } = await import("@/lib/integracoes.functions");
  const pub = acessoPublico();
  itens.push({
    id: "https",
    passo: 7,
    titulo: "Endereço HTTPS público",
    nivel: pub.publico ? "ok" : "aviso",
    detalhe: pub.publico
      ? `${process.env.BETTER_AUTH_URL}: os bancos conseguem avisar os pagamentos.`
      : `${pub.motivo} Sem isso, a baixa dos pagamentos é feita pelo Financeiro.`,
  });
  const vend = (
    await sql`
      select count(distinct u.user_id)::int as n from cd_usuarios u
      left join cd_usuario_perfis up on up.user_id = u.user_id
      left join cd_perfis p on p.id = coalesce(up.perfil_id, u.grupo_id)
      where u.ativo is not false and u.role <> 'superadmin' and lower(p.nome) = 'vendedor'`
  )[0];
  itens.push({
    id: "vendedor",
    passo: 7,
    titulo: "Equipe",
    nivel: Number(vend?.n) ? "ok" : "aviso",
    detalhe: Number(vend?.n)
      ? `${vend.n} vendedor(es) ativo(s).`
      : "Nenhum vendedor cadastrado ainda (Usuários › Novo usuário).",
  });

  return {
    concluida: Boolean(emp.config_inicial_em),
    concluidaEm: emp.config_inicial_em ? new Date(emp.config_inicial_em).toISOString() : "",
    erros: itens.filter((i) => i.nivel === "erro").length,
    avisos: itens.filter((i) => i.nivel === "aviso").length,
    itens,
  };
}

export const situacaoInstalacao = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await exigirSuperadmin(context.userId);
    return verificarInstalacao();
  });

// o app pergunta só isto ao entrar (para abrir o assistente numa instalação nova)
export const precisaConfigurar = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    const row = (await sql`select role from cd_usuarios where user_id = ${context.userId}`)[0];
    if (row?.role !== "superadmin") return { abrir: false };
    const emp = (await sql`select config_inicial_em from cd_empresa where id = 1`)[0];
    return { abrir: !emp?.config_inicial_em };
  });

export const concluirConfiguracao = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await exigirSuperadmin(context.userId);
    const r = await verificarInstalacao();
    if (r.erros)
      throw new Error(
        `Ainda há ${r.erros} item(ns) obrigatório(s) pendente(s): ${r.itens
          .filter((i) => i.nivel === "erro")
          .map((i) => i.titulo)
          .join(", ")}.`,
      );
    const sql = await getSql();
    const upd = await sql`update cd_empresa set config_inicial_em = now() where id = 1 returning id`;
    if (!upd[0]) throw new Error("Preencha os dados da empresa antes de concluir.");
    return { ok: true };
  });
