import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { emTransacao, getSql } from "@/lib/db";
import { caixaAlta } from "@/lib/mascaras";

// rev.67: Financeiro › Contas e Caixas (tl_contas_bancarias): contas, saldos pelo livro-caixa,
// transferências entre contas, formas de pagamento (conta padrão de cada uma) e categorias financeiras.
// Toda checagem de acesso responde 403 (acesso.server).

const TIPOS_CONTA = ["caixa", "corrente", "poupanca", "carteira"];
const clip = (v, max) =>
  String(v ?? "")
    .trim()
    .slice(0, max);
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) && !Number.isNaN(Date.parse(String(v)));

/** Valor em reais com 2 casas; recusa texto, infinito e (se pedido) zero/negativo. */
export function lerValor(v, { positivo = true, campo = "Valor" } = {}) {
  const t = String(v ?? "").trim();
  const n =
    typeof v === "number"
      ? v
      : /^-?\d+(\.\d+)?$/.test(t)
        ? Number(t)
        : /^-?[\d.]+(,\d+)?$/.test(t)
          ? Number(t.replace(/\./g, "").replace(",", "."))
          : NaN;
  if (!Number.isFinite(n)) throw new Error(`${campo} inválido.`);
  const r = Math.round(n * 100) / 100;
  if (positivo && r <= 0) throw new Error(`${campo} precisa ser maior que zero.`);
  if (Math.abs(r) > 999999999999) throw new Error(`${campo} grande demais.`);
  return r;
}

async function acesso(userId, chaves) {
  const { exigirPermissao } = await import("@/lib/acesso.server");
  return exigirPermissao(userId, chaves);
}

// saldo = saldo inicial + entradas - saídas (movimentos não cancelados)
const SQL_SALDOS = `
  select c.id, c.saldo_inicial + coalesce(sum(case when m.tipo = 'entrada' then m.valor else -m.valor end)
                                 filter (where m.cancelado_em is null), 0) as saldo
  from cd_contas_bancarias c left join cd_movimentos_financeiros m on m.conta_id = c.id
  group by c.id`;
async function saldos(sql) {
  const rows = await sql.query(SQL_SALDOS);
  return new Map(rows.map((r) => [Number(r.id), Number(r.saldo)]));
}

export const listContas = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const who = await acesso(context.userId, ["contas_bancarias"]);
    const { tem } = await import("@/lib/acesso.server");
    const sql = await getSql();
    const saldo = await saldos(sql);
    const contas = await sql`
      select c.*,
             (select count(*)::int from cd_movimentos_financeiros m where m.conta_id = c.id) as movimentos,
             (select coalesce(string_agg(f.nome, ', ' order by f.ordem), '') from cd_formas_pagamento f
                where f.conta_id = c.id and f.ativo) as formas,
             i.nome as integracao_nome, i.ativo as integracao_ativa
      from cd_contas_bancarias c
      left join cd_integracoes_bancarias i on i.id = c.integracao_id
      order by c.padrao desc, c.ativo desc, c.nome
    `;
    return {
      pode: {
        criar: tem(who, "contas_bancarias_criar"),
        editar: tem(who, "contas_bancarias_editar"),
        excluir: tem(who, "contas_bancarias_excluir"),
        transferir: tem(who, "contas_transferir"),
        config: tem(who, "financeiro_config"),
      },
      contas: contas.map((c) => ({
        id: Number(c.id),
        nome: String(c.nome),
        tipo: String(c.tipo),
        banco: String(c.banco ?? ""),
        agencia: String(c.agencia ?? ""),
        numero: String(c.numero ?? ""),
        saldoInicial: Number(c.saldo_inicial),
        dataReferencia: String(c.data_referencia).slice(0, 10),
        padrao: Boolean(c.padrao),
        ativo: Boolean(c.ativo),
        integracaoId: c.integracao_id ? Number(c.integracao_id) : null,
        integracao: c.integracao_nome
          ? `${c.integracao_nome}${c.integracao_ativa ? "" : " (inativa)"}`
          : "Manual / OFX",
        saldo: saldo.get(Number(c.id)) ?? 0,
        movimentos: Number(c.movimentos),
        formas: String(c.formas ?? ""),
      })),
    };
  });

export const saveConta = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const nome = caixaAlta(clip(row.nome, 60));
    if (nome.length < 2) throw new Error("Informe o nome da conta.");
    if (!TIPOS_CONTA.includes(row.tipo)) throw new Error("Tipo de conta inválido.");
    if (!dataValida(row.dataReferencia)) throw new Error("Data de referência inválida.");
    return {
      id: Number(row.id) || 0,
      nome,
      tipo: row.tipo,
      banco: caixaAlta(clip(row.banco, 60)),
      agencia: clip(row.agencia, 12).replace(/[^\d-xX]/g, ""),
      numero: clip(row.numero, 20).replace(/[^\d-xX]/g, ""),
      saldoInicial: lerValor(row.saldoInicial ?? 0, { positivo: false, campo: "Saldo inicial" }),
      dataReferencia: String(row.dataReferencia),
      padrao: row.padrao === true,
      ativo: row.ativo !== false,
      integracaoId: Number(row.integracaoId) || null,
    };
  })
  .handler(async ({ context, data }) => {
    await acesso(context.userId, data.id ? "contas_bancarias_editar" : "contas_bancarias_criar");
    // rev.71: o Financeiro só escolhe uma integração já configurada pela TI
    if (data.integracaoId) {
      const sql0 = await getSql();
      const i = (
        await sql0`select ativo, provedor from cd_integracoes_bancarias where id = ${data.integracaoId}`
      )[0];
      if (!i?.ativo) throw new Error("Escolha uma integração bancária ativa (configurada em Gestão de TI).");
      if (data.tipo === "caixa") throw new Error("Caixa físico não tem integração bancária.");
    }
    if (data.padrao && !data.ativo) throw new Error("A conta padrão precisa estar ativa.");
    return emTransacao(async (sql) => {
      const igual =
        await sql`select id from cd_contas_bancarias where lower(nome) = ${data.nome.toLowerCase()} and id <> ${data.id}`;
      if (igual[0]) throw new Error("Já existe uma conta com esse nome.");
      let id = data.id;
      if (id) {
        const atual = (await sql`select padrao from cd_contas_bancarias where id = ${id} for update`)[0];
        if (!atual) throw new Error("Conta não encontrada.");
        if (atual.padrao && !data.padrao) throw new Error("Marque outra conta como padrão antes.");
        if (data.padrao)
          await sql`update cd_contas_bancarias set padrao = false where padrao and id <> ${id}`;
        await sql`
          update cd_contas_bancarias set nome = ${data.nome}, tipo = ${data.tipo}, banco = ${data.banco},
            agencia = ${data.agencia}, numero = ${data.numero}, saldo_inicial = ${data.saldoInicial},
            data_referencia = ${data.dataReferencia}, padrao = ${data.padrao}, ativo = ${data.ativo},
            integracao_id = ${data.integracaoId}
          where id = ${id}
        `;
        if (!data.ativo) await sql`update cd_formas_pagamento set conta_id = null where conta_id = ${id}`;
      } else {
        const nenhuma = !(await sql`select 1 from cd_contas_bancarias where padrao`)[0];
        const padrao = data.padrao || nenhuma;
        if (padrao) await sql`update cd_contas_bancarias set padrao = false where padrao`;
        id = Number(
          (
            await sql`
            insert into cd_contas_bancarias (nome, tipo, banco, agencia, numero, saldo_inicial, data_referencia, padrao, ativo,
              integracao_id)
            values (${data.nome}, ${data.tipo}, ${data.banco}, ${data.agencia}, ${data.numero}, ${data.saldoInicial},
                    ${data.dataReferencia}, ${padrao}, ${data.ativo || padrao}, ${data.integracaoId})
            returning id
          `
          )[0].id,
        );
      }
      return { ok: true, id };
    });
  });

export const deleteConta = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({ id: Number(input?.id) || 0 }))
  .handler(async ({ context, data }) => {
    await acesso(context.userId, "contas_bancarias_excluir");
    return emTransacao(async (sql) => {
      const c = (await sql`select padrao from cd_contas_bancarias where id = ${data.id} for update`)[0];
      if (!c) throw new Error("Conta não encontrada.");
      if (c.padrao) throw new Error("A conta padrão não pode ser excluída.");
      const usada = (
        await sql`select count(*)::int as n from cd_movimentos_financeiros where conta_id = ${data.id}`
      )[0];
      if (Number(usada.n)) throw new Error("Essa conta já tem movimentos. Inative em vez de excluir.");
      await sql`update cd_formas_pagamento set conta_id = null where conta_id = ${data.id}`;
      await sql`delete from cd_contas_bancarias where id = ${data.id}`;
      return { ok: true };
    });
  });

// ---------- transferências ----------
export const listTransferencias = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await acesso(context.userId, ["contas_bancarias"]);
    const sql = await getSql();
    const rows = await sql`
      select t.*, o.nome as origem, d.nome as destino, coalesce(u.name, '') as usuario
      from cd_transferencias_bancarias t
      join cd_contas_bancarias o on o.id = t.origem_id
      join cd_contas_bancarias d on d.id = t.destino_id
      left join cd_usuarios u on u.user_id::text = t.usuario_id
      order by t.data desc, t.id desc limit 200
    `;
    return rows.map((t) => ({
      id: Number(t.id),
      origem: String(t.origem),
      destino: String(t.destino),
      valor: Number(t.valor),
      data: String(t.data).slice(0, 10),
      descricao: String(t.descricao ?? ""),
      usuario: String(t.usuario ?? ""),
      cancelada: Boolean(t.cancelada_em),
    }));
  });

