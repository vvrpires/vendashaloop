import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { emTransacao, getSql } from "@/lib/db";
import { caixaAlta } from "@/lib/mascaras";
import { provedorPorId } from "@/lib/bancos/provedores";

// rev.71: Gestão de TI › Integrações Bancárias (tl_integracoes_bancarias). Só Administrador e TI.
// Credenciais: gravadas criptografadas; a API devolve só a dica mascarada (****1234). Nunca vão para o log.

const clip = (v, max) =>
  String(v ?? "")
    .trim()
    .slice(0, max);

async function acesso(userId, chaves) {
  const { exigirPermissao } = await import("@/lib/acesso.server");
  return exigirPermissao(userId, chaves);
}

function urlWebhook(id, token) {
  const base = String(process.env.BETTER_AUTH_URL || "").replace(/\/+$/, "");
  return `${base}/api/webhook/banco/${id}/${token}`;
}
export function acessoPublico() {
  const base = String(process.env.BETTER_AUTH_URL || "");
  let host = "";
  try {
    host = new URL(base).hostname;
  } catch {
    return { publico: false, motivo: "Endereço de acesso do sistema não configurado." };
  }
  const ipInterno =
    /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|localhost$)/.test(host) || /^\[?::1\]?$/.test(host);
  const ip = /^\d+\.\d+\.\d+\.\d+$/.test(host);
  if (!base.startsWith("https://"))
    return {
      publico: false,
      motivo: "O sistema está sem HTTPS. O banco só envia webhook para endereço HTTPS público.",
    };
  if (ipInterno)
    return { publico: false, motivo: "O endereço de acesso é da rede interna; o banco não alcança." };
  if (ip)
    return {
      publico: false,
      motivo: "O acesso é por IP. Aponte um domínio para o IP fixo (porta 443) para ter certificado válido.",
    };
  return { publico: true, motivo: "" };
}

function mapear(r, extras = {}) {
  const p = provedorPorId(r.provedor);
  return {
    id: Number(r.id),
    provedor: String(r.provedor),
    provedorNome: p?.nome ?? r.provedor,
    nome: String(r.nome),
    ambiente: String(r.ambiente),
    ativo: Boolean(r.ativo),
    dica: (r.credenciais_dica ?? {}) as Record<string, string>,
    testadoEm: r.testado_em ? new Date(r.testado_em).toISOString() : "",
    testeOk: r.teste_ok === null ? null : Boolean(r.teste_ok),
    testeMensagem: String(r.teste_mensagem ?? ""),
    testeAtual: Boolean(r.testado_em && new Date(r.testado_em) >= new Date(r.updated_at)),
    contas: String(r.contas ?? ""),
    ...extras,
  };
}

export const listIntegracoes = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const who = await acesso(context.userId, "integracoes_bancarias");
    const { tem } = await import("@/lib/acesso.server");
    const sql = await getSql();
    const rows = await sql`
      select i.id, i.provedor, i.nome, i.ambiente, i.ativo, i.credenciais_dica, i.testado_em, i.teste_ok,
             i.teste_mensagem, i.updated_at,
             (select coalesce(string_agg(c.nome, ', '), '') from cd_contas_bancarias c where c.integracao_id = i.id) as contas
      from cd_integracoes_bancarias i order by i.nome
    `;
    const acessoExt = acessoPublico();
    return {
      pode: {
        criar: tem(who, "integracoes_bancarias_criar"),
        editar: tem(who, "integracoes_bancarias_editar"),
        excluir: tem(who, "integracoes_bancarias_excluir"),
      },
      webhook: acessoExt,
      integracoes: rows.map((r) => mapear(r, { webhookUrl: urlWebhook(r.id, "••••••••") })),
    };
  });

function lerIntegracao(input) {
  const row = input ?? {};
  const p = provedorPorId(String(row.provedor ?? ""));
  if (!p) throw new Error("Escolha um provedor da lista.");
  const nome = caixaAlta(clip(row.nome, 60));
  if (nome.length < 2) throw new Error("Informe o nome da integração.");
  const credenciais: Record<string, string> = {};
  for (const campo of p.campos) {
    const v = String(row.credenciais?.[campo.id] ?? "");
    if (!v) continue;
    if (campo.tipo === "arquivo") {
      if (v.length > 20000) throw new Error(`${campo.label}: arquivo grande demais.`);
      if (!/-----BEGIN [A-Z ]+-----/.test(v))
        throw new Error(`${campo.label}: envie o arquivo em formato PEM.`);
      credenciais[campo.id] = v.trim();
    } else credenciais[campo.id] = v.trim().slice(0, 500);
  }
  return {
    id: Number(row.id) || 0,
    provedor: p.id,
    nome,
    ambiente: row.provedor === "infinitepay" || row.ambiente === "producao" ? "producao" : "homologacao",
    credenciais,
  };
}

