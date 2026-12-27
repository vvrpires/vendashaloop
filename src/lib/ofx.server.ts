// rev.70: leitor de extrato OFX (v1 SGML e v2 XML) sem parser XML.
// Não processa DTD nem entidades (sem XXE); só lê as etiquetas conhecidas, com limites de tamanho.

export const OFX_MAX_BYTES = 5 * 1024 * 1024;
const MAX_TRANSACOES = 5000;

export type TransacaoOfx = {
  fitid: string;
  data: string; // AAAA-MM-DD
  valor: number; // positivo = crédito, negativo = débito
  tipo: string;
  descricao: string;
  documento: string;
};

const limpar = (v: string, max: number) =>
  String(v ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

/** Valor de uma etiqueta dentro de um bloco (funciona com e sem a etiqueta de fechamento, como no OFX 1.x). */
function campo(bloco: string, nome: string) {
  const m = bloco.match(new RegExp(`<${nome}>([^<\\r\\n]*)`, "i"));
  return m ? m[1].trim() : "";
}

function dataOfx(v: string) {
  const m = String(v).match(/^(\d{4})(\d{2})(\d{2})/);
  if (!m) return "";
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  return Number.isNaN(Date.parse(iso)) ? "" : iso;
}

function valorOfx(v: string) {
  // OFX usa ponto; alguns bancos brasileiros mandam vírgula
  const t = String(v).trim().replace(/\s/g, "");
  const normal = /,\d{1,2}$/.test(t) ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  if (!/^[-+]?\d+(\.\d+)?$/.test(normal)) return NaN;
  return Math.round(Number(normal) * 100) / 100;
}

export function lerOfx(nomeArquivo: string, conteudo: string) {
  if (!/\.ofx$/i.test(String(nomeArquivo ?? "").trim()))
    throw new Error("Envie um arquivo com extensão .ofx.");
  const texto = String(conteudo ?? "");
  if (Buffer.byteLength(texto, "utf8") > OFX_MAX_BYTES) throw new Error("O arquivo passa de 5 MB.");
  if (!/<OFX>/i.test(texto)) throw new Error("Esse arquivo não parece um extrato OFX.");
  if (/<!DOCTYPE|<!ENTITY|<!\[CDATA\[|<\?xml-stylesheet/i.test(texto))
    throw new Error("Extrato com DOCTYPE/ENTITY não é aceito.");
  const corpo = texto.slice(texto.search(/<OFX>/i));
  const banco = limpar(campo(corpo, "BANKID") || campo(corpo, "ORG"), 40);
  const conta = limpar(campo(corpo, "ACCTID"), 40);
  const inicio = dataOfx(campo(corpo, "DTSTART"));
  const fim = dataOfx(campo(corpo, "DTEND"));
  // cada transação: de <STMTTRN> até </STMTTRN> ou até a próxima <STMTTRN>/</BANKTRANLIST>
  const blocos = corpo.split(/<STMTTRN>/i).slice(1);
  if (blocos.length > MAX_TRANSACOES) throw new Error(`O extrato tem mais de ${MAX_TRANSACOES} lançamentos.`);
  const vistos = new Set<string>();
  const transacoes: TransacaoOfx[] = [];
  const recusadas: string[] = [];
  for (const [i, bruto] of blocos.entries()) {
    const bloco = bruto.split(/<\/STMTTRN>|<\/BANKTRANLIST>/i)[0];
    const fitid = limpar(campo(bloco, "FITID"), 80);
    const data = dataOfx(campo(bloco, "DTPOSTED"));
    const valor = valorOfx(campo(bloco, "TRNAMT"));
    if (!fitid || !data || !Number.isFinite(valor) || valor === 0) {
      recusadas.push(`Lançamento ${i + 1}: sem FITID, data ou valor válido.`);
      continue;
    }
    if (vistos.has(fitid)) continue; // repetido no mesmo arquivo
    vistos.add(fitid);
    transacoes.push({
      fitid,
      data,
      valor,
      tipo: limpar(campo(bloco, "TRNTYPE"), 20).toUpperCase(),
      descricao: limpar(
        campo(bloco, "MEMO") || campo(bloco, "NAME") || campo(bloco, "PAYEE"),
        140,
      ).toUpperCase(),
      documento: limpar(campo(bloco, "CHECKNUM") || campo(bloco, "REFNUM"), 30),
    });
  }
  if (!transacoes.length) throw new Error("Nenhum lançamento válido no extrato.");
  return { banco, conta, inicio, fim, transacoes, recusadas };
}