export const transferir = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const origemId = Number(row.origemId) || 0;
    const destinoId = Number(row.destinoId) || 0;
    if (!origemId || !destinoId) throw new Error("Escolha a conta de origem e a de destino.");
    if (origemId === destinoId) throw new Error("A origem e o destino precisam ser contas diferentes.");
    if (!dataValida(row.data)) throw new Error("Data inválida.");
    return {
      origemId,
      destinoId,
      valor: lerValor(row.valor),
      data: String(row.data),
      descricao: caixaAlta(clip(row.descricao, 120)),
    };
  })
  .handler(async ({ context, data }) => {
    const who = await acesso(context.userId, "contas_transferir");
    return emTransacao(async (sql) => {
      // trava as duas contas na mesma ordem (evita impasse entre duas transferências simultâneas)
      const contas = await sql`
        select id, nome, tipo, ativo from cd_contas_bancarias
        where id in (${data.origemId}, ${data.destinoId}) order by id for update
      `;
      const origem = contas.find((c) => Number(c.id) === data.origemId);
      const destino = contas.find((c) => Number(c.id) === data.destinoId);
      if (!origem || !destino) throw new Error("Conta não encontrada.");
      if (!origem.ativo || !destino.ativo) throw new Error("As duas contas precisam estar ativas.");
      if (origem.tipo === "caixa") {
        const s = { saldo: (await saldos(sql)).get(data.origemId) ?? 0 };
        if (s.saldo < data.valor)
          throw new Error(
            `Saldo insuficiente no ${origem.nome} (saldo: ${Number(s.saldo).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}).`,
          );
      }
      const desc = data.descricao || `TRANSFERENCIA ${origem.nome} > ${destino.nome}`;
      const t = (
        await sql`
        insert into cd_transferencias_bancarias (origem_id, destino_id, valor, data, descricao, usuario_id)
        values (${data.origemId}, ${data.destinoId}, ${data.valor}, ${data.data}, ${desc}, ${who.userId})
        returning id
      `
      )[0];
      await sql`
        insert into cd_movimentos_financeiros (conta_id, data, tipo, valor, origem, descricao, transferencia_id, usuario_id)
        values (${data.origemId}, ${data.data}, 'saida', ${data.valor}, 'transferencia', ${desc}, ${t.id}, ${who.userId}),
               (${data.destinoId}, ${data.data}, 'entrada', ${data.valor}, 'transferencia', ${desc}, ${t.id}, ${who.userId})
      `;
      return { ok: true, id: Number(t.id) };
    });
  });

export const cancelarTransferencia = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({ id: Number(input?.id) || 0 }))
  .handler(async ({ context, data }) => {
    const who = await acesso(context.userId, "contas_transferir");
    return emTransacao(async (sql) => {
      const t = (
        await sql`select cancelada_em from cd_transferencias_bancarias where id = ${data.id} for update`
      )[0];
      if (!t) throw new Error("Transferência não encontrada.");
      if (t.cancelada_em) throw new Error("Essa transferência já foi cancelada.");
      await sql`update cd_transferencias_bancarias set cancelada_em = now(), cancelada_por = ${who.userId} where id = ${data.id}`;
      await sql`update cd_movimentos_financeiros set cancelado_em = now() where transferencia_id = ${data.id} and cancelado_em is null`;
      return { ok: true };
    });
  });

// ---------- formas de pagamento ----------
export const listFormasPagamento = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    // lista simples (sem contas) é usada também no orçamento
    const sql = await getSql();
    await (await import("@/lib/acesso.server")).quem(context.userId);
    const rows = await sql`
      select f.id, f.nome, f.conta_id, f.ativo, f.ordem, f.recebe_no_balcao, f.parcelamento, f.cobranca, coalesce(c.nome, '') as conta
      from cd_formas_pagamento f left join cd_contas_bancarias c on c.id = f.conta_id
      order by f.ordem, f.nome
    `;
    return rows.map((f) => ({
      id: Number(f.id),
      nome: String(f.nome),
      contaId: f.conta_id ? Number(f.conta_id) : null,
      conta: String(f.conta ?? ""),
      ativo: Boolean(f.ativo),
      recebeNoBalcao: Boolean(f.recebe_no_balcao),
      parcelamento: String(f.parcelamento ?? "nao"),
      cobranca: String(f.cobranca ?? "nenhuma"),
    }));
  });

export const saveFormasPagamento = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const lista = Array.isArray(input?.formas) ? input.formas.slice(0, 50) : [];
    const nova = clip(input?.nova, 40);
    return {
      formas: lista.map((f) => ({
        id: Number(f.id) || 0,
        contaId: f.contaId ? Number(f.contaId) : null,
        ativo: f.ativo !== false,
        recebeNoBalcao: f.recebeNoBalcao === true,
        parcelamento: ["nao", "sim", "cnpj"].includes(f.parcelamento) ? f.parcelamento : "nao",
        cobranca: ["pix", "boleto", "transferencia", "link", "nenhuma"].includes(f.cobranca)
          ? f.cobranca
          : "nenhuma",
      })),
      nova,
    };
  })
  .handler(async ({ context, data }) => {
    await acesso(context.userId, "financeiro_config");
    return emTransacao(async (sql) => {
      for (const f of data.formas) {
        if (f.contaId) {
          const c = (await sql`select ativo from cd_contas_bancarias where id = ${f.contaId}`)[0];
          if (!c?.ativo) throw new Error("Escolha uma conta ativa para cada forma de pagamento.");
        }
        await sql`update cd_formas_pagamento set conta_id = ${f.contaId}, ativo = ${f.ativo},
                    recebe_no_balcao = ${f.recebeNoBalcao}, parcelamento = ${f.parcelamento},
                    cobranca = ${f.cobranca} where id = ${f.id}`;
      }
      if (data.nova) {
        const igual =
          await sql`select 1 from cd_formas_pagamento where lower(nome) = ${data.nova.toLowerCase()}`;
        if (igual[0]) throw new Error("Essa forma de pagamento já existe.");
        await sql`
          insert into cd_formas_pagamento (nome, ordem, conta_id)
          values (${data.nova}, (select coalesce(max(ordem), 0) + 1 from cd_formas_pagamento),
                  (select id from cd_contas_bancarias where padrao limit 1))
        `;
      }
      return { ok: true };
    });
  });

// ---------- categorias ----------
export const listCategorias = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await acesso(context.userId, ["contas_bancarias", "financeiro_config"]);
    const sql = await getSql();
    const rows = await sql`select * from cd_categorias_financeiras order by tipo desc, nome`;
    return rows.map((c) => ({
      id: Number(c.id),
      nome: String(c.nome),
      tipo: String(c.tipo),
      padrao: Boolean(c.padrao),
      ativo: Boolean(c.ativo),
    }));
  });

export const saveCategoria = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const nome = caixaAlta(clip(row.nome, 60));
    if (nome.length < 2) throw new Error("Informe o nome da categoria.");
    if (!["receita", "despesa"].includes(row.tipo)) throw new Error("Escolha receita ou despesa.");
    return { id: Number(row.id) || 0, nome, tipo: row.tipo, ativo: row.ativo !== false };
  })
  .handler(async ({ context, data }) => {
    await acesso(context.userId, "financeiro_config");
    const sql = await getSql();
    const igual =
      await sql`select id from cd_categorias_financeiras where tipo = ${data.tipo} and lower(nome) = ${data.nome.toLowerCase()} and id <> ${data.id}`;
    if (igual[0]) throw new Error("Já existe uma categoria com esse nome.");
    if (data.id) {
      const atual = (await sql`select padrao from cd_categorias_financeiras where id = ${data.id}`)[0];
      if (!atual) throw new Error("Categoria não encontrada.");
      if (atual.padrao)
        await sql`update cd_categorias_financeiras set ativo = ${data.ativo} where id = ${data.id}`;
      else
        await sql`update cd_categorias_financeiras set nome = ${data.nome}, tipo = ${data.tipo}, ativo = ${data.ativo} where id = ${data.id}`;
    } else {
      await sql`insert into cd_categorias_financeiras (nome, tipo) values (${data.nome}, ${data.tipo})`;
    }
    return { ok: true };
  });

// ---------------------------------------------------------------------------
// rev.68: Contas a Receber (tl_contas_receber)
// ---------------------------------------------------------------------------
const hoje = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