async function credenciaisDe(sql, id) {
  const { decifrarTexto } = await import("@/lib/segredos.server");
  const r = (await sql`select credenciais_cifradas from cd_integracoes_bancarias where id = ${id}`)[0];
  if (!r) throw new Error("Integração não encontrada.");
  return r.credenciais_cifradas ? JSON.parse(decifrarTexto(r.credenciais_cifradas)) : {};
}

export const saveIntegracao = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(lerIntegracao)
  .handler(async ({ context, data }) => {
    const who = await acesso(
      context.userId,
      data.id ? "integracoes_bancarias_editar" : "integracoes_bancarias_criar",
    );
    const { cifrarTexto, mascarar, novoToken, hashToken } = await import("@/lib/segredos.server");
    const p = provedorPorId(data.provedor)!;
    return emTransacao(async (sql) => {
      const igual =
        await sql`select id from cd_integracoes_bancarias where lower(nome) = ${data.nome.toLowerCase()} and id <> ${data.id}`;
      if (igual[0]) throw new Error("Já existe uma integração com esse nome.");
      // campo em branco na edição = mantém o que estava salvo
      let atuais = {};
      if (data.id) {
        const r = (
          await sql`select provedor from cd_integracoes_bancarias where id = ${data.id} for update`
        )[0];
        if (!r) throw new Error("Integração não encontrada.");
        if (r.provedor !== data.provedor)
          throw new Error("O provedor não pode ser trocado; crie outra integração.");
        try {
          atuais = await credenciaisDe(sql, data.id);
        } catch {
          atuais = {};
        }
      }
      const finais = { ...atuais, ...data.credenciais };
      const faltando = p.campos.filter((c) => c.obrigatorio && !finais[c.id]).map((c) => c.label);
      if (faltando.length) throw new Error(`Preencha: ${faltando.join(", ")}.`);
      const dica = Object.fromEntries(
        p.campos
          .filter((c) => finais[c.id])
          .map((c) => [c.id, c.tipo === "texto" ? finais[c.id] : mascarar(finais[c.id], c.tipo)]),
      );
      const cifradas = Object.keys(finais).length ? cifrarTexto(JSON.stringify(finais)) : "";
      if (data.id) {
        // mudou credencial ou ambiente: precisa testar de novo para ativar
        await sql`
          update cd_integracoes_bancarias set nome = ${data.nome}, ambiente = ${data.ambiente},
            credenciais_cifradas = ${cifradas}, credenciais_dica = ${JSON.stringify(dica)}::jsonb, updated_at = now(),
            ativo = case when ${Object.keys(data.credenciais).length > 0} or ambiente <> ${data.ambiente} then false else ativo end
          where id = ${data.id}
        `;
        return { ok: true, id: data.id };
      }
      const token = novoToken();
      const r = (
        await sql`
        insert into cd_integracoes_bancarias (provedor, nome, ambiente, credenciais_cifradas, credenciais_dica,
          webhook_token_cifrado, webhook_token_hash, criado_por)
        values (${data.provedor}, ${data.nome}, ${data.ambiente}, ${cifradas}, ${JSON.stringify(dica)}::jsonb,
                ${cifrarTexto(token)}, ${hashToken(token)}, ${who.userId})
        returning id`
      )[0];
      return { ok: true, id: Number(r.id) };
    });
  });

export const testarIntegracao = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({ id: Number(input?.id) || 0 }))
  .handler(async ({ context, data }) => {
    await acesso(context.userId, "integracoes_bancarias_editar");
    const { adaptador } = await import("@/lib/bancos/index.server");
    const sql = await getSql();
    const r = (await sql`select provedor, ambiente from cd_integracoes_bancarias where id = ${data.id}`)[0];
    if (!r) throw new Error("Integração não encontrada.");
    let resultado;
    try {
      const cred = await credenciaisDe(sql, data.id);
      resultado = await adaptador(r.provedor).testarConexao(cred, r.ambiente);
    } catch (err) {
      resultado = { ok: false, mensagem: err instanceof Error ? err.message : "Falha no teste." };
    }
    await sql`update cd_integracoes_bancarias set testado_em = now(), teste_ok = ${resultado.ok},
                teste_mensagem = ${String(resultado.mensagem).slice(0, 300)} where id = ${data.id}`;
    return resultado;
  });

