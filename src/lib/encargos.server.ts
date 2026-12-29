// rev.81: multa e juros por atraso conforme a lei.
// - Cliente CPF (consumidor): multa de mora até 2% (CDC, art. 52, § 1º); juros combinados até o dobro da taxa legal.
// - Cliente CNPJ: o que estiver no contrato/pedido (a Lei de Usura não se aplica entre pessoas jurídicas).
// - Sem taxa combinada: taxa legal (Código Civil, art. 406, com a Lei 14.905/2024): Selic menos IPCA, nunca negativa,
//   divulgada pelo Banco Central todo mês (Resolução CMN 5.171/2024), juros simples pro rata die.
import https from "node:https";

export type Modo = "legal" | "fixo" | "nenhum";
export type ConfigEncargos = {
  multaPf: number;
  jurosPfModo: Modo;
  jurosPf: number;
  multaPj: number;
  jurosPjModo: Modo;
  jurosPj: number;
  enviarBanco: boolean;
  taxaLegal: number | null;
  taxaLegalRef: string;
  taxaLegalOrigem: string;
  taxaLegalEm: string;
};

const r2 = (v: number) => Math.round(v * 100) / 100;
const fmt = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 4, maximumFractionDigits: 6 });
const modo = (v): Modo => (v === "fixo" || v === "nenhum" ? v : "legal");

export async function lerConfigEncargos(sql): Promise<ConfigEncargos> {
  const c = (await sql`select * from cd_config_encargos where id = 1`)[0] ?? {};
  return {
    multaPf: Number(c.multa_pf ?? 2),
    jurosPfModo: modo(c.juros_pf_modo ?? "legal"),
    jurosPf: Number(c.juros_pf ?? 0),
    multaPj: Number(c.multa_pj ?? 2),
    jurosPjModo: modo(c.juros_pj_modo ?? "fixo"),
    jurosPj: Number(c.juros_pj ?? 1),
    enviarBanco: c.enviar_banco !== false,
    taxaLegal: c.taxa_legal === null || c.taxa_legal === undefined ? null : Number(c.taxa_legal),
    taxaLegalRef: String(c.taxa_legal_ref ?? ""),
    taxaLegalOrigem: String(c.taxa_legal_origem ?? ""),
    taxaLegalEm: c.taxa_legal_em ? new Date(c.taxa_legal_em).toISOString() : "",
  };
}

export const mesAtual = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 7);

/** Regras da lei: devolve a lista de problemas (vazia = pode salvar). */
export function validarEncargos(c: ConfigEncargos) {
  const erros: string[] = [];
  if (c.multaPf > 2)
    erros.push("Para cliente CPF a multa por atraso não pode passar de 2% (CDC, art. 52, § 1º).");
  if (c.multaPf < 0 || c.multaPj < 0 || c.jurosPf < 0 || c.jurosPj < 0)
    erros.push("Multa e juros não podem ser negativos.");
  if (c.multaPj > 100) erros.push("A multa não pode passar do valor da dívida (Código Civil, art. 412).");
  if (c.jurosPfModo === "fixo" && c.taxaLegal !== null && c.jurosPf > 2 * c.taxaLegal + 1e-9)
    erros.push(
      `Para cliente CPF os juros combinados não podem passar do dobro da taxa legal do mês (2 × ${fmt(c.taxaLegal)}% = ${fmt(2 * c.taxaLegal)}% ao mês).`,
    );
  return erros;
}

export function avisosEncargos(c: ConfigEncargos) {
  const a: string[] = [];
  if ((c.jurosPfModo === "legal" || c.jurosPjModo === "legal") && c.taxaLegal === null)
    a.push(
      "A taxa legal do mês ainda não foi obtida: atualize pelo Banco Central ou digite o valor divulgado.",
    );
  else if (
    (c.jurosPfModo !== "nenhum" || c.jurosPjModo === "legal") &&
    c.taxaLegalRef &&
    c.taxaLegalRef !== mesAtual()
  )
    a.push(`A taxa legal guardada é de ${c.taxaLegalRef}. Atualize para o mês atual.`);
  if (c.jurosPfModo === "fixo" && c.taxaLegal === null)
    a.push("Sem a taxa legal do mês não dá para conferir o limite dos juros para CPF (dobro da taxa legal).");
  if (c.jurosPjModo === "fixo" || c.multaPj > 2)
    a.push("Para CNPJ, a multa e os juros precisam estar no contrato ou no pedido aceito pelo cliente.");
  return a;
}

/** Taxa ao mês (%) que vale para o documento do cliente. */
export function regraDo(c: ConfigEncargos, documento: string) {
  const pj = String(documento ?? "").replace(/[^0-9A-Za-z]/g, "").length === 14;
  const m = pj ? c.jurosPjModo : c.jurosPfModo;
  let juros = m === "nenhum" ? 0 : m === "legal" ? (c.taxaLegal ?? 0) : pj ? c.jurosPj : c.jurosPf;
  // mesmo com um valor antigo salvo, nunca passa do limite da lei para CPF
  if (!pj && m === "fixo" && c.taxaLegal !== null) juros = Math.min(juros, 2 * c.taxaLegal);
  return {
    tipo: pj ? "CNPJ" : "CPF",
    multaPct: pj ? c.multaPj : Math.min(2, c.multaPf),
    jurosMesPct: juros,
    modo: m,
  };
}