export const listReceber = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    return {
      situacao: ["abertos", "atrasados", "pagos", "cancelados", "todos"].includes(row.situacao)
        ? row.situacao
        : "abertos",
      busca: clip(row.busca, 80).toLowerCase(),
      de: dataValida(row.de) ? String(row.de) : "",
      ate: dataValida(row.ate) ? String(row.ate) : "",
      categoriaId: Number(row.categoriaId) || 0,
      formaId: Number(row.formaId) || 0,
    };
  })
  .handler(async ({ context, data }) => {
    const who = await acesso(context.userId, "contas_receber");
    const { tem } = await import("@/lib/acesso.server");
    const sql = await getSql();
    const dia = hoje();
    const busca = `%${data.busca}%`;
    const rows = await sql`
      select r.*, r.vencimento::text as venc, r.emissao::text as emi, coalesce(c.nome, '') as categoria,
             coalesce(f.nome, '') as forma, coalesce(o.numero, '') as venda
      from cd_contas_receber r
      left join cd_categorias_financeiras c on c.id = r.categoria_id
      left join cd_formas_pagamento f on f.id = r.forma_pagamento_id
      left join cd_orcamentos o on o.id = r.orcamento_id
      where (${data.situacao} = 'todos'
             or (${data.situacao} = 'abertos' and r.status in ('aberto', 'parcial'))
             or (${data.situacao} = 'atrasados' and r.status in ('aberto', 'parcial') and r.vencimento < ${dia}::date)
             or (${data.situacao} = 'pagos' and r.status = 'pago')
             or (${data.situacao} = 'cancelados' and r.status = 'cancelado'))
        and (${data.busca} = '' or lower(r.cliente_nome || ' ' || r.cliente_doc || ' ' || r.descricao) like ${busca})
        and (${data.de} = '' or r.vencimento >= ${data.de || "1900-01-01"}::date)
        and (${data.ate} = '' or r.vencimento <= ${data.ate || "2999-12-31"}::date)
        and (${data.categoriaId} = 0 or r.categoria_id = ${data.categoriaId})
        and (${data.formaId} = 0 or r.forma_pagamento_id = ${data.formaId})
      order by case when r.status in ('aberto', 'parcial') then 0 else 1 end, r.vencimento, r.id
      limit 500
    `;
    const resumo = (
      await sql`
      select coalesce(sum(valor - valor_recebido) filter (where status in ('aberto', 'parcial')), 0) as a_receber,
             coalesce(sum(valor - valor_recebido) filter (where status in ('aberto', 'parcial') and vencimento < ${dia}::date), 0) as atraso,
             count(*) filter (where status in ('aberto', 'parcial') and vencimento < ${dia}::date)::int as qtd_atraso
      from cd_contas_receber`
    )[0];
    const mes = dia.slice(0, 7) + "-01";
    const recebido = (
      await sql`select coalesce(sum(valor), 0) as v from cd_baixas_financeiras
                where receber_id is not null and estornada_em is null and data >= ${mes}::date`
    )[0];
    return {
      hoje: dia,
      pode: {
        criar: tem(who, "contas_receber_criar"),
        editar: tem(who, "contas_receber_editar"),
        excluir: tem(who, "contas_receber_excluir"),
        baixar: tem(who, "contas_receber_baixar"),
        estornar: tem(who, "contas_receber_estornar"),
        cobrar: tem(who, "contas_receber_cobrar"),
      },
      resumo: {
        aReceber: Number(resumo.a_receber),
        emAtraso: Number(resumo.atraso),
        qtdAtraso: Number(resumo.qtd_atraso),
        recebidoMes: Number(recebido.v),
      },
      titulos: rows.map((r) => ({
        id: Number(r.id),
        orcamentoId: r.orcamento_id ? Number(r.orcamento_id) : null,
        venda: String(r.venda ?? ""),
        clienteId: r.cliente_id ? Number(r.cliente_id) : null,
        cliente: String(r.cliente_nome ?? ""),
        doc: String(r.cliente_doc ?? ""),
        descricao: String(r.descricao ?? ""),
        categoriaId: r.categoria_id ? Number(r.categoria_id) : null,
        categoria: String(r.categoria ?? ""),
        formaId: r.forma_pagamento_id ? Number(r.forma_pagamento_id) : null,
        forma: String(r.forma ?? ""),
        parcela: Number(r.parcela),
        totalParcelas: Number(r.total_parcelas),
        emissao: String(r.emi),
        vencimento: String(r.venc),
        valor: Number(r.valor),
        recebido: Number(r.valor_recebido),
        saldo: Math.round((Number(r.valor) - Number(r.valor_recebido)) * 100) / 100,
        status: String(r.status),
        atrasado: ["aberto", "parcial"].includes(r.status) && String(r.venc) < dia,
        origem: String(r.origem),
        motivo: String(r.motivo_cancelamento ?? ""),
      })),
    };
  });

// opções dos formulários (clientes, categorias de receita, formas, contas ativas)
export const opcoesReceber = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await acesso(context.userId, "contas_receber");
    const sql = await getSql();
    const [clientes, categorias, formas, contas] = await Promise.all([
      sql`select id, nome, documento from cd_clientes order by nome limit 2000`,
      sql`select id, nome from cd_categorias_financeiras where tipo = 'receita' and ativo order by nome`,
      sql`select id, nome, conta_id from cd_formas_pagamento where ativo order by ordem, nome`,
      sql`select id, nome, padrao from cd_contas_bancarias where ativo order by padrao desc, nome`,
    ]);
    return {
      clientes: clientes.map((c) => ({
        id: Number(c.id),
        nome: String(c.nome),
        doc: String(c.documento ?? ""),
      })),
      categorias: categorias.map((c) => ({ id: Number(c.id), nome: String(c.nome) })),
      formas: formas.map((f) => ({
        id: Number(f.id),
        nome: String(f.nome),
        contaId: f.conta_id ? Number(f.conta_id) : null,
      })),
      contas: contas.map((c) => ({ id: Number(c.id), nome: String(c.nome), padrao: Boolean(c.padrao) })),
    };
  });

export const saveReceber = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    if (!dataValida(row.vencimento)) throw new Error("Informe o vencimento.");
    const descricao = caixaAlta(clip(row.descricao, 140));
    if (!descricao) throw new Error("Informe a descrição.");
    return {
      id: Number(row.id) || 0,
      clienteId: Number(row.clienteId) || 0,
      descricao,
      categoriaId: Number(row.categoriaId) || 0,
      formaId: Number(row.formaId) || 0,
      vencimento: String(row.vencimento),
      valor: lerValor(row.valor),
      parcelas: Math.min(24, Math.max(1, Math.trunc(Number(row.parcelas)) || 1)),
    };
  })
  .handler(async ({ context, data }) => {
    const who = await acesso(context.userId, data.id ? "contas_receber_editar" : "contas_receber_criar");
    const { dividir, somarMeses } = await import("@/lib/titulos.server");
    return emTransacao(async (sql) => {
      if (data.categoriaId) {
        const c = (await sql`select tipo from cd_categorias_financeiras where id = ${data.categoriaId}`)[0];
        if (c?.tipo !== "receita") throw new Error("Escolha uma categoria de receita.");
      }
      if (data.formaId && !(await sql`select 1 from cd_formas_pagamento where id = ${data.formaId}`)[0])
        throw new Error("Forma de pagamento não encontrada.");
      const cliente = data.clienteId
        ? (await sql`select id, nome, documento from cd_clientes where id = ${data.clienteId}`)[0]
        : null;
      if (data.clienteId && !cliente) throw new Error("Cliente não encontrado.");
      if (data.id) {
        const t = (await sql`select * from cd_contas_receber where id = ${data.id} for update`)[0];
        if (!t) throw new Error("Título não encontrado.");
        if (!["aberto", "parcial"].includes(t.status))
          throw new Error("Só títulos em aberto podem ser editados.");
        // título de venda: valor e cliente vêm da venda
        const valor = t.origem === "manual" && Number(t.valor_recebido) === 0 ? data.valor : Number(t.valor);
        if (valor < Number(t.valor_recebido))
          throw new Error("O valor não pode ser menor que o já recebido.");
        await sql`
          update cd_contas_receber set descricao = ${t.origem === "manual" ? data.descricao : t.descricao},
            categoria_id = ${data.categoriaId || null}, forma_pagamento_id = ${data.formaId || null},
            vencimento = ${data.vencimento}, valor = ${valor},
            cliente_id = ${t.origem === "manual" ? (cliente?.id ?? null) : t.cliente_id},
            cliente_nome = ${t.origem === "manual" ? (cliente?.nome ?? "") : t.cliente_nome},
            cliente_doc = ${t.origem === "manual" ? (cliente?.documento ?? "") : t.cliente_doc}
          where id = ${data.id}
        `;
        return { ok: true, ids: [data.id] };
      }
      const valores = dividir(data.valor, data.parcelas);
      const ids = [];
      for (let i = 0; i < data.parcelas; i += 1) {
        const r = await sql`
          insert into cd_contas_receber (cliente_id, cliente_nome, cliente_doc, descricao, categoria_id, forma_pagamento_id,
            parcela, total_parcelas, vencimento, valor, origem, usuario_id)
          values (${cliente?.id ?? null}, ${cliente?.nome ?? ""}, ${cliente?.documento ?? ""}, ${data.descricao},
                  ${data.categoriaId || null}, ${data.formaId || null}, ${i + 1}, ${data.parcelas},
                  ${somarMeses(data.vencimento, i)}, ${valores[i]}, 'manual', ${who.userId})
          returning id
        `;
        ids.push(Number(r[0].id));
      }
      return { ok: true, ids };
    });
  });

export const cancelarReceber = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const motivo = caixaAlta(clip(input?.motivo, 200));
    if (motivo.length < 3) throw new Error("Informe o motivo do cancelamento.");
    return { id: Number(input?.id) || 0, motivo };
  })
  .handler(async ({ context, data }) => {
    const who = await acesso(context.userId, "contas_receber_excluir");
    return emTransacao(async (sql) => {
      const t = (
        await sql`select status, origem, valor_recebido from cd_contas_receber where id = ${data.id} for update`
      )[0];
      if (!t) throw new Error("Título não encontrado.");
      if (t.status === "cancelado") throw new Error("Este título já está cancelado.");
      if (t.origem === "venda")
        throw new Error("Título de venda é cancelado junto com a venda (no orçamento).");
      if (Number(t.valor_recebido) > 0)
        throw new Error("Estorne os recebimentos antes de cancelar o título.");
      await sql`update cd_contas_receber set status = 'cancelado', cancelado_em = now(), cancelado_por = ${who.userId},
                  motivo_cancelamento = ${data.motivo} where id = ${data.id}`;
      return { ok: true };
    });
  });

