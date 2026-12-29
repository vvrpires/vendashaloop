// rev.78: adaptador InfinitePay (Checkout Integrado). Cria um link de pagamento por cobrança, em que o
// cliente escolhe Pix ou cartão de crédito em até 12x. API: POST /links e POST /payment_check em
// https://api.checkout.infinitepay.io. Identificação pela InfiniteTag (handle, sem o "$"); a chave de API
// (inchk_..., header X-Api-Key) é opcional.
// O aviso (webhook) da InfinitePay NÃO é assinado: todo aviso é conferido no /payment_check antes da baixa.
// Não há ambiente de teste na InfinitePay: o teste é um pagamento real a partir de R$ 1,00.
// Vendas na maquininha não passam por esta API (entram pelo Financeiro / conferência de caixa).
import https from "node:https";
import type { AdaptadorBancario, Credenciais, EventoWebhook } from "@/lib/bancos/tipos";

const BASE = "https://api.checkout.infinitepay.io";

function handleDe(c: Credenciais) {
  return String(c.handle ?? "")
    .trim()
    .replace(/^\$/, "");
}

function chamar(c: Credenciais, caminho: string, json: unknown): Promise<{ status: number; corpo: any }> {
  const corpo = JSON.stringify(json);
  const headers: Record<string, string> = {
    accept: "application/json",
    "content-type": "application/json",
    "content-length": String(Buffer.byteLength(corpo)),
  };
  if (c.apiKey) headers["X-Api-Key"] = String(c.apiKey);
  return new Promise((resolve, reject) => {
    const req = https.request(new URL(caminho, BASE), { method: "POST", headers, timeout: 20000 }, (res) => {
      const partes: Buffer[] = [];
      let total = 0;
      res.on("data", (d) => {
        total += d.length;
        if (total > 1e6) req.destroy(new Error("Resposta grande demais da InfinitePay."));
        else partes.push(d);
      });
      res.on("end", () => {
        const texto = Buffer.concat(partes).toString("utf8");
        let j: any = null;
        try {
          j = texto ? JSON.parse(texto) : null;
        } catch {
          j = { message: texto.slice(0, 200) };
        }
        resolve({ status: res.statusCode ?? 0, corpo: j });
      });
    });
    req.on("timeout", () => req.destroy(new Error("A InfinitePay não respondeu a tempo.")));
    req.on("error", (e: any) =>
      reject(new Error(`Não foi possível falar com a InfinitePay (${e.code || e.message}).`)),
    );
    req.end(corpo);
  });
}

function erroDe(r: { status: number; corpo: any }) {
  const txt = JSON.stringify(r.corpo ?? {});
  if (txt.includes("external_checkout_not_enabled"))
    return 'O Checkout Integrado está desligado na InfinitePay. Ligue "Habilitar checkout integrado" nas Configurações do Checkout.';
  if (r.status === 403) return "A chave de API e a InfiniteTag são de contas diferentes.";
  if (r.status === 404) return "InfiniteTag não encontrada na InfinitePay.";
  const m = r.corpo?.message || r.corpo?.error || r.corpo?.errors?.[0]?.message;
  return `A InfinitePay recusou (HTTP ${r.status})${m ? `: ${String(m).slice(0, 160)}` : "."}`;
}

// a documentação não fixa o nome do campo da URL na resposta: aceita os nomes usuais
function urlDoLink(j: any): string {
  for (const k of ["url", "link", "checkout_url", "payment_url", "link_url"]) {
    const v = j?.[k] ?? j?.data?.[k];
    if (typeof v === "string" && /^https:\/\//.test(v)) return v;
  }
  return "";
}

const texto = (v: unknown) => (v === undefined || v === null ? "" : String(v));

export const infinitepay: AdaptadorBancario = {
  async testarConexao(c) {
    const handle = handleDe(c);
    if (!/^[\w.-]{2,60}$/.test(handle)) return { ok: false, mensagem: "Informe a InfiniteTag (sem o $)." };
    // consulta inofensiva: um pedido que não existe volta "não pago", sem criar nada
    const r = await chamar(c, "/payment_check", {
      handle,
      order_nsu: "haloop-teste-conexao",
      transaction_nsu: "0",
      slug: "0",
    });
    if (r.status >= 200 && r.status < 300 && r.corpo && typeof r.corpo === "object")
      return {
        ok: true,
        mensagem: `InfinitePay respondeu para a InfiniteTag $${handle}. A InfinitePay não tem ambiente de teste: confira com um link real de R$ 1,00.`,
      };
    return { ok: false, mensagem: erroDe(r) };
  },

  async gerarLink(c, _ambiente, dados) {
    const handle = handleDe(c);
    const centavos = Math.round(dados.valor * 100);
    if (centavos < 100) throw new Error("A InfinitePay só cria link a partir de R$ 1,00.");
    // order_nsu único por link (um título pode ganhar link novo depois de cancelado)
    const orderNsu = `${dados.seuNumero}-${Date.now().toString(36)}`;
    const corpo: Record<string, unknown> = {
      handle,
      items: [{ description: dados.descricao.slice(0, 120), price: centavos, quantity: 1 }],
      order_nsu: orderNsu,
    };
    if (dados.webhookUrl) corpo.webhook_url = dados.webhookUrl;
    const r = await chamar(c, "/links", corpo);
    const url = urlDoLink(r.corpo);
    if (r.status < 200 || r.status >= 300 || !url) throw new Error(url ? erroDe(r) : erroDe(r));
    return { externoId: orderNsu, linkUrl: url, situacao: "emitida" };
  },

  processarWebhook(corpo) {
    const lista = Array.isArray(corpo) ? corpo : corpo ? [corpo] : [];
    const eventos: EventoWebhook[] = [];
    for (const e of lista.slice(0, 20) as any[]) {
      const orderNsu = texto(e?.order_nsu);
      const transacao = texto(e?.transaction_nsu);
      const slug = texto(e?.invoice_slug ?? e?.slug);
      if (!orderNsu || !transacao || !slug) continue;
      eventos.push({
        eventoId: `${orderNsu}:${transacao}`,
        externoId: orderNsu,
        situacao: "outro", // o que vale é a conferência no payment_check
        valor: 0,
        data: "",
        extra: { transaction_nsu: transacao, slug },
      });
    }
    return eventos;
  },

  async confirmarCobranca(c, _ambiente, externoId, evento, esperado) {
    const transacao = evento?.extra?.transaction_nsu;
    const slug = evento?.extra?.slug;
    if (!transacao || !slug) return null;
    const r = await chamar(c, "/payment_check", {
      handle: handleDe(c),
      order_nsu: externoId,
      transaction_nsu: transacao,
      slug,
    });
    if (r.status < 200 || r.status >= 300 || r.corpo?.success !== true) return null;
    const pago = r.corpo?.paid === true;
    // amount = valor do pedido (centavos); paid_amount pode incluir os juros do parcelamento do cliente
    // a documentação não fixa a unidade: confere com o valor da cobrança (centavos ou reais)
    const bruto = Number(r.corpo?.amount);
    const alvo = Number(esperado ?? 0);
    const valor = !Number.isFinite(bruto)
      ? 0
      : alvo > 0 && Math.round(bruto) === Math.round(alvo * 100)
        ? alvo
        : alvo > 0 && Math.abs(bruto - alvo) < 0.005
          ? alvo
          : bruto / 100;
    return {
      situacao: pago ? "pago" : "outro",
      valor: pago ? valor : 0,
      data: new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10),
      status: pago ? `pago:${transacao}` : "nao_pago",
    };
  },
};
