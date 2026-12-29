// rev.71: adaptador Banco Inter (API Inter Empresas). OAuth client_credentials + mTLS (.crt/.key).
// Erros devolvem só o motivo do banco; nunca incluem credenciais.
import https from "node:https";
import type { AdaptadorBancario, Ambiente, Credenciais, EventoWebhook } from "@/lib/bancos/tipos";

const BASE = {
  producao: "https://cdpj.partners.bancointer.com.br",
  homologacao: "https://cdpj-sandbox.partners.uatinter.co",
};
const ESCOPOS =
  "extrato.read boleto-cobranca.read boleto-cobranca.write cob.read cob.write pix.read webhook.read webhook.write";

type Resposta = { status: number; corpo: any };

function chamar(
  c: Credenciais,
  ambiente: Ambiente,
  metodo: string,
  caminho: string,
  opcoes: { token?: string; form?: Record<string, string>; json?: unknown } = {},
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
  if (opcoes.token && c.contaCorrente) headers["x-conta-corrente"] = c.contaCorrente;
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
            json = { mensagem: texto.slice(0, 200) };
          }
          resolve({ status: res.statusCode ?? 0, corpo: json });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("O banco não respondeu a tempo.")));
    req.on("error", (e: any) => {
      const codigo = e?.code ? ` (${e.code})` : "";
      reject(
        new Error(
          /key|cert|PEM|asn1/i.test(String(e?.message))
            ? "Certificado ou chave inválidos. Confira os arquivos .crt e .key."
            : `Não foi possível falar com o Banco Inter${codigo}.`,
        ),
      );
    });
    if (corpo) req.write(corpo);
    req.end();
  });
}

function motivo(r: Resposta) {
  const b = r.corpo ?? {};
  const det = Array.isArray(b.violacoes) ? b.violacoes.map((v) => v.razao || v.propriedade).join("; ") : "";
  return String(b.detail || b.title || b.message || b.mensagem || det || `HTTP ${r.status}`).slice(0, 240);
}

async function token(c: Credenciais, ambiente: Ambiente) {
  if (!c.clientId || !c.clientSecret || !c.certificado || !c.chavePrivada)
    throw new Error("Preencha Client ID, Client Secret, certificado e chave.");
  const r = await chamar(c, ambiente, "POST", "/oauth/v2/token", {
    form: {
      client_id: c.clientId,
      client_secret: c.clientSecret,
      grant_type: "client_credentials",
      scope: ESCOPOS,
    },
  });
  if (r.status !== 200 || !r.corpo?.access_token)
    throw new Error(
      r.status === 401 || r.status === 400
        ? "O Inter recusou as credenciais (Client ID/Secret ou escopos da aplicação)."
        : `O Inter recusou a autenticação: ${motivo(r)}`,
    );
  return String(r.corpo.access_token);
}

const so = (v) => String(v ?? "").replace(/\D/g, "");
const reais = (n) => Math.round(Number(n) * 100) / 100;

