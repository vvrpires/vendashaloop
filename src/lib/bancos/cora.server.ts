// rev.75: adaptador Banco Cora (Integração Direta). mTLS com o par certificado/chave que a Cora gera
// (um por ambiente) + token client_credentials só com o client_id. Documentação: developers.cora.com.br.
// Boleto registrado com QR Code Pix e Pix via POST /v2/invoices/ (valor em centavos, mínimo R$ 5,00).
// Cartão de crédito não existe na API da Cora (só pelo Link de Pagamento no app).
import { createHash } from "node:crypto";
import https from "node:https";
import { documentoValido } from "@/lib/documento";
import type { AdaptadorBancario, Ambiente, Credenciais, EventoWebhook } from "@/lib/bancos/tipos";

const BASE = {
  producao: "https://matls-clients.api.cora.com.br",
  homologacao: "https://matls-clients.api.stage.cora.com.br",
};

type Resposta = { status: number; corpo: any };

function chamar(
  c: Credenciais,
  ambiente: Ambiente,
  metodo: string,
  caminho: string,
  opcoes: { token?: string; form?: Record<string, string>; json?: unknown; idempotencia?: string } = {},
): Promise<Resposta> {
  const url = new URL(caminho, BASE[ambiente]);
  const corpo = opcoes.form
    ? new URLSearchParams(opcoes.form).toString()
    : opcoes.json !== undefined
      ? JSON.stringify(opcoes.json)
      : "";
  const headers: Record<string, string> = { accept: "application/json" };
  if (opcoes.form) headers["content-type"] = "application/x-www-form-urlencoded";
  if (opcoes.json !== undefined) headers["content-type"] = "application/json";
  if (corpo) headers["content-length"] = String(Buffer.byteLength(corpo));
  if (opcoes.token) headers.authorization = `Bearer ${opcoes.token}`;
  if (opcoes.idempotencia) headers["Idempotency-Key"] = opcoes.idempotencia;
  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      { method: metodo, headers, cert: c.certificado, key: c.chavePrivada, timeout: 20000 },
      (res) => {
        const partes: Buffer[] = [];
        let total = 0;
        res.on("data", (d) => {
          total += d.length;
          if (total > 2e6) req.destroy(new Error("Resposta grande demais do banco."));
          else partes.push(d);
        });
        res.on("end", () => {
          const texto = Buffer.concat(partes).toString("utf8");
          let json: any = null;
          try {
            json = texto ? JSON.parse(texto) : null;
          } catch {
            json = { message: texto.slice(0, 200) };
          }
          resolve({ status: res.statusCode ?? 0, corpo: json });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("A Cora não respondeu a tempo.")));
    req.on("error", (e: any) => {
      const codigo = e?.code ? ` (${e.code})` : "";
      reject(
        new Error(
          /key|cert|PEM|asn1/i.test(String(e?.message))
            ? "Certificado ou chave inválidos. Confira os arquivos da Integração Direta da Cora."
            : `Não foi possível falar com a Cora${codigo}.`,
        ),
      );
    });
    if (corpo) req.write(corpo);
    req.end();
  });
}

function motivo(r: Resposta) {
  const b = r.corpo ?? {};
  const erros = Array.isArray(b.errors) ? b.errors.map((e) => e.message || e.code).join("; ") : "";
  return String(b.message || b.error_description || b.error || erros || `HTTP ${r.status}`).slice(0, 240);
}

async function token(c: Credenciais, ambiente: Ambiente) {
  if (!c.clientId || !c.certificado || !c.chavePrivada)
    throw new Error("Preencha Client ID, certificado e chave.");
  const r = await chamar(c, ambiente, "POST", "/token", {
    form: { grant_type: "client_credentials", client_id: c.clientId },
  });
  if (r.status !== 200 || !r.corpo?.access_token)
    throw new Error(
      r.status === 401 || r.status === 400
        ? "A Cora recusou o Client ID ou o certificado (confira se são do mesmo ambiente)."
        : `A Cora recusou a autenticação: ${motivo(r)}`,
    );
  return String(r.corpo.access_token);
}

