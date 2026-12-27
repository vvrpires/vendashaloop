// rev.65: certificados A1 guardados no banco (cd_certificados).
// O .pfx vai em base64 e a senha criptografada (AES-256-GCM, chave derivada do BETTER_AUTH_SECRET).
// Assim o certificado acompanha o backup portável e a troca Local <-> Supabase.
import forge from "node-forge";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { getSql } from "@/lib/db";

export const SEM_CERTIFICADO = "Envie o certificado A1 em Gestão de TI › Certificados.";
export const SENHA_ILEGIVEL =
  "A senha do certificado ativo não pode ser lida neste servidor (o banco veio de outro servidor). Informe a senha de novo em Gestão de TI › Certificados.";

function chave() {
  const segredo = process.env.BETTER_AUTH_SECRET || "";
  if (!segredo) throw new Error("BETTER_AUTH_SECRET não configurado no servidor.");
  return createHash("sha256").update(`haloop-certificado:${segredo}`).digest();
}
export function cifrar(texto) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", chave(), iv);
  const dados = Buffer.concat([c.update(String(texto), "utf8"), c.final()]);
  return `v1:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${dados.toString("base64")}`;
}
export function decifrar(valor) {
  const [versao, iv, tag, dados] = String(valor ?? "").split(":");
  if (versao !== "v1" || !iv || !tag || !dados) throw new Error(SENHA_ILEGIVEL);
  try {
    const d = createDecipheriv("aes-256-gcm", chave(), Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(dados, "base64")), d.final()]).toString("utf8");
  } catch {
    throw new Error(SENHA_ILEGIVEL);
  }
}

/** Abre o .pfx e devolve chave/certificado em PEM e os dados do titular. */
export function abrirPfx(pfx, senha) {
  let p12;
  try {
    const asn1 = forge.asn1.fromDer(forge.util.createBuffer(pfx.toString("binary")));
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, senha);
  } catch {
    throw new Error("Não foi possível abrir o certificado. Confira o arquivo e a senha.");
  }
  const keyBag = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[
    forge.pki.oids.pkcs8ShroudedKeyBag
  ]?.[0];
  const bags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [];
  // o certificado do titular é o que não é autoridade (sem basicConstraints cA)
  const certBag = bags.find((b) => !b.cert?.getExtension?.("basicConstraints")?.cA) ?? bags[0];
  if (!keyBag?.key || !certBag?.cert)
    throw new Error("Não foi possível abrir o certificado. Confira o arquivo e a senha.");
  const c = certBag.cert;
  const cn = String(c.subject.getField("CN")?.value || "");
  // padrão ICP-Brasil: "RAZAO SOCIAL:CNPJ"; também tenta o campo serialNumber
  const cnpj =
    (cn.match(/:(\d{14})\b/) || [])[1] ||
    (String(c.subject.getField({ name: "serialNumber" })?.value || "").match(/\d{14}/) || [])[0] ||
    "";
  return {
    key: forge.pki.privateKeyToPem(keyBag.key),
    cert: forge.pki.certificateToPem(c),
    titular: cn.replace(/:\d{11,14}$/, ""),
    cnpj,
    validade: c.validity.notAfter,
  };
}

// compatibilidade: certificado que estava no arquivo do servidor (até a rev.64) entra no banco na primeira leitura
async function importarDoArquivo(sql) {
  const arquivo = process.env.NFE_CERT_PATH || "/opt/haloop-vendas/certificado.pfx";
  const senha = process.env.NFE_CERT_PASSWORD || "";
  const alternativo = `${process.cwd()}/.data/certificado.pfx`;
  const caminho = existsSync(arquivo) ? arquivo : existsSync(alternativo) ? alternativo : "";
  if (!caminho || !senha) return null;
  const pfx = readFileSync(caminho);
  let info;
  try {
    info = abrirPfx(pfx, senha);
  } catch {
    return null;
  }
  const algum = (await sql`select 1 from cd_certificados limit 1`)[0];
  if (algum) return null;
  await sql`
    insert into cd_certificados (arquivo_nome, pfx_base64, senha_cifrada, titular, cnpj, validade, ativo, enviado_por)
    values ('certificado.pfx', ${pfx.toString("base64")}, ${cifrar(senha)}, ${info.titular}, ${info.cnpj},
            ${info.validade}, true, 'importado do servidor')
  `;
  return true;
}

/** Certificado ativo pronto para assinar/enviar: PEMs + pfx em base64 + senha. */
export async function certificadoAtivo() {
  const sql = await getSql();
  let row = (await sql`select * from cd_certificados where ativo limit 1`)[0];
  if (!row && (await importarDoArquivo(sql)))
    row = (await sql`select * from cd_certificados where ativo limit 1`)[0];
  if (!row) throw new Error(SEM_CERTIFICADO);
  if (row.validade && new Date(row.validade).getTime() < Date.now())
    throw new Error(
      `O certificado ativo venceu em ${new Date(row.validade).toLocaleDateString("pt-BR")}. Envie o novo em Gestão de TI › Certificados.`,
    );
  const senha = decifrar(row.senha_cifrada);
  const pfx = Buffer.from(String(row.pfx_base64), "base64");
  const info = abrirPfx(pfx, senha);
  return { ...info, pfxBase64: String(row.pfx_base64), senha };
}

/** Estado para a tela/alerta (sem segredos). */
export async function listarCertificados() {
  const sql = await getSql();
  if (!(await sql`select 1 from cd_certificados limit 1`)[0]) await importarDoArquivo(sql);
  const rows = await sql`
    select id, arquivo_nome, titular, cnpj, validade, ativo, enviado_por, created_at, senha_cifrada
    from cd_certificados order by ativo desc, created_at desc
  `;
  return rows.map((r) => {
    let senhaOk = true;
    try {
      decifrar(r.senha_cifrada);
    } catch {
      senhaOk = false;
    }
    const validade = r.validade ? new Date(r.validade) : null;
    const dias = validade ? Math.floor((validade.getTime() - Date.now()) / 864e5) : null;
    return {
      id: Number(r.id),
      arquivo: String(r.arquivo_nome || ""),
      titular: String(r.titular || ""),
      cnpj: String(r.cnpj || ""),
      validade: validade ? validade.toISOString() : "",
      dias,
      ativo: Boolean(r.ativo),
      enviadoPor: String(r.enviado_por || ""),
      enviadoEm: new Date(r.created_at).toISOString(),
      senhaOk,
    };
  });
}