export const ativarIntegracao = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({ id: Number(input?.id) || 0, ativo: input?.ativo === true }))
  .handler(async ({ context, data }) => {
    await acesso(context.userId, "integracoes_bancarias_editar");
    const sql = await getSql();
    const r = (
      await sql`select teste_ok, testado_em, updated_at from cd_integracoes_bancarias where id = ${data.id}`
    )[0];
    if (!r) throw new Error("Integração não encontrada.");
    if (data.ativo && !(r.teste_ok && r.testado_em && new Date(r.testado_em) >= new Date(r.updated_at)))
      throw new Error("Teste a conexão (com sucesso) antes de ativar.");
    await sql`update cd_integracoes_bancarias set ativo = ${data.ativo} where id = ${data.id}`;
    return { ok: true };
  });

// URL completa do webhook (com o token) só sob pedido, para configurar no banco
export const revelarWebhook = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({ id: Number(input?.id) || 0, novo: input?.novo === true }))
  .handler(async ({ context, data }) => {
    await acesso(context.userId, "integracoes_bancarias_editar");
    const { decifrarTexto, cifrarTexto, novoToken, hashToken } = await import("@/lib/segredos.server");
    const sql = await getSql();
    const r = (
      await sql`select webhook_token_cifrado from cd_integracoes_bancarias where id = ${data.id}`
    )[0];
    if (!r) throw new Error("Integração não encontrada.");
    let token;
    if (data.novo) {
      token = novoToken();
      await sql`update cd_integracoes_bancarias set webhook_token_cifrado = ${cifrarTexto(token)},
                  webhook_token_hash = ${hashToken(token)} where id = ${data.id}`;
    } else token = decifrarTexto(r.webhook_token_cifrado);
    return { url: urlWebhook(data.id, token), token };
  });

export const registrarWebhook = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({ id: Number(input?.id) || 0 }))
  .handler(async ({ context, data }) => {
    await acesso(context.userId, "integracoes_bancarias_editar");
    const { adaptador } = await import("@/lib/bancos/index.server");
    const { decifrarTexto } = await import("@/lib/segredos.server");
    const ext = acessoPublico();
    if (!ext.publico) throw new Error(ext.motivo);
    const sql = await getSql();
    const r = (
      await sql`select provedor, ambiente, webhook_token_cifrado from cd_integracoes_bancarias where id = ${data.id}`
    )[0];
    if (!r) throw new Error("Integração não encontrada.");
    const a = adaptador(r.provedor);
    if (!a.registrarWebhook) throw new Error("Este provedor não usa webhook.");
    return a.registrarWebhook(
      await credenciaisDe(sql, data.id),
      r.ambiente,
      urlWebhook(data.id, decifrarTexto(r.webhook_token_cifrado)),
    );
  });

export const excluirIntegracao = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({ id: Number(input?.id) || 0 }))
  .handler(async ({ context, data }) => {
    await acesso(context.userId, "integracoes_bancarias_excluir");
    return emTransacao(async (sql) => {
      const usada = (
        await sql`select count(*)::int as n from cd_cobrancas_bancarias where integracao_id = ${data.id}`
      )[0];
      if (Number(usada.n)) throw new Error("Esta integração já emitiu cobranças. Inative em vez de excluir.");
      await sql`update cd_contas_bancarias set integracao_id = null where integracao_id = ${data.id}`;
      await sql`delete from cd_webhook_eventos where integracao_id = ${data.id}`;
      await sql`delete from cd_integracoes_bancarias where id = ${data.id}`;
      return { ok: true };
    });
  });

// ---------- uso pelo Financeiro (sem credenciais) ----------
export const opcoesIntegracao = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await acesso(context.userId, ["contas_bancarias", "contas_receber"]);
    const sql = await getSql();
    const rows = await sql`select id, nome, provedor, ativo from cd_integracoes_bancarias order by nome`;
    return rows.map((r) => ({
      id: Number(r.id),
      nome: String(r.nome),
      provedor: String(r.provedor),
      ativo: Boolean(r.ativo),
      recursos: provedorPorId(r.provedor)?.recursos ?? [],
    }));
  });

