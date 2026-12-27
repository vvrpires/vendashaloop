import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { emTransacao, getSql } from "@/lib/db";

// rev.65: certificados ficam no banco (cd_certificados). Tela: Gestão de TI › Certificados (só o superadmin).
async function exigirAdmin(userId) {
  const row = (
    await (await getSql())`select role, name as nome from cd_usuarios where user_id = ${userId}`
  )[0];
  if (row?.role !== "superadmin") throw new Error("Apenas o administrador do sistema gerencia certificados.");
  return String(row.nome || "admin");
}

export const listaCertificados = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await exigirAdmin(context.userId);
    const { listarCertificados } = await import("@/lib/certificado.server");
    return listarCertificados();
  });

// alerta de vencimento (painel/topo): qualquer usuário logado vê só dias restantes, sem dados do certificado
export const alertaCertificado = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const sql = await getSql();
    const row = (await sql`select validade from cd_certificados where ativo limit 1`)[0];
    if (!row?.validade) return { dias: null };
    return { dias: Math.floor((new Date(row.validade).getTime() - Date.now()) / 864e5) };
  });

export const statusCertificado = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await exigirAdmin(context.userId);
    const { listarCertificados } = await import("@/lib/certificado.server");
    const lista = await listarCertificados();
    return { instalado: lista.some((c) => c.ativo && c.senhaOk) };
  });

export const salvarCertificado = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const arquivo = String(row.arquivo ?? "").replace(/\s/g, "");
    const senha = String(row.senha ?? "");
    const nome = String(row.nome ?? "certificado.pfx").slice(0, 120);
    if (!arquivo || !senha) throw new Error("Envie o arquivo .pfx/.p12 e a senha.");
    if (arquivo.length > 3e5) throw new Error("O certificado é grande demais.");
    if (!/\.(pfx|p12)$/i.test(nome)) throw new Error("Envie um arquivo .pfx ou .p12.");
    return { arquivo, senha, nome, ativar: row.ativar !== false };
  })
  .handler(async ({ context, data }) => {
    const quem = await exigirAdmin(context.userId);
    const { abrirPfx, cifrar } = await import("@/lib/certificado.server");
    const pfx = Buffer.from(data.arquivo, "base64");
    const info = abrirPfx(pfx, data.senha);
    const id = await emTransacao(async (tx) => {
      if (data.ativar) await tx`update cd_certificados set ativo = false where ativo`;
      const r = await tx`
        insert into cd_certificados (arquivo_nome, pfx_base64, senha_cifrada, titular, cnpj, validade, ativo, enviado_por)
        values (${data.nome}, ${data.arquivo}, ${cifrar(data.senha)}, ${info.titular}, ${info.cnpj},
                ${info.validade}, ${data.ativar}, ${quem})
        returning id
      `;
      return Number(r[0].id);
    });
    return { ok: true, id, titular: info.titular, cnpj: info.cnpj, validade: info.validade.toISOString() };
  });

export const ativarCertificado = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({ id: Number(input?.id) || 0, ativo: input?.ativo !== false }))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context.userId);
    await emTransacao(async (tx) => {
      if (data.ativo) await tx`update cd_certificados set ativo = false where ativo and id <> ${data.id}`;
      await tx`update cd_certificados set ativo = ${data.ativo} where id = ${data.id}`;
    });
    return { ok: true };
  });

// informa a senha de novo (banco restaurado de outro servidor, com outra chave)
export const trocarSenhaCertificado = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const senha = String(input?.senha ?? "");
    if (!senha) throw new Error("Informe a senha.");
    return { id: Number(input?.id) || 0, senha };
  })
  .handler(async ({ context, data }) => {
    await exigirAdmin(context.userId);
    const { abrirPfx, cifrar } = await import("@/lib/certificado.server");
    const sql = await getSql();
    const row = (await sql`select pfx_base64 from cd_certificados where id = ${data.id}`)[0];
    if (!row) throw new Error("Certificado não encontrado.");
    abrirPfx(Buffer.from(String(row.pfx_base64), "base64"), data.senha);
    await sql`update cd_certificados set senha_cifrada = ${cifrar(data.senha)} where id = ${data.id}`;
    return { ok: true };
  });

export const excluirCertificado = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({ id: Number(input?.id) || 0 }))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context.userId);
    const sql = await getSql();
    const row = (await sql`select ativo from cd_certificados where id = ${data.id}`)[0];
    if (!row) throw new Error("Certificado não encontrado.");
    if (row.ativo) throw new Error("Ative outro certificado antes de excluir o certificado em uso.");
    await sql`delete from cd_certificados where id = ${data.id}`;
    return { ok: true };
  });