// mesma cobrança = mesma chave: reenviar não cria um segundo boleto na Cora
function chaveIdempotencia(partes: string) {
  const h = createHash("sha256").update(`haloop:${partes}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const so = (v) => String(v ?? "").replace(/\D/g, "");
const centavos = (v) => Math.round(Number(v) * 100);

function cliente(p) {
  const doc = so(p.documento);
  const base: any = {
    name: String(p.nome || "").slice(0, 255),
    document: { identity: doc, type: doc.length === 14 ? "CNPJ" : "CPF" },
  };
  if (p.email) base.email = String(p.email).slice(0, 255);
  // endereço é opcional, mas se for enviado precisa estar completo
  if (p.endereco && p.numero && p.bairro && p.cidade && p.uf && so(p.cep).length === 8)
    base.address = {
      street: p.endereco,
      number: p.numero,
      district: p.bairro,
      city: p.cidade,
      state: p.uf,
      zip_code: so(p.cep),
    };
  return base;
}

// rev.80: o boleto é registrado na CIP (câmara dos bancos), que recusa CPF/CNPJ inválido e endereço incompleto,
// inclusive no ambiente de teste da Cora
function conferirPagador(p, boleto: boolean) {
  const doc = so(p.documento);
  if (doc.length !== 11 && doc.length !== 14)
    throw new Error("O cliente precisa de CPF ou CNPJ no cadastro.");
  if (!documentoValido(doc))
    throw new Error(
      `O ${doc.length === 14 ? "CNPJ" : "CPF"} do cliente (${doc}) é inválido. Corrija no cadastro.`,
    );
  if (String(p.nome || "").trim().length < 3)
    throw new Error("O cliente precisa de nome com 3 letras ou mais.");
  if (!boleto) return;
  const falta = [
    !String(p.endereco || "").trim() && "rua",
    !String(p.numero || "").trim() && "número",
    !String(p.bairro || "").trim() && "bairro",
    !String(p.cidade || "").trim() && "cidade",
    !/^[A-Z]{2}$/i.test(String(p.uf || "").trim()) && "UF",
    so(p.cep).length !== 8 && "CEP",
  ].filter(Boolean);
  if (falta.length)
    throw new Error(
      `Para boleto na Cora o endereço do cliente precisa estar completo. Falta no cadastro: ${falta.join(", ")}.`,
    );
}

const CIP = /not registered in CIP/i;

async function emitir(c, ambiente, d, formas) {
  const valor = centavos(d.valor);
  if (valor < 500) throw new Error("A Cora só emite cobrança a partir de R$ 5,00.");
  conferirPagador(d.pagador, formas.includes("BANK_SLIP"));
  const t = await token(c, ambiente);
  const base = `${d.seuNumero}:${valor}:${d.vencimento}:${formas.join(",")}`;
  const corpo = {
    code: String(d.seuNumero || "").slice(0, 64),
    customer: cliente(d.pagador),
    services: [{ name: String(d.descricao || "COBRANCA").slice(0, 255), amount: valor }],
    payment_terms: {
      due_date: d.vencimento,
      // rev.81: multa (%) e juros (% ao mês; a Cora aceita até 1% ao mês) por atraso, cobrados pelo banco
      ...(d.encargos?.multaPct > 0
        ? { fine: { rate: Number(Math.min(2, d.encargos.multaPct).toFixed(2)) } }
        : {}),
      ...(d.encargos?.jurosMesPct > 0
        ? { interest: { rate: Number(Math.min(1, d.encargos.jurosMesPct).toFixed(2)) } }
        : {}),
    },
    payment_forms: formas,
  };
  // A recusa "not registered in CIP" também acontece por instabilidade da Cora (intermitente): tenta de novo
  // até 2 vezes, com chave nova (a recusa não cria cobrança, então não há boleto em dobro).
  let r = await chamar(c, ambiente, "POST", "/v2/invoices/", {
    token: t,
    idempotencia: chaveIdempotencia(base),
    json: corpo,
  });
  for (let tentativa = 2; tentativa <= 3 && r.status >= 400 && CIP.test(motivo(r)); tentativa += 1) {
    await new Promise((ok) => setTimeout(ok, 2000 * (tentativa - 1)));
    r = await chamar(c, ambiente, "POST", "/v2/invoices/", {
      token: t,
      idempotencia: chaveIdempotencia(`${base}:tentativa-${tentativa}`),
      json: corpo,
    });
  }
  if (r.status !== 200 && r.status !== 201) {
    if (CIP.test(motivo(r)))
      throw new Error(
        `A Cora não conseguiu registrar a cobrança${formas.includes("BANK_SLIP") ? " (boleto)" : " (Pix)"} na CIP (a câmara dos bancos), mesmo tentando 3 vezes. O CPF/CNPJ e o endereço do cliente passaram na conferência; isso costuma ser instabilidade da Cora. Tente de novo em alguns minutos. Se continuar, abra um chamado na Cora com o horário da tentativa.`,
      );
    throw new Error(`A Cora recusou a cobrança: ${motivo(r)}`);
  }
  const id = String(r.corpo?.id ?? "");
  if (!id) throw new Error("A Cora não devolveu o id da cobrança.");
  return {
    externoId: id,
    linhaDigitavel: String(r.corpo?.payment_options?.bank_slip?.digitable ?? ""),
    pixCopiaECola: String(r.corpo?.pix?.emv ?? ""),
    situacao: String(r.corpo?.status ?? "OPEN"),
  };
}

const hoje = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

export const cora: AdaptadorBancario = {
  async testarConexao(c, ambiente) {
    const t = await token(c, ambiente);
    const r = await chamar(c, ambiente, "GET", "/endpoints/", { token: t });
    if (r.status !== 200)
      return { ok: false, mensagem: `Autenticou, mas a consulta foi recusada: ${motivo(r)}` };
    const n = Array.isArray(r.corpo)
      ? r.corpo.length
      : Array.isArray(r.corpo?.items)
        ? r.corpo.items.length
        : 0;
    return {
      ok: true,
      mensagem: `Conectado à Cora (${ambiente === "producao" ? "produção" : "ambiente de teste"}). ${n} aviso(s) de webhook cadastrado(s).`,
    };
  },

  gerarBoleto(c, ambiente, d) {
    return emitir(c, ambiente, d, ["BANK_SLIP", "PIX"]);
  },

  gerarPix(c, ambiente, d) {
    return emitir(c, ambiente, { ...d, seuNumero: d.seuNumero || "PIX", vencimento: hoje() }, ["PIX"]);
  },

  async registrarWebhook(c, ambiente, url) {
    if (!/^https:\/\//.test(url))
      return { ok: false, mensagem: "A Cora só aceita webhook em endereço HTTPS público." };
    const t = await token(c, ambiente);
    for (const trigger of ["paid", "canceled"]) {
      const r = await chamar(c, ambiente, "POST", "/endpoints/", {
        token: t,
        idempotencia: chaveIdempotencia(`endpoint:${url}:${trigger}`),
        json: { url, resource: "invoice", trigger },
      });
      if (r.status !== 200 && r.status !== 201)
        return { ok: false, mensagem: `A Cora recusou o webhook (${trigger}): ${motivo(r)}` };
    }
    return { ok: true, mensagem: "Avisos de boleto pago e cancelado registrados na Cora." };
  },

  // O aviso da Cora pode vir sem corpo: o id da cobrança chega no cabeçalho webhook-resource-id (ou no corpo).
  // O status de verdade é sempre consultado na API (confirmarCobranca) antes de qualquer baixa.
  processarWebhook(corpo, cabecalhos = {}) {
    const b: any = corpo && typeof corpo === "object" ? corpo : {};
    const id = String(
      cabecalhos["webhook-resource-id"] || b.id || b.resource?.id || b.invoice?.id || "",
    ).slice(0, 80);
    if (!id) return [];
    return [{ eventoId: "", externoId: id, situacao: "outro", valor: 0, data: "" }] as EventoWebhook[];
  },

  async confirmarCobranca(c, ambiente, externoId) {
    const t = await token(c, ambiente);
    const r = await chamar(c, ambiente, "GET", `/v2/invoices/${encodeURIComponent(externoId)}`, { token: t });
    if (r.status === 404) return null;
    if (r.status !== 200) throw new Error(`A Cora recusou a consulta: ${motivo(r)}`);
    const status = String(r.corpo?.status ?? "").toUpperCase();
    const pagos = Array.isArray(r.corpo?.payments) ? r.corpo.payments : [];
    const data = String(pagos.at(-1)?.finalized_at ?? "").slice(0, 10);
    return {
      situacao: status === "PAID" ? "pago" : status === "CANCELLED" ? "cancelado" : "outro",
      valor: Number(r.corpo?.total_paid ?? 0) / 100,
      data: /^\d{4}-\d{2}-\d{2}$/.test(data) ? data : "",
      status,
    };
  },
};