// emite uma cobrança (boleto com Pix ou Pix) para um título; usado por "Cobrar" e por "todas as parcelas"
export async function cobrarTitulo(sql, integ, receberId, tipo, userId) {
  const { adaptador } = await import("@/lib/bancos/index.server");
  const a = adaptador(integ.provedor);
  const t = (
    await sql`
    select r.*, r.vencimento::text as venc, c.nome as cnome, c.documento, c.endereco, c.numero, c.bairro, c.municipio,
           c.uf, c.cep, c.email, c.telefone
    from cd_contas_receber r left join cd_clientes c on c.id = r.cliente_id where r.id = ${receberId}`
  )[0];
  if (!t) throw new Error("Título não encontrado.");
  if (!["aberto", "parcial"].includes(t.status)) throw new Error("Só títulos em aberto podem ser cobrados.");
  const ativa = (
    await sql`select 1 from cd_cobrancas_bancarias where receber_id = ${t.id} and situacao not in ('cancelada', 'paga') limit 1`
  )[0];
  if (ativa) throw new Error("Este título já tem cobrança emitida no banco.");
  const valor = Math.round((Number(t.valor) - Number(t.valor_recebido)) * 100) / 100;
  const pagador = {
    nome: String(t.cnome || t.cliente_nome || ""),
    documento: String(t.documento || t.cliente_doc || ""),
    endereco: String(t.endereco ?? ""),
    numero: String(t.numero ?? ""),
    bairro: String(t.bairro ?? ""),
    cidade: String(t.municipio ?? ""),
    uf: String(t.uf ?? ""),
    cep: String(t.cep ?? ""),
    email: String(t.email ?? ""),
    telefone: String(t.telefone ?? ""),
  };
  if (tipo === "boleto") {
    if (!a.gerarBoleto) throw new Error("Este provedor não emite boleto.");
    if (!pagador.documento || !pagador.cep || !pagador.cidade || !pagador.uf)
      throw new Error(
        "Para boleto, o cliente precisa de CPF/CNPJ e endereço completo (CEP, cidade e UF) no cadastro.",
      );
  } else if (tipo === "link") {
    if (!a.gerarLink) throw new Error("Este provedor não gera link de pagamento.");
  } else if (!a.gerarPix) throw new Error("Este provedor não gera Pix.");
  const hojeIso = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const cred = await credenciaisDe(sql, integ.id);
  const descricao =
    t.total_parcelas > 1 ? `${t.descricao} PARCELA ${t.parcela}/${t.total_parcelas}` : String(t.descricao);
  // rev.78: link de pagamento leva a URL do aviso (com token) quando o sistema está em HTTPS público
  let webhookUrl = "";
  if (tipo === "link" && acessoPublico().publico) {
    const { decifrarTexto } = await import("@/lib/segredos.server");
    const w = (
      await sql`select webhook_token_cifrado from cd_integracoes_bancarias where id = ${integ.id}`
    )[0];
    if (w?.webhook_token_cifrado) webhookUrl = urlWebhook(integ.id, decifrarTexto(w.webhook_token_cifrado));
  }
  // rev.81: multa e juros da regra do cliente (CPF/CNPJ) vão no boleto
  let encargos = { multaPct: 0, jurosMesPct: 0 };
  if (tipo === "boleto") {
    const { garantirTaxaLegal, regraDo } = await import("@/lib/encargos.server");
    const cfg = await garantirTaxaLegal(sql);
    if (cfg.enviarBanco) {
      const r = regraDo(cfg, pagador.documento);
      encargos = { multaPct: r.multaPct, jurosMesPct: r.jurosMesPct };
      // a Cora aceita no máximo 2% de multa e 1% ao mês de juros
      if (integ.provedor === "cora")
        encargos = {
          multaPct: Math.min(2, encargos.multaPct),
          jurosMesPct: Math.min(1, encargos.jurosMesPct),
        };
    }
  }
  const gerada =
    tipo === "link"
      ? await a.gerarLink!(cred, integ.ambiente, {
          valor,
          descricao,
          pagador,
          seuNumero: `R${t.id}`,
          webhookUrl,
        })
      : tipo === "boleto"
        ? await a.gerarBoleto!(cred, integ.ambiente, {
            seuNumero: `R${t.id}`,
            valor,
            vencimento: String(t.venc) < hojeIso ? hojeIso : String(t.venc),
            pagador,
            descricao,
            encargos,
          })
        : await a.gerarPix!(cred, integ.ambiente, { valor, descricao, pagador, seuNumero: `R${t.id}` });
  await sql`
    insert into cd_cobrancas_bancarias (integracao_id, receber_id, tipo, externo_id, seu_numero, valor, vencimento,
      linha_digitavel, pix_copia_cola, link_url, usuario_id, multa_pct, juros_pct)
    values (${integ.id}, ${t.id}, ${tipo}, ${gerada.externoId}, ${`R${t.id}`}, ${valor}, ${t.venc},
            ${gerada.linhaDigitavel ?? ""}, ${gerada.pixCopiaECola ?? ""}, ${gerada.linkUrl ?? ""}, ${userId},
            ${encargos.multaPct}, ${Math.round(encargos.jurosMesPct * 1e4) / 1e4})
  `;
  return {
    ...gerada,
    parcela: Number(t.parcela),
    totalParcelas: Number(t.total_parcelas),
    vencimento: String(t.venc),
  };
}

