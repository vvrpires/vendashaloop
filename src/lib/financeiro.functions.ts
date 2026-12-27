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
                where f.conta_id = c.id and f.ativo) as formas
      from cd_contas_bancarias c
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
        integracao: "Manual / OFX",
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
    };
  })
  .handler(async ({ context, data }) => {
    await acesso(context.userId, data.id ? "contas_bancarias_editar" : "contas_bancarias_criar");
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
            data_referencia = ${data.dataReferencia}, padrao = ${data.padrao}, ativo = ${data.ativo}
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
            insert into cd_contas_bancarias (nome, tipo, banco, agencia, numero, saldo_inicial, data_referencia, padrao, ativo)
            values (${data.nome}, ${data.tipo}, ${data.banco}, ${data.agencia}, ${data.numero}, ${data.saldoInicial},
                    ${data.dataReferencia}, ${padrao}, ${data.ativo || padrao})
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
      select f.id, f.nome, f.conta_id, f.ativo, f.ordem, coalesce(c.nome, '') as conta
      from cd_formas_pagamento f left join cd_contas_bancarias c on c.id = f.conta_id
      order by f.ordem, f.nome
    `;
    return rows.map((f) => ({
      id: Number(f.id),
      nome: String(f.nome),
      contaId: f.conta_id ? Number(f.conta_id) : null,
      conta: String(f.conta ?? ""),
      ativo: Boolean(f.ativo),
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
        await sql`update cd_formas_pagamento set conta_id = ${f.contaId}, ativo = ${f.ativo} where id = ${f.id}`;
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
