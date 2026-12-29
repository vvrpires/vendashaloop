// rev.71: recebimento de webhook dos bancos. Confere o token (401 sem token válido),
// grava cada evento uma vez (idempotência) e dá baixa no título na conta ligada à integração.
import { emTransacao, getSql } from "@/lib/db";

export const LIMITE_WEBHOOK = 256 * 1024;

export async function receberWebhook(
  id: number,
  token: string,
  corpoTexto: string,
  cabecalhos: Record<string, string> = {},
) {
  const { tokenConfere } = await import("@/lib/segredos.server");
  const { adaptador } = await import("@/lib/bancos/index.server");
  const { baixarTitulo } = await import("@/lib/titulos.server");
  const sql = await getSql();
  const integ = (
    await sql`select id, provedor, ambiente, ativo, webhook_token_hash, credenciais_cifradas
              from cd_integracoes_bancarias where id = ${id}`
  )[0];
  // mesma resposta para integração inexistente e token errado (não revela quais ids existem)
  if (!integ || !tokenConfere(token, integ.webhook_token_hash))
    return { status: 401, corpo: { erro: "não autorizado" } };
  if (!integ.ativo) return { status: 409, corpo: { erro: "integração inativa" } };
  const a = adaptador(integ.provedor);
  let corpo = null;
  if (corpoTexto.trim()) {
    try {
      corpo = JSON.parse(corpoTexto);
    } catch {
      return { status: 400, corpo: { erro: "JSON inválido" } };
    }
  } else if (!a.confirmarCobranca) return { status: 400, corpo: { erro: "corpo vazio" } };
  if (!a.processarWebhook) return { status: 400, corpo: { erro: "provedor sem webhook" } };
  let eventos = a.processarWebhook(corpo, cabecalhos);
  // rev.75: provedor que só avisa (Cora): status, valor e data vêm da consulta na API do banco, não do aviso
  if (a.confirmarCobranca && eventos.length) {
    const { decifrarTexto } = await import("@/lib/segredos.server");
    const cred = JSON.parse(decifrarTexto(integ.credenciais_cifradas));
    const confirmados = [];
    for (const ev of eventos.slice(0, 20)) {
      const cob = (
        await sql`select valor from cd_cobrancas_bancarias where integracao_id = ${integ.id} and externo_id = ${ev.externoId}`
      )[0];
      if (!cob) continue; // cobrança que não é nossa: nem consulta o banco
      const real = await a.confirmarCobranca(cred, integ.ambiente, ev.externoId, ev, Number(cob.valor));
      if (!real) continue;
      confirmados.push({
        eventoId: `${ev.externoId}:${real.status}`,
        externoId: ev.externoId,
        situacao: real.situacao,
        valor: real.valor,
        data: real.data,
      });
    }
    eventos = confirmados;
  }
  const resultado = { recebidos: eventos.length, baixados: 0, repetidos: 0, ignorados: 0, pendentes: 0 };
  const SEM_CONTA = "sem-conta";
  for (const ev of eventos) {
    try {
      await emTransacao(async (tx) => {
        const novo = await tx`
        insert into cd_webhook_eventos (integracao_id, evento_id) values (${integ.id}, ${ev.eventoId})
        on conflict (integracao_id, evento_id) do nothing returning id`;
        if (!novo[0]) {
          resultado.repetidos += 1;
          return;
        }
        const marcar = (r) => tx`update cd_webhook_eventos set resultado = ${r} where id = ${novo[0].id}`;
        const cob = (
          await tx`select * from cd_cobrancas_bancarias where integracao_id = ${integ.id} and externo_id = ${ev.externoId} for update`
        )[0];
        if (!cob) {
          resultado.ignorados += 1;
          return marcar("cobrança não encontrada");
        }
        if (ev.situacao === "cancelado") {
          await tx`update cd_cobrancas_bancarias set situacao = 'cancelada' where id = ${cob.id}`;
          resultado.ignorados += 1;
          return marcar("cancelada no banco");
        }
        if (ev.situacao !== "pago" || !(ev.valor > 0)) {
          resultado.ignorados += 1;
          return marcar(`situação ${ev.situacao}`);
        }
        const t = (
          await tx`select valor, valor_recebido, status from cd_contas_receber where id = ${cob.receber_id} for update`
        )[0];
        if (!t || !["aberto", "parcial"].includes(t.status)) {
          await tx`update cd_cobrancas_bancarias set situacao = 'paga' where id = ${cob.id}`;
          resultado.ignorados += 1;
          return marcar("título já quitado ou cancelado");
        }
        const conta = (
          await tx`select id from cd_contas_bancarias where integracao_id = ${integ.id} and ativo order by padrao desc, id limit 1`
        )[0];
        // rev.78: sem conta ligada é erro de configuração: desfaz o registro do aviso para o banco reenviar
        if (!conta) throw new Error(SEM_CONTA);
        const saldo = Math.round((Number(t.valor) - Number(t.valor_recebido)) * 100);
        const pago = Math.round(ev.valor * 100);
        // pago a mais = juros/multa; a menos = baixa parcial
        // rev.81: o que veio a mais = multa (até a % do boleto sobre o saldo) + juros (o resto)
        const excesso = pago > saldo ? pago - saldo : 0;
        const multaC = Math.min(excesso, Math.round((saldo * Number(cob.multa_pct || 0)) / 100));
        const multa = multaC / 100;
        const juros = (excesso - multaC) / 100;
        await baixarTitulo(tx, "receber", {
          id: cob.receber_id,
          data: ev.data || new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10),
          valor: ev.valor,
          juros,
          multa,
          desconto: 0,
          contaId: conta.id,
          formaId: null,
          usuarioId: "webhook",
          origem: "webhook",
          origemMovimento: "webhook",
          eventoId: `${integ.id}:${ev.eventoId}`,
        });
        await tx`update cd_cobrancas_bancarias set situacao = 'paga' where id = ${cob.id}`;
        resultado.baixados += 1;
        return marcar("baixado");
      });
    } catch (err) {
      if (!(err instanceof Error) || err.message !== SEM_CONTA) throw err;
      resultado.pendentes += 1;
      console.error(`[webhook] integração ${integ.id}: nenhuma conta ativa ligada; aviso não processado`);
    }
  }
  // aviso pendente: responde 503 para o banco reenviar depois (nada foi gravado)
  if (resultado.pendentes)
    return {
      status: 503,
      corpo: { ok: false, erro: "nenhuma conta ligada à integração", ...resultado },
    };
  return { status: 200, corpo: { ok: true, ...resultado } };
}