async function integracaoAtiva(sql, id) {
  const integ = (
    await sql`select id, provedor, ambiente, ativo from cd_integracoes_bancarias where id = ${id}`
  )[0];
  if (!integ?.ativo) throw new Error("Escolha uma integração bancária ativa.");
  return integ;
}

export const gerarCobranca = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({
    receberId: Number(input?.receberId) || 0,
    integracaoId: Number(input?.integracaoId) || 0,
    tipo: input?.tipo === "pix" ? "pix" : input?.tipo === "link" ? "link" : "boleto",
  }))
  .handler(async ({ context, data }) => {
    const who = await acesso(context.userId, "contas_receber_cobrar");
    const sql = await getSql();
    return cobrarTitulo(
      sql,
      await integracaoAtiva(sql, data.integracaoId),
      data.receberId,
      data.tipo,
      who.userId,
    );
  });

// rev.74: boleto parcelado — um boleto para cada parcela em aberto da venda (cada um com o seu vencimento)
export const gerarBoletosVenda = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({
    receberId: Number(input?.receberId) || 0,
    integracaoId: Number(input?.integracaoId) || 0,
  }))
  .handler(async ({ context, data }) => {
    const who = await acesso(context.userId, "contas_receber_cobrar");
    const sql = await getSql();
    const integ = await integracaoAtiva(sql, data.integracaoId);
    const base = (await sql`select orcamento_id from cd_contas_receber where id = ${data.receberId}`)[0];
    if (!base?.orcamento_id) throw new Error("Este título não é de uma venda parcelada.");
    const titulos = await sql`
      select r.id from cd_contas_receber r
      where r.orcamento_id = ${base.orcamento_id} and r.status in ('aberto', 'parcial')
        and not exists (select 1 from cd_cobrancas_bancarias b where b.receber_id = r.id and b.situacao not in ('cancelada', 'paga'))
      order by r.parcela`;
    if (!titulos.length) throw new Error("Todas as parcelas em aberto já têm boleto emitido.");
    const emitidos = [];
    const falhas = [];
    // um por vez: se o banco recusar uma parcela, as anteriores continuam emitidas e a mensagem diz qual falhou
    for (const t of titulos) {
      try {
        emitidos.push(await cobrarTitulo(sql, integ, t.id, "boleto", who.userId));
      } catch (err) {
        falhas.push(err instanceof Error ? err.message : "falhou");
        break;
      }
    }
    return { emitidos, falhas };
  });

export const listCobrancas = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input) => ({ receberId: Number(input?.receberId) || 0 }))
  .handler(async ({ context, data }) => {
    await acesso(context.userId, "contas_receber");
    const sql = await getSql();
    const rows = await sql`
      select b.*, i.nome as integracao from cd_cobrancas_bancarias b
      join cd_integracoes_bancarias i on i.id = b.integracao_id
      where b.receber_id = ${data.receberId} order by b.id desc`;
    return rows.map((b) => ({
      id: Number(b.id),
      integracao: String(b.integracao),
      tipo: String(b.tipo),
      externoId: String(b.externo_id),
      valor: Number(b.valor),
      situacao: String(b.situacao),
      linhaDigitavel: String(b.linha_digitavel ?? ""),
      pixCopiaECola: String(b.pix_copia_cola ?? ""),
      linkUrl: String(b.link_url ?? ""),
      em: new Date(b.created_at).toISOString(),
    }));
  });