function lerBaixa(input) {
  const row = input ?? {};
  if (!dataValida(row.data)) throw new Error("Data da baixa inválida.");
  return {
    id: Number(row.id) || 0,
    data: String(row.data),
    valor: lerValor(row.valor),
    juros: lerValor(row.juros ?? 0, { positivo: false, campo: "Juros" }),
    multa: lerValor(row.multa ?? 0, { positivo: false, campo: "Multa" }),
    desconto: lerValor(row.desconto ?? 0, { positivo: false, campo: "Desconto" }),
    motivoDesconto: String(row.motivoDesconto ?? "")
      .trim()
      .slice(0, 200),
    contaId: Number(row.contaId) || 0,
    formaId: Number(row.formaId) || 0,
  };
}

export const baixarReceber = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(lerBaixa)
  .handler(async ({ context, data }) => {
    const who = await acesso(context.userId, "contas_receber_baixar");
    if (data.juros < 0 || data.desconto < 0 || data.multa < 0)
      throw new Error("Multa, juros e desconto não podem ser negativos.");
    // rev.81: desconto na baixa (inclusive abrir mão da multa/juros calculados) fica registrado com o motivo
    if (data.desconto > 0 && data.motivoDesconto.length < 3) throw new Error("Informe o motivo do desconto.");
    const { baixarTitulo } = await import("@/lib/titulos.server");
    return emTransacao((sql) =>
      baixarTitulo(sql, "receber", {
        ...data,
        formaId: data.formaId || null,
        usuarioId: who.userId,
        origem: "manual",
      }),
    );
  });

export const listBaixas = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input) => ({ receberId: Number(input?.receberId) || 0, pagarId: Number(input?.pagarId) || 0 }))
  .handler(async ({ context, data }) => {
    await acesso(context.userId, data.pagarId ? "contas_pagar" : "contas_receber");
    const sql = await getSql();
    const rows = await sql`
      select b.*, b.data::text as dia, c.nome as conta, coalesce(f.nome, '') as forma, coalesce(u.name, '') as usuario
      from cd_baixas_financeiras b
      join cd_contas_bancarias c on c.id = b.conta_id
      left join cd_formas_pagamento f on f.id = b.forma_pagamento_id
      left join cd_usuarios u on u.user_id::text = b.usuario_id
      where (${data.receberId} > 0 and b.receber_id = ${data.receberId}) or (${data.pagarId} > 0 and b.pagar_id = ${data.pagarId})
      order by b.data, b.id
    `;
    return rows.map((b) => ({
      id: Number(b.id),
      data: String(b.dia),
      valor: Number(b.valor),
      juros: Number(b.juros),
      multa: Number(b.multa ?? 0),
      desconto: Number(b.desconto),
      motivoDesconto: String(b.motivo_desconto ?? ""),
      abatido: Number(b.abatido),
      conta: String(b.conta),
      forma: String(b.forma),
      usuario: String(b.usuario),
      origem: String(b.origem),
      estornada: Boolean(b.estornada_em),
      aConferir: b.origem === "venda" && !b.conferida_em && !b.estornada_em,
    }));
  });

// rev.76: conferência do que o vendedor recebeu no balcão (dinheiro, cartão na maquininha)
export const listConferencia = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input) => ({
    situacao: input?.situacao === "conferidas" ? "conferidas" : "a_conferir",
    de: dataValida(input?.de) ? String(input.de) : "",
    ate: dataValida(input?.ate) ? String(input.ate) : "",
  }))
  .handler(async ({ context, data }) => {
    await acesso(context.userId, "contas_receber_baixar");
    const sql = await getSql();
    const conferidas = data.situacao === "conferidas";
    const rows = await sql`
      select b.id, b.data::text as dia, b.valor, b.conferida_em, coalesce(cu.name, b.conferida_por) as conferente,
             coalesce(f.nome, '') as forma, c.nome as conta, coalesce(u.name, '') as vendedor,
             r.descricao, r.cliente_nome, r.parcela, r.total_parcelas
      from cd_baixas_financeiras b
      join cd_contas_receber r on r.id = b.receber_id
      join cd_contas_bancarias c on c.id = b.conta_id
      left join cd_formas_pagamento f on f.id = b.forma_pagamento_id
      left join cd_usuarios u on u.user_id::text = b.usuario_id
      left join cd_usuarios cu on cu.user_id::text = b.conferida_por
      where b.origem = 'venda' and b.estornada_em is null
        and (b.conferida_em is not null) = ${conferidas}
        and (${data.de} = '' or b.data >= ${data.de || null}::date)
        and (${data.ate} = '' or b.data <= ${data.ate || null}::date)
      order by b.data desc, b.id desc
      limit 500
    `;
    return rows.map((b) => ({
      id: Number(b.id),
      data: String(b.dia),
      valor: Number(b.valor),
      forma: String(b.forma),
      conta: String(b.conta),
      vendedor: String(b.vendedor),
      descricao: String(b.descricao),
      cliente: String(b.cliente_nome ?? ""),
      parcela: `${b.parcela}/${b.total_parcelas}`,
      conferidaEm: b.conferida_em ? new Date(b.conferida_em).toISOString() : "",
      conferente: String(b.conferente ?? ""),
    }));
  });

export const conferirBaixas = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({
    ids: (Array.isArray(input?.ids) ? input.ids : [])
      .slice(0, 500)
      .map((x) => Number(x))
      .filter((x) => Number.isInteger(x) && x > 0),
  }))
  .handler(async ({ context, data }) => {
    const who = await acesso(context.userId, "contas_receber_baixar");
    if (!data.ids.length) throw new Error("Marque ao menos um recebimento.");
    const sql = await getSql();
    const r = await sql`
      update cd_baixas_financeiras set conferida_em = now(), conferida_por = ${who.userId}
      where id = any(${data.ids}::int[]) and origem = 'venda' and conferida_em is null and estornada_em is null
      returning id
    `;
    return { conferidas: r.length };
  });

export const estornarBaixaReceber = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({ id: Number(input?.id) || 0 }))
  .handler(async ({ context, data }) => {
    const who = await acesso(context.userId, "contas_receber_estornar");
    const { estornarBaixa } = await import("@/lib/titulos.server");
    return emTransacao(async (sql) => {
      const b = (await sql`select receber_id from cd_baixas_financeiras where id = ${data.id}`)[0];
      if (!b?.receber_id) throw new Error("Baixa não encontrada.");
      return estornarBaixa(sql, data.id, who.userId);
    });
  });

// ---------------------------------------------------------------------------
// rev.69: Contas a Pagar (tl_contas_pagar)
// ---------------------------------------------------------------------------
export const listPagar = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    return {
      situacao: ["abertos", "atrasados", "pagos", "cancelados", "todos"].includes(row.situacao)
        ? row.situacao
        : "abertos",
      busca: clip(row.busca, 80).toLowerCase(),
      de: dataValida(row.de) ? String(row.de) : "",
      ate: dataValida(row.ate) ? String(row.ate) : "",
      categoriaId: Number(row.categoriaId) || 0,
      formaId: Number(row.formaId) || 0,
    };
  })
  .handler(async ({ context, data }) => {
    const who = await acesso(context.userId, "contas_pagar");
    const { tem } = await import("@/lib/acesso.server");
    const sql = await getSql();
    const dia = hoje();
    const busca = `%${data.busca}%`;
    const rows = await sql`
      select p.*, p.vencimento::text as venc, p.emissao::text as emi, coalesce(c.nome, '') as categoria,
             coalesce(f.nome, '') as forma,
             coalesce(n.numero || case when n.serie <> '' then '/' || n.serie else '' end, '') as nota
      from cd_contas_pagar p
      left join cd_categorias_financeiras c on c.id = p.categoria_id
      left join cd_formas_pagamento f on f.id = p.forma_pagamento_id
      left join cd_nfe_entrada n on n.id = p.nfe_entrada_id
      where (${data.situacao} = 'todos'
             or (${data.situacao} = 'abertos' and p.status in ('aberto', 'parcial'))
             or (${data.situacao} = 'atrasados' and p.status in ('aberto', 'parcial') and p.vencimento < ${dia}::date)
             or (${data.situacao} = 'pagos' and p.status = 'pago')
             or (${data.situacao} = 'cancelados' and p.status = 'cancelado'))
        and (${data.busca} = '' or lower(p.fornecedor_nome || ' ' || p.fornecedor_doc || ' ' || p.descricao || ' ' || p.documento) like ${busca})
        and (${data.de} = '' or p.vencimento >= ${data.de || "1900-01-01"}::date)
        and (${data.ate} = '' or p.vencimento <= ${data.ate || "2999-12-31"}::date)
        and (${data.categoriaId} = 0 or p.categoria_id = ${data.categoriaId})
        and (${data.formaId} = 0 or p.forma_pagamento_id = ${data.formaId})
      order by case when p.status in ('aberto', 'parcial') then 0 else 1 end, p.vencimento, p.id
      limit 500
    `;
    const resumo = (
      await sql`
      select coalesce(sum(valor - valor_pago) filter (where status in ('aberto', 'parcial')), 0) as a_pagar,
             coalesce(sum(valor - valor_pago) filter (where status in ('aberto', 'parcial') and vencimento < ${dia}::date), 0) as atraso,
             count(*) filter (where status in ('aberto', 'parcial') and vencimento < ${dia}::date)::int as qtd_atraso
      from cd_contas_pagar`
    )[0];
    const mes = dia.slice(0, 7) + "-01";
    const pago = (
      await sql`select coalesce(sum(valor), 0) as v from cd_baixas_financeiras
                where pagar_id is not null and estornada_em is null and data >= ${mes}::date`
    )[0];
    return {
      hoje: dia,
      pode: {
        criar: tem(who, "contas_pagar_criar"),
        editar: tem(who, "contas_pagar_editar"),
        excluir: tem(who, "contas_pagar_excluir"),
        baixar: tem(who, "contas_pagar_baixar"),
        estornar: tem(who, "contas_pagar_estornar"),
      },
      resumo: {
        aPagar: Number(resumo.a_pagar),
        emAtraso: Number(resumo.atraso),
        qtdAtraso: Number(resumo.qtd_atraso),
        pagoMes: Number(pago.v),
      },
      titulos: rows.map((r) => ({
        id: Number(r.id),
        fornecedorId: r.fornecedor_id ? Number(r.fornecedor_id) : null,
        fornecedor: String(r.fornecedor_nome ?? ""),
        doc: String(r.fornecedor_doc ?? ""),
        nota: String(r.nota ?? ""),
        documento: String(r.documento ?? ""),
        descricao: String(r.descricao ?? ""),
        categoriaId: r.categoria_id ? Number(r.categoria_id) : null,
        categoria: String(r.categoria ?? ""),
        formaId: r.forma_pagamento_id ? Number(r.forma_pagamento_id) : null,
        forma: String(r.forma ?? ""),
        parcela: Number(r.parcela),
        totalParcelas: Number(r.total_parcelas),
        recorrente: Boolean(r.recorrencia_grupo),
        emissao: String(r.emi),
        vencimento: String(r.venc),
        valor: Number(r.valor),
        pago: Number(r.valor_pago),
        saldo: Math.round((Number(r.valor) - Number(r.valor_pago)) * 100) / 100,
        status: String(r.status),
        atrasado: ["aberto", "parcial"].includes(r.status) && String(r.venc) < dia,
        origem: String(r.origem),
        motivo: String(r.motivo_cancelamento ?? ""),
      })),
    };
  });

