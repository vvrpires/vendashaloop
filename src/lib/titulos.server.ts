// rev.68: regras dos títulos financeiros (Contas a Receber; Contas a Pagar entra na rev.69).
// Só no servidor. Todas as funções recebem o `sql` da transação em andamento.

const centavos = (v) => Math.round(Number(v) * 100);
const reais = (c) => Math.round(c) / 100;
const brl = (v) => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Soma meses mantendo o dia (31/01 + 1 mês = 28/02). */
export function somarMeses(iso: string, meses: number) {
  const [a, m, d] = iso.split("-").map(Number);
  const alvo = new Date(Date.UTC(a, m - 1 + meses, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(d, ultimo));
  return alvo.toISOString().slice(0, 10);
}

/** Divide o total em N parcelas; a diferença de centavos fica na primeira. */
export function dividir(total: number, n: number) {
  const t = centavos(total);
  const base = Math.floor(t / n);
  return Array.from({ length: n }, (_, i) => reais(i === 0 ? t - base * (n - 1) : base));
}

async function contaPadrao(sql) {
  return (await sql`select id from cd_contas_bancarias where padrao and ativo limit 1`)[0]?.id ?? null;
}
async function formaPorNome(sql, nome) {
  if (!nome) return null;
  return (
    (
      await sql`select id, conta_id, recebe_no_balcao, parcelamento, cobranca from cd_formas_pagamento where lower(nome) = ${String(nome).toLowerCase()}`
    )[0] ?? null
  );
}

/** Atualiza status/valor pago do orçamento a partir dos títulos (venda). */
export async function sincronizarPagamentoOrc(sql, orcamentoId) {
  if (!orcamentoId) return;
  const r = (
    await sql`
    select coalesce(sum(valor), 0) as valor, coalesce(sum(valor_recebido), 0) as recebido, count(*)::int as n
    from cd_contas_receber where orcamento_id = ${orcamentoId} and status <> 'cancelado'
  `
  )[0];
  if (!Number(r.n)) return;
  const valor = Number(r.valor);
  const recebido = Number(r.recebido);
  const status = recebido <= 0 ? "aberto" : recebido >= valor ? "pago" : "parcial";
  await sql`update cd_orcamentos set pag_status = ${status}, valor_pago = ${recebido} where id = ${orcamentoId}`;
}

/**
 * Gera/ajusta/cancela os títulos de uma venda.
 * - vendido=false: cancela os títulos em aberto; com recebimento lançado, recusa (estornar antes).
 * - vendido=true: cria as parcelas; se já existem iguais, não mexe; se mudou e nada foi recebido, refaz.
 * - venda nova marcada como "Pago"/"Parcial" no orçamento: dá baixa automática na conta da forma de pagamento.
 */
export async function sincronizarTitulosVenda(sql, orc, vendido: boolean, usuarioId) {
  const atuais = await sql`
    select id, parcela, total_parcelas, vencimento::text as vencimento, valor, valor_recebido, status,
           forma_pagamento_id, origem
    from cd_contas_receber where orcamento_id = ${orc.id} and status <> 'cancelado'
    order by parcela for update
  `;
  // título da migração (venda anterior ao Financeiro) marcado como pago não tem baixa para estornar
  const recebidos = atuais.filter((t) => Number(t.valor_recebido) > 0 && t.origem !== "migracao");
  if (!vendido) {
    if (!atuais.length) return;
    if (recebidos.length)
      throw new Error(
        "Esta venda já tem recebimentos lançados no Contas a Receber. Estorne as baixas antes de cancelar a venda.",
      );
    // rev.77: Pix/boleto em aberto da venda deixam de valer no sistema (aviso de pagamento posterior não dá baixa)
    await sql`
      update cd_cobrancas_bancarias set situacao = 'cancelada'
      where situacao not in ('paga', 'cancelada')
        and receber_id in (select id from cd_contas_receber where orcamento_id = ${orc.id} and status <> 'cancelado')`;
    await sql`
      update cd_contas_receber set status = 'cancelado', cancelado_em = now(), cancelado_por = ${String(usuarioId)},
        motivo_cancelamento = 'VENDA CANCELADA OU EXCLUIDA'
      where orcamento_id = ${orc.id} and status <> 'cancelado'
    `;
    return;
  }
  const total = Number(orc.total);
  if (!(total > 0)) {
    if (atuais.length && !recebidos.length)
      await sql`delete from cd_contas_receber where orcamento_id = ${orc.id} and status = 'aberto' and valor_recebido = 0`;
    return;
  }
  const forma0 = await formaPorNome(sql, orc.pagamento);
  // rev.73: boleto com prazo (10/15/20 dias) = parcela única vencendo na data da venda + o prazo
  const prazo = Number(orc.prazoDias) || 0;
  // rev.78: link de pagamento = um título só (o cliente parcela no cartão e a operadora paga a venda inteira)
  const viaLink = forma0?.cobranca === "link";
  const n = prazo || viaLink ? 1 : Math.min(24, Math.max(1, Number(orc.parcelas) || 1));
  const primeiro = prazo
    ? new Date(Date.parse(`${orc.data}T12:00:00Z`) + prazo * 864e5).toISOString().slice(0, 10)
    : orc.primeiroVencimento || (n > 1 ? somarMeses(orc.data, 1) : orc.data);
  // rev.77: só parcela a forma que permite (Cartão de Crédito, Boleto; Transferência só para empresa).
  // Checado só quando a venda muda (vendas antigas fora da regra continuam como estão).
  const ehEmpresa = String(orc.clienteDoc ?? "").replace(/\D/g, "").length === 14;
  const erroParcela =
    n > 1 && forma0?.parcelamento === "nao"
      ? `${orc.pagamento} não pode ser parcelado. Use À vista ou escolha Cartão de Crédito ou Boleto.`
      : n > 1 && forma0?.parcelamento === "cnpj" && !ehEmpresa
        ? `${orc.pagamento} parcelada só para cliente com CNPJ.`
        : "";
  const valores = dividir(total, n);
  const forma = forma0;
  const desejado = valores.map((v, i) => ({ parcela: i + 1, valor: v, vencimento: somarMeses(primeiro, i) }));
  const igual =
    atuais.length === n &&
    atuais.every(
      (t, i) =>
        Number(t.parcela) === desejado[i].parcela &&
        centavos(t.valor) === centavos(desejado[i].valor) &&
        String(t.vencimento).slice(0, 10) === desejado[i].vencimento &&
        (t.forma_pagamento_id ?? null) === (forma?.id ?? null),
    );
  if (igual) {
    // rev.76: o status de pagamento da venda vem sempre dos títulos (nunca do que a tela mandou)
    await sincronizarPagamentoOrc(sql, orc.id);
    return;
  }
  if (erroParcela) throw new Error(erroParcela);
  // rev.77: venda com Pix/boleto já emitido no banco não muda valor, parcelas ou forma
  if (atuais.length) {
    const emitida = (
      await sql`select 1 from cd_cobrancas_bancarias where receber_id = any(${atuais.map((t) => Number(t.id))}::int[])
                and situacao not in ('cancelada') limit 1`
    )[0];
    if (emitida)
      throw new Error(
        "Esta venda já tem Pix ou boleto emitido no banco. Para mudar total, parcelas, vencimentos ou forma, cancele a venda e faça outra.",
      );
  }
  // venda anterior ao Financeiro já quitada: o título antigo fica como está
  if (atuais.some((t) => t.origem === "migracao" && Number(t.valor_recebido) > 0)) return;
  if (recebidos.length) {
    throw new Error(
      "Esta venda já tem recebimentos lançados. Para mudar total, parcelas, vencimentos ou forma de pagamento, estorne as baixas no Contas a Receber.",
    );
  }
  const primeiraVez = !atuais.length;
  if (atuais.length)
    await sql`delete from cd_contas_receber where orcamento_id = ${orc.id} and status <> 'cancelado'`;

  // categoria pela composição: algum produto -> VENDAS DE PRODUTOS; só serviços -> PRESTACAO DE SERVICOS
  const itens = (Array.isArray(orc.itens) ? orc.itens : []).filter((i) => String(i.desc ?? "").trim());
  const ids = itens.map((i) => Number(i.produtoId)).filter(Boolean);
  const descs = itens.map((i) => String(i.desc).trim().toLowerCase());
  const temProduto = itens.length
    ? Boolean(
        (
          await sql`select 1 from cd_produtos where tipo = 'produto'
                      and (id = any(${ids}::int[]) or lower(trim(descricao)) = any(${descs}::text[])) limit 1`
        )[0],
      )
    : true;
  const categoria =
    (
      await sql`select id from cd_categorias_financeiras where tipo = 'receita'
                and nome = ${temProduto ? "VENDAS DE PRODUTOS" : "PRESTACAO DE SERVICOS"}`
    )[0]?.id ?? null;
  const doc = String(orc.clienteDoc ?? "").replace(/\D/g, "");
  const clienteId = doc
    ? ((
        await sql`select id from cd_clientes where regexp_replace(documento, '\\D', '', 'g') = ${doc} limit 1`
      )[0]?.id ?? null)
    : null;
  const criados = [];
  for (const p of desejado) {
    const r = await sql`
      insert into cd_contas_receber (orcamento_id, cliente_id, cliente_nome, cliente_doc, descricao, categoria_id,
        forma_pagamento_id, parcela, total_parcelas, emissao, vencimento, valor, origem, usuario_id)
      values (${orc.id}, ${clienteId}, ${orc.clienteNome || ""}, ${orc.clienteDoc || ""},
              ${`VENDA ${orc.numero}`}, ${categoria}, ${forma?.id ?? null}, ${p.parcela}, ${n}, ${orc.data},
              ${p.vencimento}, ${p.valor}, 'venda', ${String(usuarioId)})
      returning id, valor
    `;
    criados.push(r[0]);
  }
  // venda nova já paga no balcão (dinheiro, cartão na maquininha): baixa automática "a conferir".
  // rev.76: Pix, boleto e transferência só ficam pagos pelo aviso do banco ou pela baixa do Financeiro.
  const marcouPago = orc.pagStatus === "pago" || orc.pagStatus === "parcial";
  if (primeiraVez && marcouPago && !forma?.recebe_no_balcao) {
    const { quem, tem } = await import("@/lib/acesso.server");
    if (!tem(await quem(usuarioId), "contas_receber_baixar"))
      throw new Error(
        `Venda em ${orc.pagamento || "forma sem cadastro"} não pode ser salva como paga pelo vendedor: o pagamento é confirmado pelo aviso do banco ou pelo Financeiro. Salve como "Em aberto".`,
      );
  }
  if (primeiraVez && marcouPago) {
    let resta = centavos(orc.pagStatus === "pago" ? total : Math.min(total, Number(orc.valorPago) || 0));
    const contaId = forma?.conta_id ?? (await contaPadrao(sql));
    if (contaId && resta > 0)
      for (const t of criados) {
        if (resta <= 0) break;
        const parte = Math.min(resta, centavos(t.valor));
        await baixarTitulo(sql, "receber", {
          id: t.id,
          data: orc.data,
          valor: reais(parte),
          juros: 0,
          desconto: 0,
          contaId,
          formaId: forma?.id ?? null,
          usuarioId,
          origem: "venda",
        });
        resta -= parte;
      }
  }
  await sincronizarPagamentoOrc(sql, orc.id);
}

/**
 * Baixa (total ou parcial) de um título. valor = dinheiro que entrou/saiu da conta;
 * abatido = valor - juros + desconto (o que sai do saldo devedor do título).
 */
export async function baixarTitulo(sql, tipo: "receber" | "pagar", b) {
  // nomes de tabela/coluna nunca vêm de fora: só estes dois valores
  if (tipo !== "receber" && tipo !== "pagar") throw new Error("Tipo de título inválido.");
  const tabela = tipo === "receber" ? "cd_contas_receber" : "cd_contas_pagar";
  const campo = tipo === "receber" ? "valor_recebido" : "valor_pago";
  const t = (
    await sql.query(
      `select id, valor, ${campo} as quitado, status, descricao, ${tipo === "receber" ? "orcamento_id" : "null as orcamento_id"}
       from ${tabela} where id = $1 for update`,
      [b.id],
    )
  )[0];
  if (!t) throw new Error("Título não encontrado.");
  if (t.status === "cancelado") throw new Error("Título cancelado não pode receber baixa.");
  if (t.status === "pago") throw new Error("Este título já está quitado.");
  const conta = (
    await sql`select id, nome, tipo, ativo from cd_contas_bancarias where id = ${b.contaId} for update`
  )[0];
  if (!conta?.ativo) throw new Error("Escolha uma conta ativa.");
  const valor = centavos(b.valor);
  const juros = centavos(b.juros || 0);
  const multa = centavos(b.multa || 0); // rev.81
  const desconto = centavos(b.desconto || 0);
  if (valor <= 0) throw new Error("O valor da baixa precisa ser maior que zero.");
  if (juros < 0 || desconto < 0 || multa < 0)
    throw new Error("Multa, juros e desconto não podem ser negativos.");
  const abatido = valor - juros - multa + desconto;
  const saldo = centavos(t.valor) - centavos(t.quitado);
  if (abatido <= 0) throw new Error("A multa e os juros não podem ser maiores que o valor pago.");
  if (abatido > saldo)
    throw new Error(`O valor abate mais que o saldo do título (saldo: ${brl(reais(saldo))}).`);
  if (tipo === "pagar" && conta.tipo === "caixa") {
    const s = (
      await sql`
      select c.saldo_inicial + coalesce(sum(case when m.tipo = 'entrada' then m.valor else -m.valor end)
               filter (where m.cancelado_em is null), 0) as saldo
      from cd_contas_bancarias c left join cd_movimentos_financeiros m on m.conta_id = c.id
      where c.id = ${conta.id} group by c.id`
    )[0];
    if (centavos(s.saldo) < valor)
      throw new Error(`Saldo insuficiente no ${conta.nome} (saldo: ${brl(Number(s.saldo))}).`);
  }
  const mov = (
    await sql`
    insert into cd_movimentos_financeiros (conta_id, data, tipo, valor, origem, descricao, receber_id, pagar_id,
      fitid, evento_id, usuario_id)
    values (${conta.id}, ${b.data}, ${tipo === "receber" ? "entrada" : "saida"}, ${reais(valor)},
            ${b.origemMovimento || tipo}, ${t.descricao}, ${tipo === "receber" ? t.id : null},
            ${tipo === "pagar" ? t.id : null}, ${b.fitid ?? null}, ${b.eventoId ?? null}, ${String(b.usuarioId ?? "")})
    returning id
  `
  )[0];
  const baixa = (
    await sql`
    insert into cd_baixas_financeiras (receber_id, pagar_id, data, valor, juros, multa, desconto, motivo_desconto,
      abatido, conta_id, forma_pagamento_id, movimento_id, origem, usuario_id)
    values (${tipo === "receber" ? t.id : null}, ${tipo === "pagar" ? t.id : null}, ${b.data}, ${reais(valor)},
            ${reais(juros)}, ${reais(multa)}, ${reais(desconto)}, ${String(b.motivoDesconto ?? "").slice(0, 200)},
            ${reais(abatido)}, ${conta.id}, ${b.formaId ?? null}, ${mov.id},
            ${b.origem || "manual"}, ${String(b.usuarioId ?? "")})
    returning id
  `
  )[0];
  const quitado = centavos(t.quitado) + abatido;
  const status = quitado >= centavos(t.valor) ? "pago" : "parcial";
  await sql.query(`update ${tabela} set ${campo} = $1, status = $2 where id = $3`, [
    reais(quitado),
    status,
    t.id,
  ]);
  if (tipo === "receber" && t.orcamento_id) await sincronizarPagamentoOrc(sql, t.orcamento_id);
  return { baixaId: Number(baixa.id), status, saldo: reais(centavos(t.valor) - quitado) };
}

/** Estorna uma baixa: cancela o movimento e devolve o valor ao título. */
export async function estornarBaixa(sql, baixaId, usuarioId) {
  const b = (await sql`select * from cd_baixas_financeiras where id = ${baixaId} for update`)[0];
  if (!b) throw new Error("Baixa não encontrada.");
  if (b.estornada_em) throw new Error("Esta baixa já foi estornada.");
  const tipo = b.receber_id ? "receber" : "pagar";
  const tabela = tipo === "receber" ? "cd_contas_receber" : "cd_contas_pagar";
  const campo = tipo === "receber" ? "valor_recebido" : "valor_pago";
  const id = b.receber_id ?? b.pagar_id;
  const t = (
    await sql.query(
      `select id, valor, ${campo} as quitado, status, ${tipo === "receber" ? "orcamento_id" : "null as orcamento_id"}
       from ${tabela} where id = $1 for update`,
      [id],
    )
  )[0];
  if (t.status === "cancelado") throw new Error("O título desta baixa está cancelado.");
  await sql`update cd_baixas_financeiras set estornada_em = now(), estornada_por = ${String(usuarioId)} where id = ${baixaId}`;
  if (b.movimento_id)
    await sql`update cd_movimentos_financeiros set cancelado_em = now() where id = ${b.movimento_id}`;
  const quitado = Math.max(0, centavos(t.quitado) - centavos(b.abatido));
  const status = quitado <= 0 ? "aberto" : quitado >= centavos(t.valor) ? "pago" : "parcial";
  await sql.query(`update ${tabela} set ${campo} = $1, status = $2 where id = $3`, [
    reais(quitado),
    status,
    id,
  ]);
  if (tipo === "receber" && t.orcamento_id) await sincronizarPagamentoOrc(sql, t.orcamento_id);
  return { ok: true };
}
