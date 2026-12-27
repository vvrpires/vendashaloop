// rev.57: envio de e-mail pelo SMTP configurado (rev.65: Gestão de TI › E-mail, tabela cd_config_email).
// Só roda no servidor. A senha fica criptografada no banco (AES-256-GCM) com uma chave
// derivada do BETTER_AUTH_SECRET do .env; se esse segredo mudar, é preciso digitar a senha de novo.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import nodemailer from "nodemailer";
import { getSql } from "@/lib/db";

function chave() {
  const segredo = process.env.BETTER_AUTH_SECRET;
  if (!segredo) throw new Error("BETTER_AUTH_SECRET não está no .env do servidor.");
  return createHash("sha256").update(`haloop-smtp:${segredo}`).digest();
}

export function cifrarSenha(senha) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", chave(), iv);
  const dados = Buffer.concat([c.update(String(senha), "utf8"), c.final()]);
  return `v1:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${dados.toString("base64")}`;
}

export function decifrarSenha(valor) {
  if (!valor) return "";
  const [versao, iv, tag, dados] = String(valor).split(":");
  if (versao !== "v1" || !iv || !tag || !dados) return "";
  try {
    const d = createDecipheriv("aes-256-gcm", chave(), Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(dados, "base64")), d.final()]).toString("utf8");
  } catch {
    throw new Error(
      "Não consegui ler a senha do e-mail salva (o segredo do servidor mudou). Digite a senha de novo.",
    );
  }
}

export async function lerSmtp() {
  const sql = await getSql();
  const row = (
    await sql`
      select c.host as smtp_host, c.porta as smtp_porta, c.seguranca as smtp_seguranca, c.usuario as smtp_usuario,
             c.senha as smtp_senha, c.remetente_nome as smtp_remetente_nome,
             c.remetente_email as smtp_remetente_email, c.testado_em as smtp_testado_em,
             (select nome from cd_empresa where id = 1) as nome
      from cd_config_email c where c.id = 1
    `
  )[0];
  return {
    host: String(row?.smtp_host ?? ""),
    porta: Number(row?.smtp_porta) || 465,
    seguranca: row?.smtp_seguranca === "starttls" ? "starttls" : "ssl",
    usuario: String(row?.smtp_usuario ?? ""),
    senhaCifrada: String(row?.smtp_senha ?? ""),
    remetenteNome: String(row?.smtp_remetente_nome ?? "") || String(row?.nome ?? ""),
    remetenteEmail: String(row?.smtp_remetente_email ?? ""),
    testadoEm: row?.smtp_testado_em ? new Date(row.smtp_testado_em).toISOString() : "",
  };
}

// Traduz os erros do nodemailer para algo que o usuário entenda.
function motivo(err, cfg) {
  const code = String(err?.code ?? "");
  const resposta = String(err?.response ?? err?.message ?? "");
  if (code === "EAUTH")
    return "O servidor recusou o usuário ou a senha do e-mail. Confira a senha da conta no cPanel.";
  if (["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "ECONNREFUSED", "ENOTFOUND"].includes(code)) {
    if (/wrong version number|ssl3_get_record|packet length|greeting never received/i.test(resposta))
      return `A porta ${cfg.porta} não combina com a segurança escolhida. Use 465 com SSL ou 587 com STARTTLS.`;
    if (/certificate|self.signed|altname/i.test(resposta))
      return `O certificado de ${cfg.host} não confere. Use o servidor indicado no cPanel (ex.: mail.seudominio.com.br).`;
    return `Não foi possível conectar a ${cfg.host}:${cfg.porta}. Confira o servidor e a porta (${resposta.slice(0, 120)}).`;
  }
  if (code === "EENVELOPE") return `Endereço de e-mail recusado: ${resposta.slice(0, 160)}`;
  return `Falha ao enviar o e-mail: ${resposta.slice(0, 200)}`;
}

/**
 * Envia um e-mail. `cfg` opcional (usado no teste antes de salvar); sem ele usa o que está salvo.
 * anexos: [{ nome, conteudo (Buffer ou string), tipo }]
 */
export async function enviarEmail({
  para,
  assunto,
  texto = "",
  html = "",
  anexos = [],
  cfg = null,
  responderPara = "",
}) {
  const c = cfg ?? (await lerSmtp());
  const senha = c.senha ?? decifrarSenha(c.senhaCifrada);
  if (!c.host || !c.usuario || !senha)
    throw new Error("Configure o e-mail de envio em Gestão de TI › E-mail.");
  const transporte = nodemailer.createTransport({
    host: c.host,
    port: c.porta,
    secure: c.seguranca === "ssl",
    requireTLS: c.seguranca === "starttls",
    auth: { user: c.usuario, pass: senha },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
  });
  try {
    const info = await transporte.sendMail({
      from: { name: c.remetenteNome || c.usuario, address: c.remetenteEmail || c.usuario },
      to: para,
      replyTo: responderPara || undefined,
      subject: assunto,
      text: texto || undefined,
      html: html || undefined,
      attachments: anexos.map((a) => ({ filename: a.nome, content: a.conteudo, contentType: a.tipo })),
    });
    return { id: String(info.messageId ?? "") };
  } catch (err) {
    throw new Error(motivo(err, c));
  } finally {
    transporte.close();
  }
}