/** Multa (uma vez) e juros simples pro rata die sobre o saldo em atraso. */
export function calcularEncargos(
  c: ConfigEncargos,
  t: { saldo: number; vencimento: string; documento: string },
  dataPagamento: string,
) {
  const dias = Math.floor(
    (Date.parse(`${dataPagamento}T12:00:00Z`) - Date.parse(`${t.vencimento}T12:00:00Z`)) / 864e5,
  );
  const regra = regraDo(c, t.documento);
  if (!(dias > 0) || !(t.saldo > 0)) return { dias: Math.max(0, dias || 0), multa: 0, juros: 0, ...regra };
  const multa = r2((t.saldo * regra.multaPct) / 100);
  const juros = r2((t.saldo * regra.jurosMesPct * dias) / 3000);
  return { dias, multa, juros, ...regra };
}

// ---- taxa legal pelo Banco Central (SGS): Selic diária (série 11) e IPCA-15 (série 7478) do mês anterior ----
function getJson(url: string): Promise<any> {
  return new Promise((ok, falha) => {
    const req = https.get(url, { timeout: 15000, headers: { accept: "application/json" } }, (res) => {
      let b = "";
      res.on("data", (d) => {
        b += d;
        if (b.length > 2e6) req.destroy(new Error("resposta grande demais"));
      });
      res.on("end", () => {
        if (res.statusCode !== 200) return falha(new Error(`Banco Central respondeu HTTP ${res.statusCode}`));
        try {
          ok(JSON.parse(b));
        } catch {
          falha(new Error("Resposta inválida do Banco Central."));
        }
      });
    });
    req.on("timeout", () => req.destroy(new Error("O Banco Central não respondeu a tempo.")));
    req.on("error", (e: any) =>
      falha(new Error(`Não foi possível falar com o Banco Central (${e.code || e.message}).`)),
    );
  });
}

const br = (iso: string) => iso.split("-").reverse().join("/");

/** TLm = max[(Fator Selic do mês anterior / Fator IPCA-15 do mês anterior) − 1; 0] (Resolução CMN 5.171/2024). */
export async function buscarTaxaLegalBcb(ref = mesAtual()) {
  const [a, m] = ref.split("-").map(Number);
  const ini = new Date(Date.UTC(a, m - 2, 1));
  const fim = new Date(Date.UTC(a, m - 1, 0));
  const d = (x: Date) => x.toISOString().slice(0, 10);
  const base = "https://api.bcb.gov.br/dados/serie/bcdata.sgs";
  const selic = await getJson(
    `${base}.11/dados?formato=json&dataInicial=${br(d(ini))}&dataFinal=${br(d(fim))}`,
  );
  const ipca = await getJson(
    `${base}.7478/dados?formato=json&dataInicial=${br(d(ini))}&dataFinal=${br(d(fim))}`,
  );
  if (!Array.isArray(selic) || !selic.length)
    throw new Error("O Banco Central não devolveu a Selic do mês anterior.");
  if (!Array.isArray(ipca) || !ipca.length)
    throw new Error("O IPCA-15 do mês anterior ainda não foi divulgado.");
  // fator Selic com 8 casas, como o Banco Central divulga (confere com os comunicados de dez/2025 e mai/2026)
  const fatorSelic =
    Math.round(selic.reduce((f, x) => f * (1 + Number(String(x.valor).replace(",", ".")) / 100), 1) * 1e8) / 1e8;
  const fatorIpca = 1 + Number(String(ipca[ipca.length - 1].valor).replace(",", ".")) / 100;
  const tl = Math.max(fatorSelic / fatorIpca - 1, 0) * 100;
  if (!Number.isFinite(tl) || tl > 10)
    throw new Error("A taxa calculada saiu fora do esperado; digite o valor divulgado.");
  return Math.round(tl * 1e6) / 1e6;
}

/** Atualiza a taxa legal do mês, no máximo uma vez por dia; se o BC não responder, mantém a última. */
export async function garantirTaxaLegal(sql, forcar = false) {
  const c = await lerConfigEncargos(sql);
  const ref = mesAtual();
  const recente = c.taxaLegalEm && Date.now() - Date.parse(c.taxaLegalEm) < 864e5;
  if (!forcar && c.taxaLegalRef === ref && (c.taxaLegalOrigem === "manual" || c.taxaLegalOrigem === "bcb"))
    return c;
  if (!forcar && recente) return c;
  try {
    const tl = await buscarTaxaLegalBcb(ref);
    await sql`update cd_config_encargos set taxa_legal = ${tl}, taxa_legal_ref = ${ref}, taxa_legal_origem = 'bcb',
              taxa_legal_em = now() where id = 1`;
  } catch (err) {
    await sql`update cd_config_encargos set taxa_legal_em = now() where id = 1`;
    if (forcar) throw err;
  }
  return lerConfigEncargos(sql);
}
