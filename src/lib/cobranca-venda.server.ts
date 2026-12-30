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

// rev.83: o banco é o da integração ligada à conta da forma. Se a conta tem integração e ela está inativa ou não
// faz o que a forma pede, NÃO usa outro banco calado: diz o motivo. Só sem integração na conta é que vale a única
// integração ativa que faça isso.
const NOMES = { pix: "Pix", boleto: "boleto", link: "link de pagamento" };
export async function escolherIntegracao(sql, forma, recurso: "pix" | "boleto" | "link") {
  const todas =
    await sql`select id, nome, provedor, ambiente, ativo from cd_integracoes_bancarias order by id`;
  const serve = (i) => provedorPorId(i.provedor)?.recursos.includes(recurso);
  const oque = NOMES[recurso];
  if (forma?.integracao_id) {
    const i = todas.find((x) => Number(x.id) === Number(forma.integracao_id));
    if (i && !i.ativo)
      return {
        integ: null,
        motivo: `A integração ${i.nome}, ligada à conta ${forma.conta}, está inativa. Teste e ative em Gestão de TI › Integrações Bancárias.`,
      };
    if (i && !serve(i))
      return { integ: null, motivo: `A integração ${i.nome} (conta ${forma.conta}) não gera ${oque}.` };
    if (i) return { integ: i, motivo: "" };
  }
  const candidatas = todas.filter((i) => i.ativo && serve(i));
  if (candidatas.length === 1) return { integ: candidatas[0], motivo: "" };
  return {
    integ: null,
    motivo: candidatas.length
      ? `A conta ${forma?.conta || "da forma"} não tem integração bancária e há mais de um banco que gera ${oque}. Escolha o banco da conta em Contas e Caixas.`
      : `Nenhuma integração bancária ativa para ${oque}. Ligue a conta da forma ${forma?.nome ?? ""} a uma integração em Contas e Caixas.`,
  };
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
             b.vencimento::text as venc, i.nome as integracao, b.integracao_id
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
            integracaoId: Number(c.integracao_id),
            linhaDigitavel: String(c.linha_digitavel ?? ""),
            pixCopiaECola: pix,
            linkUrl: link,
            // Pix: o QR é o próprio Pix; link: o QR abre a página de pagamento na câmera do celular
            qr: pix || link ? await QRCode.toDataURL(pix || link, { margin: 1, width: 220 }) : "",
          }
        : null,
    });
  }
  const esc = GERAVEL.includes(tipo) ? await escolherIntegracao(sql, forma, tipo as "pix") : null;
  const integ = esc?.integ ?? null;
  return {
    numero: String(orc.numero),
    forma: String(orc.pagamento ?? ""),
    tipo,
    integracao: integ ? String(integ.nome) : "",
    integracaoId: integ ? Number(integ.id) : 0,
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
    aviso: esc && !integ ? esc.motivo : "",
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
    const { integ, motivo } = await escolherIntegracao(sql, forma, tipo as "pix");
    if (!integ) falhas.push(motivo);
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

/** rev.83: Pix aberto gerado num banco que não é mais o da forma: gera um Pix novo no banco atual.
 *  O Pix antigo deixa de aparecer (vence sozinho: Inter em 24 h, Cora no dia); se ainda assim for pago,
 *  o aviso do banco antigo dá baixa normalmente, porque o dinheiro entrou. Boleto não troca por aqui. */
export async function trocarPixDeBanco(sql, orcamentoId, receberId, userId) {
  const orc = (await sql`select id, pagamento, status from cd_orcamentos where id = ${orcamentoId}`)[0];
  if (!orc || orc.status !== "venda") throw new Error("Venda não encontrada.");
  const t = (
    await sql`select id, status from cd_contas_receber where id = ${receberId} and orcamento_id = ${orc.id}`
  )[0];
  if (!t || !["aberto", "parcial"].includes(String(t.status)))
    throw new Error("Esta parcela não está em aberto.");
  const forma = await dadosForma(sql, orc);
  if (forma?.cobranca !== "pix") throw new Error("A forma desta venda não gera Pix.");
  const { integ, motivo } = await escolherIntegracao(sql, forma, "pix");
  if (!integ) throw new Error(motivo);
  const antiga = (
    await sql`select b.id, b.tipo, b.integracao_id, i.nome from cd_cobrancas_bancarias b
              join cd_integracoes_bancarias i on i.id = b.integracao_id
              where b.receber_id = ${t.id} and b.situacao = 'emitida' order by b.id desc limit 1`
  )[0];
  if (!antiga) throw new Error("Não há Pix em aberto para trocar.");
  if (antiga.tipo !== "pix")
    throw new Error("Só o Pix troca de banco por aqui. Boleto: cancele no banco onde foi emitido.");
  if (Number(antiga.integracao_id) === Number(integ.id)) throw new Error(`O Pix já é da ${integ.nome}.`);
  await sql`update cd_cobrancas_bancarias set situacao = 'cancelada' where id = ${antiga.id} and situacao = 'emitida'`;
  const { cobrarTitulo } = await import("@/lib/integracoes.functions");
  try {
    await cobrarTitulo(sql, integ, t.id, "pix", userId);
  } catch (err) {
    // não conseguiu no banco novo: o Pix antigo volta a valer
    await sql`update cd_cobrancas_bancarias set situacao = 'emitida' where id = ${antiga.id} and situacao = 'cancelada'`;
    throw new Error(`Pix na ${integ.nome}: ${err instanceof Error ? err.message : "falhou"}`);
  }
  return cobrancaDaVenda(sql, orcamentoId);
}
