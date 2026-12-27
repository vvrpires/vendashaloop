// rev.71: criptografia de segredos (credenciais bancárias, token de webhook).
// AES-256-GCM com chave derivada do BETTER_AUTH_SECRET (mesmo padrão do certificado A1).
// Banco restaurado em outro servidor (outro segredo): os campos precisam ser digitados de novo.
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const SEGREDO_ILEGIVEL =
  "As credenciais desta integração não podem ser lidas neste servidor (o banco veio de outro servidor). Digite-as de novo.";

function chave() {
  const segredo = process.env.BETTER_AUTH_SECRET || "";
  if (!segredo) throw new Error("BETTER_AUTH_SECRET não configurado no servidor.");
  return createHash("sha256").update(`haloop-segredos:${segredo}`).digest();
}
export function cifrarTexto(texto: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", chave(), iv);
  const dados = Buffer.concat([c.update(String(texto), "utf8"), c.final()]);
  return `v1:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${dados.toString("base64")}`;
}
export function decifrarTexto(valor: string) {
  const [versao, iv, tag, dados] = String(valor ?? "").split(":");
  if (versao !== "v1" || !iv || !tag || !dados) throw new Error(SEGREDO_ILEGIVEL);
  try {
    const d = createDecipheriv("aes-256-gcm", chave(), Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(dados, "base64")), d.final()]).toString("utf8");
  } catch {
    throw new Error(SEGREDO_ILEGIVEL);
  }
}
export function hashToken(token: string) {
  return createHash("sha256").update(String(token)).digest("hex");
}
export function novoToken() {
  return randomBytes(32).toString("base64url");
}
/** Compara em tempo constante (não vaza pelo tempo de resposta quantos caracteres batem). */
export function tokenConfere(token: string, hashSalvo: string) {
  const a = Buffer.from(hashToken(token), "hex");
  const b = Buffer.from(String(hashSalvo || ""), "hex");
  return a.length === b.length && b.length > 0 && timingSafeEqual(a, b);
}
/** Mostra só o final: ****1234 (certificado/chave: só a indicação de que existe). */
export function mascarar(valor: string, tipo = "segredo") {
  const v = String(valor ?? "");
  if (!v) return "";
  if (tipo === "arquivo") return "arquivo enviado";
  return `****${v.slice(-4)}`;
}