export const opcoesPagar = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await acesso(context.userId, "contas_pagar");
    const sql = await getSql();
    const [fornecedores, categorias, formas, contas] = await Promise.all([
      sql`select id, nome, documento from cd_fornecedores order by nome limit 2000`,
      sql`select id, nome from cd_categorias_financeiras where tipo = 'despesa' and ativo order by nome`,
      sql`select id, nome, conta_id from cd_formas_pagamento where ativo order by ordem, nome`,
      sql`select id, nome, padrao from cd_contas_bancarias where ativo order by padrao desc, nome`,
    ]);
    return {
      fornecedores: fornecedores.map((c) => ({
        id: Number(c.id),
        nome: String(c.nome),
        doc: String(c.documento ?? ""),
      })),
      categorias: categorias.map((c) => ({ id: Number(c.id), nome: String(c.nome) })),
      formas: formas.map((f) => ({
        id: Number(f.id),
        nome: String(f.nome),
        contaId: f.conta_id ? Number(f.conta_id) : null,
      })),
      contas: contas.map((c) => ({ id: Number(c.id), nome: String(c.nome), padrao: Boolean(c.padrao) })),
    };
  });

export const savePagar = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    if (!dataValida(row.vencimento)) throw new Error("Informe o vencimento.");
    const descricao = caixaAlta(clip(row.descricao, 140));
    if (!descricao) throw new Error("Informe a descrição.");
    return {
      id: Number(row.id) || 0,
      fornecedorId: Number(row.fornecedorId) || 0,
      fornecedorNome: caixaAlta(clip(row.fornecedorNome, 140)),
      documento: clip(row.documento, 30),
      descricao,
      categoriaId: Number(row.categoriaId) || 0,
      formaId: Number(row.formaId) || 0,
      vencimento: String(row.vencimento),
      valor: lerValor(row.valor),
      // parcelar: divide o valor em N; repetir: N lançamentos do mesmo valor (despesa fixa)
      modo: row.modo === "repetir" ? "repetir" : "parcelar",
      vezes: Math.min(60, Math.max(1, Math.trunc(Number(row.vezes)) || 1)),
    };
  })
  .handler(async ({ context, data }) => {
    const who = await acesso(context.userId, data.id ? "contas_pagar_editar" : "contas_pagar_criar");
    const { dividir, somarMeses } = await import("@/lib/titulos.server");
    return emTransacao(async (sql) => {
      if (data.categoriaId) {
        const c = (await sql`select tipo from cd_categorias_financeiras where id = ${data.categoriaId}`)[0];
        if (c?.tipo !== "despesa") throw new Error("Escolha uma categoria de despesa.");
      }
      if (data.formaId && !(await sql`select 1 from cd_formas_pagamento where id = ${data.formaId}`)[0])
        throw new Error("Forma de pagamento não encontrada.");
      const forn = data.fornecedorId
        ? (await sql`select id, nome, documento from cd_fornecedores where id = ${data.fornecedorId}`)[0]
        : null;
      if (data.fornecedorId && !forn) throw new Error("Fornecedor não encontrado.");
      const nome = forn?.nome ?? data.fornecedorNome;
      if (data.id) {
        const t = (await sql`select * from cd_contas_pagar where id = ${data.id} for update`)[0];
        if (!t) throw new Error("Título não encontrado.");
        if (!["aberto", "parcial"].includes(t.status))
          throw new Error("Só títulos em aberto podem ser editados.");
        const livre = t.origem !== "nfe" && Number(t.valor_pago) === 0;
        await sql`
          update cd_contas_pagar set
            descricao = ${t.origem === "nfe" ? t.descricao : data.descricao},
            documento = ${t.origem === "nfe" ? t.documento : data.documento},
            categoria_id = ${data.categoriaId || null}, forma_pagamento_id = ${data.formaId || null},
            vencimento = ${data.vencimento}, valor = ${livre ? data.valor : t.valor},
            fornecedor_id = ${t.origem === "nfe" ? t.fornecedor_id : (forn?.id ?? null)},
            fornecedor_nome = ${t.origem === "nfe" ? t.fornecedor_nome : nome},
            fornecedor_doc = ${t.origem === "nfe" ? t.fornecedor_doc : (forn?.documento ?? "")}
          where id = ${data.id}
        `;
        return { ok: true, ids: [data.id] };
      }
      const n = data.vezes;
      const valores = data.modo === "repetir" ? Array(n).fill(data.valor) : dividir(data.valor, n);
      const grupo =
        data.modo === "repetir" && n > 1
          ? `R${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
          : null;
      const ids = [];
      for (let i = 0; i < n; i += 1) {
        const r = await sql`
          insert into cd_contas_pagar (fornecedor_id, fornecedor_nome, fornecedor_doc, documento, descricao, categoria_id,
            forma_pagamento_id, parcela, total_parcelas, recorrencia_grupo, vencimento, valor, origem, usuario_id)
          values (${forn?.id ?? null}, ${nome}, ${forn?.documento ?? ""}, ${data.documento}, ${data.descricao},
                  ${data.categoriaId || null}, ${data.formaId || null}, ${i + 1}, ${n}, ${grupo},
                  ${somarMeses(data.vencimento, i)}, ${valores[i]}, ${grupo ? "recorrente" : "manual"}, ${who.userId})
          returning id
        `;
        ids.push(Number(r[0].id));
      }
      return { ok: true, ids };
    });
  });

export const cancelarPagar = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const motivo = caixaAlta(clip(input?.motivo, 200));
    if (motivo.length < 3) throw new Error("Informe o motivo do cancelamento.");
    return { id: Number(input?.id) || 0, motivo, futuras: input?.futuras === true };
  })
  .handler(async ({ context, data }) => {
    const who = await acesso(context.userId, "contas_pagar_excluir");
    return emTransacao(async (sql) => {
      const t = (await sql`select * from cd_contas_pagar where id = ${data.id} for update`)[0];
      if (!t) throw new Error("Título não encontrado.");
      if (t.status === "cancelado") throw new Error("Este título já está cancelado.");
      if (t.origem === "nfe")
        throw new Error("Título de NF-e é cancelado pelo estorno da nota em Entrada de NF-e.");
      if (Number(t.valor_pago) > 0) throw new Error("Estorne os pagamentos antes de cancelar o título.");
      // recorrente: pode cancelar esta e as próximas em aberto (ex.: contrato encerrado)
      const r =
        data.futuras && t.recorrencia_grupo
          ? await sql`
            update cd_contas_pagar set status = 'cancelado', cancelado_em = now(), cancelado_por = ${who.userId},
              motivo_cancelamento = ${data.motivo}
            where recorrencia_grupo = ${t.recorrencia_grupo} and parcela >= ${t.parcela} and status = 'aberto'
              and valor_pago = 0
            returning id`
          : await sql`
            update cd_contas_pagar set status = 'cancelado', cancelado_em = now(), cancelado_por = ${who.userId},
              motivo_cancelamento = ${data.motivo}
            where id = ${data.id} returning id`;
      return { ok: true, cancelados: r.length };
    });
  });

export const baixarPagar = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(lerBaixa)
  .handler(async ({ context, data }) => {
    const who = await acesso(context.userId, "contas_pagar_baixar");
    if (data.juros < 0 || data.desconto < 0) throw new Error("Juros e desconto não podem ser negativos.");
    const { baixarTitulo } = await import("@/lib/titulos.server");
    return emTransacao((sql) =>
      baixarTitulo(sql, "pagar", {
        ...data,
        formaId: data.formaId || null,
        usuarioId: who.userId,
        origem: "manual",
      }),
    );
  });

export const estornarBaixaPagar = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({ id: Number(input?.id) || 0 }))
  .handler(async ({ context, data }) => {
    const who = await acesso(context.userId, "contas_pagar_estornar");
    const { estornarBaixa } = await import("@/lib/titulos.server");
    return emTransacao(async (sql) => {
      const b = (await sql`select pagar_id from cd_baixas_financeiras where id = ${data.id}`)[0];
      if (!b?.pagar_id) throw new Error("Baixa não encontrada.");
      return estornarBaixa(sql, data.id, who.userId);
    });
  });

// ---------------------------------------------------------------------------
// rev.70: Fluxo de Caixa (tl_fluxo_caixa) e conciliação OFX
// ---------------------------------------------------------------------------
export const fluxoCaixa = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const dia = hoje();
    const de = dataValida(row.de) ? String(row.de) : dia.slice(0, 8) + "01";
    const ate = dataValida(row.ate) ? String(row.ate) : dia;
    if (ate < de) throw new Error("A data final é anterior à inicial.");
    return {
      de,
      ate,
      contaId: Number(row.contaId) || 0,
      modo: row.modo === "previsto" ? "previsto" : "realizado",
    };
  })
  .handler(async ({ context, data }) => {
    const who = await acesso(context.userId, "fluxo_caixa");
    const { tem } = await import("@/lib/acesso.server");
    const sql = await getSql();
    const atual = await saldos(sql);
    const contas =
      await sql`select id, nome, tipo, padrao, ativo from cd_contas_bancarias order by padrao desc, nome`;
    // saldo no começo do período: inicial + movimentos antes de "de"
    const anteriores = await sql`
      select c.id, c.saldo_inicial + coalesce(sum(case when m.tipo = 'entrada' then m.valor else -m.valor end)
               filter (where m.cancelado_em is null and m.data < ${data.de}::date), 0) as saldo
      from cd_contas_bancarias c left join cd_movimentos_financeiros m on m.conta_id = c.id
      where (${data.contaId} = 0 or c.id = ${data.contaId}) and (${data.contaId} <> 0 or c.ativo)
      group by c.id
    `;
    const saldoAnterior = Math.round(anteriores.reduce((t, r) => t + Number(r.saldo), 0) * 100) / 100;
    const movs = await sql`
      select m.id, m.data::text as dia, m.tipo, m.valor, m.origem, m.descricao, c.nome as conta,
             coalesce(cr.nome, cp.nome, '') as categoria,
             coalesce(r.cliente_nome, p.fornecedor_nome, '') as pessoa
      from cd_movimentos_financeiros m
      join cd_contas_bancarias c on c.id = m.conta_id
      left join cd_contas_receber r on r.id = m.receber_id
      left join cd_contas_pagar p on p.id = m.pagar_id
      left join cd_categorias_financeiras cr on cr.id = r.categoria_id
      left join cd_categorias_financeiras cp on cp.id = p.categoria_id
      where m.cancelado_em is null and m.data between ${data.de}::date and ${data.ate}::date
        and (${data.contaId} = 0 or m.conta_id = ${data.contaId}) and (${data.contaId} <> 0 or c.ativo)
      order by m.data, m.id
    `;
    let linhas = movs.map((m) => ({
      data: String(m.dia),
      tipo: m.tipo === "entrada" ? "entrada" : "saida",
      valor: Number(m.valor),
      descricao: String(m.descricao ?? ""),
      pessoa: String(m.pessoa ?? ""),
      categoria: m.origem === "transferencia" ? "TRANSFERENCIA" : String(m.categoria ?? ""),
      conta: String(m.conta),
      origem: String(m.origem),
      previsto: false,
    }));
    if (data.modo === "previsto") {
      // títulos em aberto que vencem no período (o saldo restante de cada um)
      const pend = await sql`
        select 'entrada' as tipo, r.vencimento::text as dia, r.valor - r.valor_recebido as saldo, r.descricao,
               r.cliente_nome as pessoa, coalesce(c.nome, '') as categoria
        from cd_contas_receber r left join cd_categorias_financeiras c on c.id = r.categoria_id
        where r.status in ('aberto', 'parcial') and r.vencimento between ${data.de}::date and ${data.ate}::date
        union all
        select 'saida', p.vencimento::text, p.valor - p.valor_pago, p.descricao, p.fornecedor_nome, coalesce(c.nome, '')
        from cd_contas_pagar p left join cd_categorias_financeiras c on c.id = p.categoria_id
        where p.status in ('aberto', 'parcial') and p.vencimento between ${data.de}::date and ${data.ate}::date
      `;
      linhas = linhas
        .concat(
          pend.map((p) => ({
            data: String(p.dia),
            tipo: p.tipo,
            valor: Number(p.saldo),
            descricao: String(p.descricao ?? ""),
            pessoa: String(p.pessoa ?? ""),
            categoria: String(p.categoria ?? ""),
            conta: "",
            origem: "previsto",
            previsto: true,
          })),
        )
        .sort((a, b) =>
          a.data < b.data ? -1 : a.data > b.data ? 1 : Number(a.previsto) - Number(b.previsto),
        );
    }
    let saldo = saldoAnterior;
    const extrato = linhas.map((l) => {
      saldo = Math.round((saldo + (l.tipo === "entrada" ? l.valor : -l.valor)) * 100) / 100;
      return { ...l, saldo };
    });
    const entradas = linhas.filter((l) => l.tipo === "entrada").reduce((t, l) => t + l.valor, 0);
    const saidas = linhas.filter((l) => l.tipo === "saida").reduce((t, l) => t + l.valor, 0);
    const atraso = (
      await sql`
      select (select coalesce(sum(valor - valor_recebido), 0) from cd_contas_receber
                where status in ('aberto', 'parcial') and vencimento < ${hoje()}::date) as receber,
             (select coalesce(sum(valor - valor_pago), 0) from cd_contas_pagar
                where status in ('aberto', 'parcial') and vencimento < ${hoje()}::date) as pagar`
    )[0];
    return {
      filtro: data,
      podeConciliar: tem(who, "fluxo_conciliar"),
      contas: contas.map((c) => ({
        id: Number(c.id),
        nome: String(c.nome),
        tipo: String(c.tipo),
        padrao: Boolean(c.padrao),
        ativo: Boolean(c.ativo),
        saldo: atual.get(Number(c.id)) ?? 0,
      })),
      saldoAnterior,
      entradas: Math.round(entradas * 100) / 100,
      saidas: Math.round(saidas * 100) / 100,
      saldoFinal: saldo,
      atrasados: { receber: Number(atraso.receber), pagar: Number(atraso.pagar) },
      extrato,
    };
  });

function lerArquivoOfx(input) {
  const row = input ?? {};
  const nome = clip(row.nome, 120);
  const conteudo = String(row.conteudo ?? "");
  if (conteudo.length > 5 * 1024 * 1024 + 1024) throw new Error("O arquivo passa de 5 MB.");
  return { contaId: Number(row.contaId) || 0, nome, conteudo };
}

export const lerExtratoOfx = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(lerArquivoOfx)
  .handler(async ({ context, data }) => {
    await acesso(context.userId, "fluxo_conciliar");
    const { lerOfx } = await import("@/lib/ofx.server");
    const ofx = lerOfx(data.nome, data.conteudo);
    const sql = await getSql();
    const conta = (await sql`select id, nome, ativo from cd_contas_bancarias where id = ${data.contaId}`)[0];
    if (!conta?.ativo) throw new Error("Escolha a conta ativa deste extrato.");
    const fitids = ofx.transacoes.map((t) => t.fitid);
    const ja = new Set(
      (
        await sql`select fitid from cd_ofx_transacoes where conta_id = ${conta.id} and fitid = any(${fitids}::text[])
                  union select fitid from cd_movimentos_financeiros
                  where conta_id = ${conta.id} and cancelado_em is null and fitid = any(${fitids}::text[])`
      ).map((r) => String(r.fitid)),
    );
    const abertosR = await sql`
      select id, vencimento::text as venc, valor - valor_recebido as saldo, descricao, cliente_nome as pessoa
      from cd_contas_receber where status in ('aberto', 'parcial')`;
    const abertosP = await sql`
      select id, vencimento::text as venc, valor - valor_pago as saldo, descricao, fornecedor_nome as pessoa
      from cd_contas_pagar where status in ('aberto', 'parcial')`;
    const dias = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
    const usados = new Set<string>();
    const itens = ofx.transacoes.map((t) => {
      if (ja.has(t.fitid)) return { ...t, importada: true, candidatos: [], acao: "ignorar", tituloId: 0 };
      const base = t.valor > 0 ? abertosR : abertosP;
      const tipoTitulo = t.valor > 0 ? "receber" : "pagar";
      const candidatos = base
        .filter((b) => Math.round(Number(b.saldo) * 100) === Math.round(Math.abs(t.valor) * 100))
        .map((b) => ({
          id: Number(b.id),
          tipo: tipoTitulo,
          vencimento: String(b.venc),
          descricao: String(b.descricao ?? ""),
          pessoa: String(b.pessoa ?? ""),
          valor: Number(b.saldo),
          dias: Math.round(dias(String(b.venc), t.data)),
        }))
        .sort((a, b) => a.dias - b.dias)
        .slice(0, 5);
      // sugere o mais próximo (até 5 dias) que ainda não foi sugerido para outra transação
      const sugerido = candidatos.find((c) => c.dias <= 5 && !usados.has(`${c.tipo}${c.id}`));
      if (sugerido) usados.add(`${sugerido.tipo}${sugerido.id}`);
      return {
        ...t,
        importada: false,
        candidatos,
        acao: sugerido ? "baixar" : "lancar",
        tituloId: sugerido?.id ?? 0,
      };
    });
    return {
      conta: String(conta.nome),
      banco: ofx.banco,
      contaExtrato: ofx.conta,
      inicio: ofx.inicio,
      fim: ofx.fim,
      recusadas: ofx.recusadas,
      itens,
    };
  });

export const conciliarOfx = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const base = lerArquivoOfx(input);
    const decisoes = (Array.isArray(input?.decisoes) ? input.decisoes : []).slice(0, 5000).map((d) => ({
      fitid: clip(d?.fitid, 80),
      acao: ["baixar", "lancar", "ignorar"].includes(d?.acao) ? d.acao : "",
      tituloId: Number(d?.tituloId) || 0,
      categoriaId: Number(d?.categoriaId) || 0,
    }));
    return { ...base, decisoes };
  })
  .handler(async ({ context, data }) => {
    const who = await acesso(context.userId, "fluxo_conciliar");
    const { lerOfx } = await import("@/lib/ofx.server");
    const { baixarTitulo } = await import("@/lib/titulos.server");
    // os valores e datas vêm do arquivo, nunca da tela
    const ofx = lerOfx(data.nome, data.conteudo);
    const porFitid = new Map(ofx.transacoes.map((t) => [t.fitid, t]));
    return emTransacao(async (sql) => {
      const conta = (
        await sql`select id, ativo from cd_contas_bancarias where id = ${data.contaId} for update`
      )[0];
      if (!conta?.ativo) throw new Error("Escolha a conta ativa deste extrato.");
      const imp = (
        await sql`
        insert into cd_ofx_importacoes (conta_id, arquivo, banco, conta_extrato, inicio, fim, transacoes, usuario_id)
        values (${conta.id}, ${data.nome}, ${ofx.banco}, ${ofx.conta}, ${ofx.inicio || null}, ${ofx.fim || null},
                ${ofx.transacoes.length}, ${who.userId})
        returning id`
      )[0];
      const cont = { baixado: 0, lancado: 0, ignorado: 0 };
      for (const d of data.decisoes) {
        const t = porFitid.get(d.fitid);
        if (!t || !d.acao) continue;
        const rotulo = `${t.data.split("-").reverse().join("/")} ${t.descricao || ""} (${t.valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })})`;
        // registra o FITID primeiro: se já foi importado (outra aba, outro usuário), para tudo
        const reg = await sql`
          insert into cd_ofx_transacoes (importacao_id, conta_id, fitid, data, valor, descricao, acao)
          values (${imp.id}, ${conta.id}, ${t.fitid}, ${t.data}, ${t.valor}, ${t.descricao},
                  ${d.acao === "baixar" ? "baixado" : d.acao === "lancar" ? "lancado" : "ignorado"})
          on conflict (conta_id, fitid) do nothing returning id`;
        if (!reg[0])
          throw new Error(`O lançamento ${rotulo} já foi importado antes. Leia o extrato de novo.`);
        if (d.acao === "ignorar") {
          cont.ignorado += 1;
          continue;
        }
        const tipo = t.valor > 0 ? "receber" : "pagar";
        let tituloId = d.tituloId;
        if (d.acao === "lancar") {
          const tipoCat = tipo === "receber" ? "receita" : "despesa";
          if (d.categoriaId) {
            const c = (await sql`select tipo from cd_categorias_financeiras where id = ${d.categoriaId}`)[0];
            if (c?.tipo !== tipoCat) throw new Error(`${rotulo}: escolha uma categoria de ${tipoCat}.`);
          }
          const desc = t.descricao || "LANCAMENTO DO EXTRATO";
          const novo =
            tipo === "receber"
              ? await sql`insert into cd_contas_receber (descricao, categoria_id, vencimento, emissao, valor, origem, usuario_id)
                          values (${desc}, ${d.categoriaId || null}, ${t.data}, ${t.data}, ${Math.abs(t.valor)}, 'manual', ${who.userId})
                          returning id`
              : await sql`insert into cd_contas_pagar (descricao, documento, categoria_id, vencimento, emissao, valor, origem, usuario_id)
                          values (${desc}, ${t.documento}, ${d.categoriaId || null}, ${t.data}, ${t.data}, ${Math.abs(t.valor)}, 'manual', ${who.userId})
                          returning id`;
          tituloId = Number(novo[0].id);
        }
        if (!tituloId) throw new Error(`${rotulo}: escolha o título para dar baixa.`);
        try {
          await baixarTitulo(sql, tipo, {
            id: tituloId,
            data: t.data,
            valor: Math.abs(t.valor),
            juros: 0,
            desconto: 0,
            contaId: conta.id,
            formaId: null,
            usuarioId: who.userId,
            origem: "ofx",
            origemMovimento: "ofx",
            fitid: t.fitid,
          });
        } catch (err) {
          throw new Error(`${rotulo}: ${err instanceof Error ? err.message : "não foi possível dar baixa"}`);
        }
        const mov = (
          await sql`select id from cd_movimentos_financeiros where conta_id = ${conta.id} and fitid = ${t.fitid} and cancelado_em is null`
        )[0];
        await sql`update cd_ofx_transacoes set movimento_id = ${mov?.id ?? null} where id = ${reg[0].id}`;
        if (d.acao === "baixar") cont.baixado += 1;
        else cont.lancado += 1;
      }
      await sql`update cd_ofx_importacoes set baixadas = ${cont.baixado}, lancadas = ${cont.lancado}, ignoradas = ${cont.ignorado}
                where id = ${imp.id}`;
      return { ok: true, ...cont };
    });
  });

export const listImportacoesOfx = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await acesso(context.userId, "fluxo_caixa");
    const sql = await getSql();
    const rows = await sql`
      select i.*, c.nome as conta, coalesce(u.name, '') as usuario
      from cd_ofx_importacoes i join cd_contas_bancarias c on c.id = i.conta_id
      left join cd_usuarios u on u.user_id::text = i.usuario_id
      order by i.id desc limit 50`;
    return rows.map((i) => ({
      id: Number(i.id),
      conta: String(i.conta),
      arquivo: String(i.arquivo),
      inicio: i.inicio ? String(i.inicio).slice(0, 10) : "",
      fim: i.fim ? String(i.fim).slice(0, 10) : "",
      transacoes: Number(i.transacoes),
      baixadas: Number(i.baixadas),
      lancadas: Number(i.lancadas),
      ignoradas: Number(i.ignoradas),
      usuario: String(i.usuario),
      em: new Date(i.created_at).toISOString(),
    }));
  });

// ---------------------------------------------------------------------------
// rev.72: Relatórios Financeiros (tl_rel_financeiro)
// ---------------------------------------------------------------------------
export const relatorioFinanceiro = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const dia = hoje();
    const de = dataValida(row.de) ? String(row.de) : dia.slice(0, 8) + "01";
    const ate = dataValida(row.ate) ? String(row.ate) : dia;
    if (ate < de) throw new Error("A data final é anterior à inicial.");
    return { de, ate, contaId: Number(row.contaId) || 0 };
  })
  .handler(async ({ context, data }) => {
    await acesso(context.userId, "rel_financeiro");
    const sql = await getSql();
    const dia = hoje();
    // baixas (dinheiro que entrou/saiu) no período, com categoria e forma do título
    const baixas = await sql`
      select case when b.receber_id is not null then 'receita' else 'despesa' end as tipo,
             coalesce(c.nome, 'SEM CATEGORIA') as categoria,
             coalesce(f.nome, ft.nome, 'NAO DEFINIDA') as forma,
             cb.nome as conta, b.valor, b.juros, b.desconto
      from cd_baixas_financeiras b
      left join cd_contas_receber r on r.id = b.receber_id
      left join cd_contas_pagar p on p.id = b.pagar_id
      left join cd_categorias_financeiras c on c.id = coalesce(r.categoria_id, p.categoria_id)
      left join cd_formas_pagamento f on f.id = b.forma_pagamento_id
      left join cd_formas_pagamento ft on ft.id = coalesce(r.forma_pagamento_id, p.forma_pagamento_id)
      join cd_contas_bancarias cb on cb.id = b.conta_id
      where b.estornada_em is null and b.data between ${data.de}::date and ${data.ate}::date
        and (${data.contaId} = 0 or b.conta_id = ${data.contaId})
    `;
    const somar = (chave) => {
      const m = new Map();
      for (const b of baixas) {
        const k = `${b.tipo}|${b[chave]}`;
        const a = m.get(k) ?? {
          tipo: b.tipo,
          nome: String(b[chave]),
          valor: 0,
          juros: 0,
          desconto: 0,
          qtd: 0,
        };
        a.valor += Number(b.valor);
        a.juros += Number(b.juros);
        a.desconto += Number(b.desconto);
        a.qtd += 1;
        m.set(k, a);
      }
      return [...m.values()]
        .map((a) => ({
          ...a,
          valor: Math.round(a.valor * 100) / 100,
          juros: Math.round(a.juros * 100) / 100,
          desconto: Math.round(a.desconto * 100) / 100,
        }))
        .sort((a, b) => (a.tipo === b.tipo ? b.valor - a.valor : a.tipo === "receita" ? -1 : 1));
    };
    const receitas = baixas.filter((b) => b.tipo === "receita").reduce((t, b) => t + Number(b.valor), 0);
    const despesas = baixas.filter((b) => b.tipo === "despesa").reduce((t, b) => t + Number(b.valor), 0);
    // por conta: entradas e saídas do livro-caixa no período (transferências à parte) e saldo atual
    const atual = await saldos(sql);
    const contas = await sql`
      select c.id, c.nome, c.ativo,
             coalesce(sum(m.valor) filter (where m.tipo = 'entrada' and m.origem <> 'transferencia'), 0) as entradas,
             coalesce(sum(m.valor) filter (where m.tipo = 'saida' and m.origem <> 'transferencia'), 0) as saidas,
             coalesce(sum(case when m.tipo = 'entrada' then m.valor else -m.valor end)
                        filter (where m.origem = 'transferencia'), 0) as transferencias
      from cd_contas_bancarias c
      left join cd_movimentos_financeiros m on m.conta_id = c.id and m.cancelado_em is null
        and m.data between ${data.de}::date and ${data.ate}::date
      where (${data.contaId} = 0 or c.id = ${data.contaId})
      group by c.id order by c.padrao desc, c.nome
    `;
    // inadimplência: a receber vencido (em aberto) — e contas a pagar vencidas
    const vencidosR = await sql`
      select r.id, r.cliente_nome, r.cliente_doc, r.descricao, r.parcela, r.total_parcelas, r.vencimento::text as venc,
             r.valor - r.valor_recebido as saldo, (${dia}::date - r.vencimento) as dias
      from cd_contas_receber r
      where r.status in ('aberto', 'parcial') and r.vencimento < ${dia}::date
      order by r.vencimento, r.id
    `;
    const vencidosP = await sql`
      select p.id, p.fornecedor_nome, p.descricao, p.documento, p.vencimento::text as venc,
             p.valor - p.valor_pago as saldo, (${dia}::date - p.vencimento) as dias
      from cd_contas_pagar p
      where p.status in ('aberto', 'parcial') and p.vencimento < ${dia}::date
      order by p.vencimento, p.id
    `;
    const porCliente = new Map();
    for (const v of vencidosR) {
      const k = v.cliente_nome || "SEM CLIENTE";
      const a = porCliente.get(k) ?? {
        cliente: k,
        doc: String(v.cliente_doc ?? ""),
        titulos: 0,
        valor: 0,
        maiorAtraso: 0,
      };
      a.titulos += 1;
      a.valor = Math.round((a.valor + Number(v.saldo)) * 100) / 100;
      a.maiorAtraso = Math.max(a.maiorAtraso, Number(v.dias));
      porCliente.set(k, a);
    }
    return {
      filtro: data,
      hoje: dia,
      resumo: {
        receitas: Math.round(receitas * 100) / 100,
        despesas: Math.round(despesas * 100) / 100,
        resultado: Math.round((receitas - despesas) * 100) / 100,
        inadimplencia: Math.round(vencidosR.reduce((t, v) => t + Number(v.saldo), 0) * 100) / 100,
        pagarVencido: Math.round(vencidosP.reduce((t, v) => t + Number(v.saldo), 0) * 100) / 100,
      },
      porCategoria: somar("categoria"),
      porForma: somar("forma"),
      porConta: contas.map((c) => ({
        nome: String(c.nome),
        ativo: Boolean(c.ativo),
        entradas: Number(c.entradas),
        saidas: Number(c.saidas),
        transferencias: Number(c.transferencias),
        saldoAtual: atual.get(Number(c.id)) ?? 0,
      })),
      inadimplentes: [...porCliente.values()].sort((a, b) => b.valor - a.valor),
      vencidosReceber: vencidosR.map((v) => ({
        cliente: String(v.cliente_nome || "SEM CLIENTE"),
        descricao: String(v.descricao ?? ""),
        parcela: v.total_parcelas > 1 ? `${v.parcela}/${v.total_parcelas}` : "",
        vencimento: String(v.venc),
        dias: Number(v.dias),
        saldo: Number(v.saldo),
      })),
      vencidosPagar: vencidosP.map((v) => ({
        fornecedor: String(v.fornecedor_nome || "SEM FORNECEDOR"),
        descricao: String(v.descricao ?? ""),
        documento: String(v.documento ?? ""),
        vencimento: String(v.venc),
        dias: Number(v.dias),
        saldo: Number(v.saldo),
      })),
    };
  });

// ---------- rev.81: multa e juros por atraso ----------
export const getEncargos = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await acesso(context.userId, "contas_receber");
    const { garantirTaxaLegal, avisosEncargos, mesAtual } = await import("@/lib/encargos.server");
    const sql = await getSql();
    const c = await garantirTaxaLegal(sql);
    const { tem, quem } = await import("@/lib/acesso.server");
    return {
      ...c,
      avisos: avisosEncargos(c),
      mes: mesAtual(),
      podeEditar: tem(await quem(context.userId), "financeiro_config"),
    };
  });

export const saveEncargos = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const r = input ?? {};
    const n = (v, campo) => {
      const x = Number(String(v ?? 0).replace(",", "."));
      if (!Number.isFinite(x)) throw new Error(`${campo} inválido.`);
      return Math.round(x * 1e4) / 1e4;
    };
    const modo = (v) => (v === "fixo" || v === "nenhum" ? v : "legal");
    return {
      multaPf: n(r.multaPf, "Multa CPF"),
      jurosPfModo: modo(r.jurosPfModo),
      jurosPf: n(r.jurosPf, "Juros CPF"),
      multaPj: n(r.multaPj, "Multa CNPJ"),
      jurosPjModo: modo(r.jurosPjModo),
      jurosPj: n(r.jurosPj, "Juros CNPJ"),
      enviarBanco: r.enviarBanco !== false,
    };
  })
  .handler(async ({ context, data }) => {
    const who = await acesso(context.userId, "financeiro_config");
    const { lerConfigEncargos, validarEncargos } = await import("@/lib/encargos.server");
    const sql = await getSql();
    const atual = await lerConfigEncargos(sql);
    const erros = validarEncargos({ ...atual, ...data });
    if (erros.length) throw new Error(erros.join(" "));
    await sql`
      update cd_config_encargos set multa_pf = ${data.multaPf}, juros_pf_modo = ${data.jurosPfModo},
        juros_pf = ${data.jurosPf}, multa_pj = ${data.multaPj}, juros_pj_modo = ${data.jurosPjModo},
        juros_pj = ${data.jurosPj}, enviar_banco = ${data.enviarBanco}, atualizado_por = ${who.userId},
        atualizado_em = now()
      where id = 1`;
    return { ok: true };
  });

// taxa legal: busca no Banco Central ou grava o valor divulgado, digitado
export const atualizarTaxaLegal = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const r = input ?? {};
    const manual =
      r.manual === undefined || r.manual === null || r.manual === ""
        ? null
        : Number(String(r.manual).replace(",", "."));
    if (manual !== null && !(manual >= 0 && manual < 10)) throw new Error("Taxa legal inválida (% ao mês).");
    return { manual };
  })
  .handler(async ({ context, data }) => {
    await acesso(context.userId, "financeiro_config");
    const { garantirTaxaLegal, mesAtual } = await import("@/lib/encargos.server");
    const sql = await getSql();
    if (data.manual !== null) {
      await sql`update cd_config_encargos set taxa_legal = ${Math.round(data.manual * 1e6) / 1e6},
                taxa_legal_ref = ${mesAtual()}, taxa_legal_origem = 'manual', taxa_legal_em = now() where id = 1`;
      return { ok: true, origem: "manual" };
    }
    const c = await garantirTaxaLegal(sql, true);
    return { ok: true, origem: c.taxaLegalOrigem, taxa: c.taxaLegal };
  });

// valores sugeridos para a baixa de um título vencido
export const calcularEncargosTitulo = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input) => {
    if (!dataValida(input?.data)) throw new Error("Data inválida.");
    return { id: Number(input?.id) || 0, data: String(input.data) };
  })
  .handler(async ({ context, data }) => {
    await acesso(context.userId, "contas_receber_baixar");
    const { garantirTaxaLegal, calcularEncargos } = await import("@/lib/encargos.server");
    const sql = await getSql();
    const t = (
      await sql`select r.valor, r.valor_recebido, r.vencimento::text as venc,
                       coalesce(nullif(r.cliente_doc, ''), c.documento, '') as doc
                from cd_contas_receber r left join cd_clientes c on c.id = r.cliente_id where r.id = ${data.id}`
    )[0];
    if (!t) throw new Error("Título não encontrado.");
    const cfg = await garantirTaxaLegal(sql);
    const saldo = Math.round((Number(t.valor) - Number(t.valor_recebido)) * 100) / 100;
    return calcularEncargos(cfg, { saldo, vencimento: String(t.venc), documento: String(t.doc) }, data.data);
  });
