// rev.77: ao confirmar a venda, o sistema pede o pagamento conforme a forma escolhida no orçamento.
//  - Pix: QR Code / copia e cola gerado no banco (integração da conta da forma de pagamento)
//  - Boleto: um boleto (com Pix) por parcela em aberto
//  - Transferência: mostra os dados da conta que recebe
//  - Dinheiro / cartões: recebidos no balcão (nada a gerar)
// O valor, o cliente e as parcelas vêm sempre dos títulos da venda no servidor, nunca da tela.
import QRCode from "qrcode";
import { provedorPorId } from "@/lib/bancos/provedores";

type Tipo = "pix" | "boleto" | "transferencia" | "link" | "nenhuma";
const GERAVEL = ["pix", "boleto", "link"];

async function dadosForma(sql, orc) {
  const f = (
    await sql`
    select f.id, f.nome, f.cobranca, f.conta_id, c.nome as conta, c.banco, c.agencia, c.numero, c.integracao_id
    from cd_formas_pagamento f left join cd_contas_bancarias c on c.id = f.conta_id
    where lower(f.nome) = ${String(orc.pagamento ?? "").toLowerCase()}`
  )[0];
  return f ?? null;
}

async function integracaoPara(sql, forma, recurso: "pix" | "boleto" | "link") {
  const ativas =
    await sql`select id, nome, provedor, ambiente, ativo from cd_integracoes_bancarias where ativo`;
  const serve = (i) => provedorPorId(i.provedor)?.recursos.includes(recurso);
  const daConta = ativas.find((i) => Number(i.id) === Number(forma?.integracao_id) && serve(i));
  if (daConta) return daConta;
  // sem integração ligada à conta da forma: usa a única integração ativa que faça isso, se houver só uma
  const candidatas = ativas.filter(serve);
  return candidatas.length === 1 ? candidatas[0] : null;
}

/** Situação da cobrança da venda (o que mostrar ao vendedor), com QR Code pronto. */
export async function cobrancaDaVenda(sql, orcamentoId) {
  const orc = (
    await sql`select id, numero, pagamento, status, cliente_doc from cd_orcamentos where id = ${orcamentoId}`
  )[0];
  if (!orc) throw new Error("Venda não encontrada.");
  const forma = await dadosForma(sql, orc);
  const tipo: Tipo = (forma?.cobranca as Tipo) || "nenhuma";
  const titulos = await sql`
    select r.id, r.parcela, r.total_parcelas, r.valor, r.valor_recebido, r.vencimento::text as venc, r.status
    from cd_contas_receber r where r.orcamento_id = ${orc.id} and r.status <> 'cancelado' order by r.parcela`;
  const cobr = titulos.length
    ? await sql`
      select distinct on (b.receber_id) b.receber_id, b.tipo, b.situacao, b.linha_digitavel, b.pix_copia_cola, b.link_url,
             b.vencimento::text as venc, i.nome as integracao
      from cd_cobrancas_bancarias b join cd_integracoes_bancarias i on i.id = b.integracao_id
      where b.receber_id = any(${titulos.map((t) => Number(t.id))}::int[]) and b.situacao <> 'cancelada'
      order by b.receber_id, b.id desc`
    : [];
  const lista = [];
  for (const t of titulos) {
    const c = cobr.find((x) => Number(x.receber_id) === Number(t.id));
    const pix = String(c?.pix_copia_cola ?? "");
    const link = String(c?.link_url ?? "");
    lista.push({
      id: Number(t.id),
      parcela: Number(t.parcela),
      totalParcelas: Number(t.total_parcelas),
      valor: Number(t.valor),
      saldo: Math.round((Number(t.valor) - Number(t.valor_recebido)) * 100) / 100,
      vencimento: String(t.venc),
      status: String(t.status),
      cobranca: c
        ? {
            tipo: String(c.tipo),
            situacao: String(c.situacao),
            integracao: String(c.integracao),
            linhaDigitavel: String(c.linha_digitavel ?? ""),
            pixCopiaECola: pix,
            linkUrl: link,
            // Pix: o QR é o próprio Pix; link: o QR abre a página de pagamento na câmera do celular
            qr: pix || link ? await QRCode.toDataURL(pix || link, { margin: 1, width: 220 }) : "",
          }
        : null,
    });
  }
  const integ = GERAVEL.includes(tipo) ? await integracaoPara(sql, forma, tipo as "pix") : null;
  return {
    numero: String(orc.numero),
    forma: String(orc.pagamento ?? ""),
    tipo,
    integracao: integ ? String(integ.nome) : "",
    conta:
      tipo === "transferencia" && forma
        ? {
            nome: String(forma.conta ?? ""),
            banco: String(forma.banco ?? ""),
            agencia: String(forma.agencia ?? ""),
            numero: String(forma.numero ?? ""),
          }
        : null,
    titulos: lista,
    pendentes: lista.filter((t) => ["aberto", "parcial"].includes(t.status) && !t.cobranca).length,
    aviso:
      GERAVEL.includes(tipo) && !integ
        ? `Nenhuma integração bancária ativa para ${tipo === "pix" ? "Pix" : tipo === "link" ? "link de pagamento" : "boleto"}. Ligue a conta da forma ${orc.pagamento} a uma integração em Contas e Caixas.`
        : "",
  };
}

/** Gera no banco as cobranças que faltam (Pix ou um boleto por parcela em aberto). Idempotente. */
export async function solicitarPagamentoVenda(sql, orcamentoId, userId) {
  const orc = (await sql`select id, pagamento, status from cd_orcamentos where id = ${orcamentoId}`)[0];
  if (!orc) throw new Error("Venda não encontrada.");
  if (orc.status !== "venda") throw new Error("Confirme a venda antes de pedir o pagamento.");
  const forma = await dadosForma(sql, orc);
  const tipo: Tipo = (forma?.cobranca as Tipo) || "nenhuma";
  const falhas = [];
  let gerados = 0;
  if (GERAVEL.includes(tipo)) {
    const integ = await integracaoPara(sql, forma, tipo as "pix");
    if (integ) {
      const { cobrarTitulo } = await import("@/lib/integracoes.functions");
      const titulos = await sql`
        select r.id, r.parcela from cd_contas_receber r
        where r.orcamento_id = ${orc.id} and r.status in ('aberto', 'parcial')
          and not exists (select 1 from cd_cobrancas_bancarias b where b.receber_id = r.id and b.situacao not in ('cancelada', 'paga'))
        order by r.parcela`;
      for (const t of titulos) {
        try {
          await cobrarTitulo(sql, integ, t.id, tipo, userId);
          gerados += 1;
        } catch (err) {
          // rev.81: diz o que foi tentado (Pix, boleto ou link) e em qual banco
          const oque = tipo === "pix" ? "Pix" : tipo === "link" ? "link de pagamento" : "boleto";
          falhas.push(
            `Parcela ${t.parcela} (${oque} na ${integ.nome}, forma ${orc.pagamento}): ${err instanceof Error ? err.message : "falhou"}`,
          );
          break; // o banco recusou: não insiste nas próximas
        }
      }
    }
  }
  return { gerados, falhas, ...(await cobrancaDaVenda(sql, orcamentoId)) };
}