export const inter: AdaptadorBancario = {
  async testarConexao(c, ambiente) {
    const t = await token(c, ambiente);
    const r = await chamar(c, ambiente, "GET", "/banking/v2/saldo", { token: t });
    if (r.status !== 200)
      return { ok: false, mensagem: `Autenticou, mas o saldo foi recusado: ${motivo(r)}` };
    const disp = Number(r.corpo?.disponivel ?? 0).toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
    });
    return {
      ok: true,
      mensagem: `Conectado ao Banco Inter (${ambiente === "producao" ? "produção" : "sandbox"}). Saldo disponível: ${disp}.`,
    };
  },

  async gerarBoleto(c, ambiente, d) {
    const t = await token(c, ambiente);
    const doc = so(d.pagador.documento);
    const r = await chamar(c, ambiente, "POST", "/cobranca/v3/cobrancas", {
      token: t,
      json: {
        seuNumero: d.seuNumero.slice(0, 15),
        valorNominal: reais(d.valor),
        dataVencimento: d.vencimento,
        numDiasAgenda: 60,
        pagador: {
          cpfCnpj: doc,
          tipoPessoa: doc.length === 14 ? "JURIDICA" : "FISICA",
          nome: d.pagador.nome.slice(0, 100),
          endereco: d.pagador.endereco.slice(0, 100),
          numero: d.pagador.numero.slice(0, 10),
          bairro: d.pagador.bairro.slice(0, 60),
          cidade: d.pagador.cidade.slice(0, 60),
          uf: d.pagador.uf.slice(0, 2),
          cep: so(d.pagador.cep),
          email: d.pagador.email.slice(0, 50),
          telefone: so(d.pagador.telefone).slice(-9),
          ddd: so(d.pagador.telefone).slice(-11, -9),
        },
        // rev.81: multa e juros por atraso cobrados pelo próprio banco
        ...(d.encargos?.multaPct > 0
          ? { multa: { codigo: "PERCENTUAL", taxa: Number(d.encargos.multaPct.toFixed(2)) } }
          : {}),
        ...(d.encargos?.jurosMesPct > 0
          ? { mora: { codigo: "TAXAMENSAL", taxa: Number(d.encargos.jurosMesPct.toFixed(2)) } }
          : {}),
      },
    });
    if (r.status !== 200 && r.status !== 201) throw new Error(`O Inter recusou o boleto: ${motivo(r)}`);
    const codigo = String(r.corpo?.codigoSolicitacao ?? "");
    if (!codigo) throw new Error("O Inter não devolveu o código da cobrança.");
    const det = await chamar(c, ambiente, "GET", `/cobranca/v3/cobrancas/${encodeURIComponent(codigo)}`, {
      token: t,
    });
    return {
      externoId: codigo,
      linhaDigitavel: String(det.corpo?.boleto?.linhaDigitavel ?? ""),
      pixCopiaECola: String(det.corpo?.pix?.pixCopiaECola ?? ""),
      situacao: String(det.corpo?.cobranca?.situacao ?? "EMITIDA"),
    };
  },

  async gerarPix(c, ambiente, d) {
    if (!c.chavePix) throw new Error("Cadastre a chave Pix na integração para gerar Pix imediato.");
    const t = await token(c, ambiente);
    const doc = so(d.pagador.documento);
    const devedor =
      doc.length === 14
        ? { cnpj: doc, nome: d.pagador.nome }
        : doc.length === 11
          ? { cpf: doc, nome: d.pagador.nome }
          : undefined;
    const r = await chamar(c, ambiente, "POST", "/pix/v2/cob", {
      token: t,
      json: {
        calendario: { expiracao: 86400 },
        ...(devedor ? { devedor } : {}),
        valor: { original: reais(d.valor).toFixed(2) },
        chave: c.chavePix,
        solicitacaoPagador: d.descricao.slice(0, 140),
      },
    });
    if (r.status !== 200 && r.status !== 201) throw new Error(`O Inter recusou o Pix: ${motivo(r)}`);
    return {
      externoId: String(r.corpo?.txid ?? ""),
      pixCopiaECola: String(r.corpo?.pixCopiaECola ?? ""),
      situacao: String(r.corpo?.status ?? "ATIVA"),
    };
  },

  async consultarExtrato(c, ambiente, de, ate) {
    const t = await token(c, ambiente);
    const r = await chamar(
      c,
      ambiente,
      "GET",
      `/banking/v2/extrato/completo?dataInicio=${de}&dataFim=${ate}`,
      { token: t },
    );
    if (r.status !== 200) throw new Error(`O Inter recusou o extrato: ${motivo(r)}`);
    return (r.corpo?.transacoes ?? []).map((x) => ({
      id: String(x.idTransacao ?? ""),
      data: String(x.dataTransacao ?? x.dataInclusao ?? "").slice(0, 10),
      valor: (x.tipoOperacao === "D" ? -1 : 1) * reais(x.valor),
      descricao: String(x.descricao || x.titulo || "").slice(0, 140),
    }));
  },

  async registrarWebhook(c, ambiente, url) {
    if (!/^https:\/\//.test(url))
      return { ok: false, mensagem: "O banco só aceita webhook em endereço HTTPS público." };
    const t = await token(c, ambiente);
    const r = await chamar(c, ambiente, "PUT", "/cobranca/v3/cobrancas/webhook", {
      token: t,
      json: { webhookUrl: url },
    });
    if (r.status !== 200 && r.status !== 204)
      return { ok: false, mensagem: `O Inter recusou o webhook: ${motivo(r)}` };
    return { ok: true, mensagem: "Webhook de cobrança registrado no Banco Inter." };
  },

  // Cobrança v3: lista de { codigoSolicitacao, situacao, dataHoraSituacao, valorTotalRecebido, ... }
  // Pix: { pix: [{ endToEndId, txid, valor, horario }] }
  processarWebhook(corpo) {
    const eventos: EventoWebhook[] = [];
    const lista = Array.isArray(corpo) ? corpo : [];
    for (const e of lista.slice(0, 500)) {
      const codigo = String(e?.codigoSolicitacao ?? "").slice(0, 80);
      const situacao = String(e?.situacao ?? "").toUpperCase();
      if (!codigo || !situacao) continue;
      eventos.push({
        eventoId: `cob:${codigo}:${situacao}`,
        externoId: codigo,
        situacao: ["RECEBIDO", "PAGO", "MARCADO_RECEBIDO"].includes(situacao)
          ? "pago"
          : ["CANCELADO", "EXPIRADO"].includes(situacao)
            ? "cancelado"
            : "outro",
        valor: reais(e?.valorTotalRecebido ?? e?.valorNominal ?? 0),
        data: String(e?.dataHoraSituacao ?? "").slice(0, 10),
      });
    }
    const pix = Array.isArray((corpo as any)?.pix) ? (corpo as any).pix : [];
    for (const p of pix.slice(0, 500)) {
      const e2e = String(p?.endToEndId ?? "").slice(0, 80);
      const txid = String(p?.txid ?? "").slice(0, 80);
      if (!e2e || !txid) continue;
      eventos.push({
        eventoId: `pix:${e2e}`,
        externoId: txid,
        situacao: "pago",
        valor: reais(p?.valor ?? 0),
        data: String(p?.horario ?? "").slice(0, 10),
      });
    }
    return eventos.filter((e) => e.valor >= 0 && (!e.data || /^\d{4}-\d{2}-\d{2}$/.test(e.data)));
  },
};
