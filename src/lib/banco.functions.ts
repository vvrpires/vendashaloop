import { createServerFn } from "@tanstack/react-start";
import { access, readFile, rename, writeFile } from "node:fs/promises";
import { authMiddleware } from "@/lib/auth/middleware";
import { emTransacao, getSql } from "@/lib/db";
import { pendingMigrations } from "../../scripts/migration-plan.mjs";

const migrations = import.meta.glob("/migrations/*.sql", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const ENV_FILE = "/opt/haloop-vendas/.env";
// rev.60: endereço do banco local preparado pelo banco-local.sh (a senha não passa pelo navegador)
const BANCO_LOCAL = "/opt/haloop-vendas/.banco-local";
async function urlLocalPreparada() {
  const texto = await readFile(BANCO_LOCAL, "utf8").catch(() => "");
  const linha = texto.split("\n").find((l) => l.startsWith("DATABASE_URL_LOCAL="));
  return linha
    ? linha
        .slice("DATABASE_URL_LOCAL=".length)
        .trim()
        .replace(/^'(.*)'$/, "$1")
    : "";
}
// destino da troca: { tipo: "nuvem", url } | { tipo: "local" } (preparado) | { tipo: "local", manual: {...} }
function lerAlvo(input) {
  const tipo = input?.tipo === "local" ? "local" : "nuvem";
  if (tipo === "nuvem") return { tipo, url: enderecoValido(String(input?.url ?? "")), manual: null };
  const m = input?.manual;
  if (!m) return { tipo, url: "", manual: null };
  const host = String(m.host ?? "").trim() || "127.0.0.1";
  const porta = Math.trunc(Number(m.porta) || 5432);
  const banco = String(m.banco ?? "").trim();
  const usuario = String(m.usuario ?? "").trim();
  const senha = String(m.senha ?? "");
  if (!/^[A-Za-z0-9.-]+$/.test(host)) throw new Error("Servidor do banco inválido.");
  if (porta < 1 || porta > 65535) throw new Error("Porta inválida.");
  if (!/^[A-Za-z0-9_]+$/.test(banco) || !/^[A-Za-z0-9_]+$/.test(usuario))
    throw new Error("Informe o nome do banco e o usuário (letras, números e _).");
  if (!senha) throw new Error("Informe a senha do banco local.");
  const url = `postgresql://${encodeURIComponent(usuario)}:${encodeURIComponent(senha)}@${host}:${porta}/${banco}`;
  return { tipo, url, manual: true };
}
async function resolverUrl(alvo) {
  if (alvo.url) return alvo.url;
  const url = await urlLocalPreparada();
  if (!url)
    throw new Error(
      "O banco local ainda não foi preparado. No servidor, rode: bash /opt/haloop-vendas/banco-local.sh",
    );
  return url;
}
async function latencia(url) {
  const inicio = Date.now();
  const c = await abrirCliente(url);
  try {
    await c.q("select 1");
    return Date.now() - inicio;
  } finally {
    await c.fim();
  }
}
function destinoDe(url) {
  try {
    const parsed = new URL(url);
    const porta = parsed.port || "5432";
    const nome = parsed.pathname.replace(/^\//, "") || "postgres";
    return `${parsed.hostname}:${porta}/${nome}`;
  } catch {
    return "";
  }
}
function enderecoValido(url) {
  const limpo = url.trim();
  if (!/^postgres(ql)?:\/\//i.test(limpo))
    throw new Error("Cole o endereço do Supabase que começa com postgresql://");
  if (limpo.length > 2e3 || /\s/.test(limpo))
    throw new Error("O endereço do banco está incompleto ou tem espaço no meio.");
  let parsed;
  try {
    parsed = new URL(limpo);
  } catch {
    throw new Error("Esse endereço não é um link válido do Postgres.");
  }
  if (!parsed.hostname || !parsed.username || !parsed.password)
    throw new Error("O endereço precisa ter usuário e senha, como o URI do Supabase.");
  return limpo;
}
async function exigirAdmin(userId) {
  if (
    (await (await getSql())`select role from cd_usuarios where user_id = ${userId}`)[0]?.role !== "superadmin"
  )
    throw new Error("Apenas o administrador do sistema pode alterar o banco.");
}
async function aplicarMigrations(url) {
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({
    connectionString: url,
    max: 1,
    connectionTimeoutMillis: 12e3,
    ssl: url.includes("supabase") ? { rejectUnauthorized: false } : undefined,
  });
  const client = await pool.connect();
  try {
    await client.query("select 1");
    await client.query(
      "create table if not exists _migrations (name text primary key, applied_at timestamptz not null default now())",
    );
    const applied = (await client.query("select name from _migrations")).rows.map((row) => row.name);
    for (const { name, path } of pendingMigrations(Object.keys(migrations), applied)) {
      const text = migrations[path];
      try {
        await client.query("begin");
        await client.query(text);
        await client.query("insert into _migrations (name) values ($1)", [name]);
        await client.query("commit");
      } catch (err) {
        try {
          await client.query("rollback");
        } catch {}
        const detalhe = err instanceof Error ? err.message : "falha ao preparar as tabelas";
        throw new Error(`Conectou, mas não consegui preparar o banco: ${detalhe}`);
      }
    }
  } finally {
    client.release();
    await pool.end();
  }
}
function linhaEnv(url) {
  return `DATABASE_URL='${url.replace(/'/g, `'\\''`)}'`;
}
async function gravarEnv(url) {
  const atual = await readFile(ENV_FILE, "utf8").catch(() => "");
  if (!atual) throw new Error("Não encontrei a configuração do servidor para gravar o banco.");
  const linhas = atual.split("\n").filter((linha) => !linha.startsWith("DATABASE_URL="));
  while (linhas.length && linhas[linhas.length - 1] === "") linhas.pop();
  linhas.unshift(linhaEnv(url));
  const novo = `${linhas.join("\n")}\n`;
  const temporario = `${ENV_FILE}.tmp`;
  await writeFile(temporario, novo, { mode: 384 });
  await rename(temporario, ENV_FILE);
}
async function bancoAtualResponde() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return false;
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({
    connectionString: url,
    max: 1,
    connectionTimeoutMillis: 8e3,
    ssl: url.includes("supabase") ? { rejectUnauthorized: false } : undefined,
  });
  try {
    const client = await pool.connect();
    try {
      await client.query("select 1");
      return true;
    } finally {
      client.release();
    }
  } catch {
    return false;
  } finally {
    await pool.end().catch(() => undefined);
  }
}
export const statusBanco = createServerFn({ method: "GET" }).handler(async () => {
  return { conectado: await bancoAtualResponde() };
});
export const conectarBanco = createServerFn({ method: "POST" })
  .validator((input) => {
    return {
      url: enderecoValido(typeof input === "object" && input && "url" in input ? String(input.url) : ""),
    };
  })
  .handler(async ({ data }) => {
    if (await bancoAtualResponde()) throw new Error("O banco já está conectado.");
    await access(ENV_FILE).catch(() => {
      throw new Error("Abra o sistema no servidor da empresa para gravar o banco.");
    });
    await aplicarMigrations(data.url);
    await gravarEnv(data.url);
    setTimeout(() => {
      process.exit(0);
    }, 1200);
    return { ok: true };
  });
// rev.59: Configuração › Banco de Dados -------------------------------------------------------

async function abrirCliente(url) {
  const { default: pg } = await import("pg");
  const client = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: 12e3,
    ssl: url.includes("supabase") ? { rejectUnauthorized: false } : undefined,
  });
  try {
    await client.connect();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/password authentication failed/i.test(msg)) throw new Error("O banco recusou o usuário ou a senha.");
    if (/ENOTFOUND|getaddrinfo/i.test(msg))
      throw new Error("Não encontrei esse servidor de banco. Confira o endereço.");
    if (/timeout|ETIMEDOUT|ECONNREFUSED/i.test(msg))
      throw new Error(
        "O servidor do banco não respondeu. Confira o endereço e a porta (Supabase: Session pooler, 5432).",
      );
    throw new Error(`Não consegui conectar ao banco: ${msg.slice(0, 160)}`);
  }
  const q = async (texto, params = []) => (await client.query(texto, params)).rows;
  return { q, fim: () => client.end().catch(() => undefined) };
}
async function registrar(sqlOuQ, tipo, dados) {
  const q = typeof sqlOuQ === "function" && !("query" in sqlOuQ) ? sqlOuQ : (t, p) => sqlOuQ.query(t, p);
  await q(
    `insert into cd_backups_registro (tipo, arquivo, tamanho, registros, detalhe, usuario_id) values ($1, $2, $3, $4, $5, $6)`,
    [
      tipo,
      dados.arquivo ?? "",
      dados.tamanho ?? 0,
      dados.registros ?? 0,
      dados.detalhe ?? "",
      String(dados.usuario ?? ""),
    ],
  ).catch(() => undefined);
}
const totalDe = (contagem) => Object.values(contagem ?? {}).reduce((s, n) => s + Number(n || 0), 0);
function resumoCabecalho(c) {
  return {
    criadoEm: c.criadoEm,
    origem: c.origem,
    tabelas: Object.keys(c.contagem ?? {}).length,
    registros: totalDe(c.contagem),
    principais: [
      "cd_clientes",
      "cd_produtos",
      "cd_orcamentos",
      "cd_notas_fiscais",
      "cd_estoque_movimentos",
      "user",
    ]
      .filter((t) => t in (c.contagem ?? {}))
      .map((t) => ({ tabela: t, total: Number(c.contagem[t]) })),
    ultimaMigracao: (c.migracoes ?? []).slice(-1)[0] ?? "",
  };
}

export const getBanco = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await exigirAdmin(context.userId);
    const url = process.env.DATABASE_URL?.trim() ?? "";
    const { modoDoBanco } = await import("@/lib/backup.server");
    const sql = await getSql();
    const info = (
      await sql`
        select split_part(version(), ' ', 2) as versao, pg_size_pretty(pg_database_size(current_database())) as tamanho,
               (select count(*)::int from cd_clientes) as clientes, (select count(*)::int from cd_produtos) as produtos,
               (select count(*)::int from cd_orcamentos) as orcamentos, (select count(*)::int from cd_notas_fiscais) as notas
      `
    )[0];
    const ultimo = async (tipo) => {
      const r = (
        await sql`select created_at, arquivo, registros from cd_backups_registro where tipo = ${tipo}
                  order by id desc limit 1`.catch(() => [])
      )[0];
      return r
        ? { quando: new Date(r.created_at).toISOString(), arquivo: r.arquivo, registros: r.registros }
        : null;
    };
    return {
      destino: destinoDe(url),
      configurado: Boolean(url),
      modo: modoDoBanco(url),
      versao: String(info?.versao ?? ""),
      tamanho: String(info?.tamanho ?? ""),
      totais: {
        clientes: info?.clientes ?? 0,
        produtos: info?.produtos ?? 0,
        orcamentos: info?.orcamentos ?? 0,
        notas: info?.notas ?? 0,
      },
      conectado: true,
      latenciaMs: await latencia(url).catch(() => 0),
      bancoLocal: await (async () => {
        const local = await urlLocalPreparada();
        return {
          preparado: Boolean(local),
          destino: destinoDe(local),
          emUso: Boolean(local) && local === url,
        };
      })(),
      acesso: String(process.env.BETTER_AUTH_URL ?? ""),
      ipsInternos: Object.values((await import("node:os")).networkInterfaces())
        .flat()
        .filter((i) => i && i.family === "IPv4" && !i.internal)
        .map((i) => i.address),
      ultimoBackup: await ultimo("backup"),
      ultimaRestauracao: await ultimo("restauracao"),
      pastaBackups: `${process.cwd()}/backups`,
    };
  });

export const gerarBackupBanco = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await exigirAdmin(context.userId);
    const { gerarBackup, guardarNoServidor, modoDoBanco, nomeBackup } = await import("@/lib/backup.server");
    const sql = await getSql();
    const { cabecalho, arquivo } = await gerarBackup(
      (t, p) => sql.query(t, p),
      modoDoBanco(process.env.DATABASE_URL ?? "") || "local",
    );
    const nome = nomeBackup("backup");
    await guardarNoServidor(nome, arquivo).catch(() => undefined);
    await registrar(sql, "backup", {
      arquivo: nome,
      tamanho: arquivo.length,
      registros: totalDe(cabecalho.contagem),
      usuario: context.userId,
    });
    return { nome, base64: arquivo.toString("base64"), resumo: resumoCabecalho(cabecalho) };
  });

const lerBase64 = (input) => {
  const b64 = String(input?.base64 ?? "");
  if (!b64) throw new Error("Escolha o arquivo de backup.");
  if (b64.length > 280e6) throw new Error("Arquivo de backup grande demais (máximo 200 MB).");
  return Buffer.from(b64, "base64");
};

export const analisarBackup = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({ arquivo: lerBase64(input) }))
  .handler(async ({ context, data }) => {
    await exigirAdmin(context.userId);
    const { lerBackup } = await import("@/lib/backup.server");
    return resumoCabecalho(lerBackup(data.arquivo).cabecalho);
  });

export const restaurarBackupBanco = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    if (
      String(input?.confirmacao ?? "")
        .trim()
        .toUpperCase() !== "RESTAURAR"
    )
      throw new Error("Digite RESTAURAR para confirmar.");
    return { arquivo: lerBase64(input), nomeArquivo: String(input?.nomeArquivo ?? "").slice(0, 120) };
  })
  .handler(async ({ context, data }) => {
    await exigirAdmin(context.userId);
    const b = await import("@/lib/backup.server");
    const dados = b.lerBackup(data.arquivo);
    const sql = await getSql();
    // antes de apagar qualquer coisa, guarda o banco atual no servidor
    const atual = await b.gerarBackup(
      (t, p) => sql.query(t, p),
      b.modoDoBanco(process.env.DATABASE_URL ?? "") || "local",
    );
    const copia = b.nomeBackup("antes-de-restaurar");
    const caminho = await b.guardarNoServidor(copia, atual.arquivo);
    const r = await emTransacao(async (tx) => {
      const feito = await b.restaurarBackup((t, p) => tx.query(t, p), dados);
      await registrar(tx, "restauracao", {
        arquivo: data.nomeArquivo,
        tamanho: data.arquivo.length,
        registros: feito.registros,
        detalhe: `backup de ${dados.cabecalho.criadoEm} (${dados.cabecalho.origem}); cópia anterior: ${copia}`,
        usuario: context.userId,
      });
      return feito;
    });
    return { ...r, copiaAnterior: caminho };
  });

export const testarBanco = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(lerAlvo)
  .handler(async ({ context, data }) => {
    await exigirAdmin(context.userId);
    const { modoDoBanco } = await import("@/lib/backup.server");
    const url = await resolverUrl(data);
    const inicio = Date.now();
    const c = await abrirCliente(url);
    try {
      const versao = String((await c.q("select split_part(version(), ' ', 2) as v"))[0]?.v ?? "");
      return {
        ok: true,
        versao,
        latenciaMs: Date.now() - inicio,
        modo: modoDoBanco(url),
        destino: destinoDe(url),
        emUso: url === (process.env.DATABASE_URL?.trim() ?? ""),
        registros: await registrosDoSistema(c.q),
      };
    } finally {
      await c.fim();
    }
  });
// quantos registros de cadastro/venda o banco já tem (0 = banco novo ou vazio)
async function registrosDoSistema(q) {
  let total = 0;
  // banco ainda com os nomes antigos (antes da rev.62) também conta
  for (const [t, antigo] of [
    ["cd_clientes", "clientes"],
    ["cd_produtos", "produtos"],
    ["cd_orcamentos", "orcamentos"],
    ["cd_notas_fiscais", "notas_fiscais"],
  ]) {
    const r = await q(`select count(*)::int as n from ${t}`)
      .catch(() => q(`select count(*)::int as n from ${antigo}`))
      .catch(() => [{ n: 0 }]);
    total += Number(r[0]?.n ?? 0);
  }
  return total;
}

export const saveBanco = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    return {
      alvo: lerAlvo(input),
      copiarDados: Boolean(input?.copiarDados),
      substituir: Boolean(input?.substituir),
    };
  })
  .handler(async ({ context, data: pedido }) => {
    await exigirAdmin(context.userId);
    const data = { ...pedido, url: await resolverUrl(pedido.alvo) };
    await access(ENV_FILE).catch(() => {
      throw new Error(
        "Abra o sistema no servidor da empresa para gravar o banco. Nesta prévia o arquivo de configuração não existe.",
      );
    });
    const atual = process.env.DATABASE_URL?.trim() ?? "";
    await aplicarMigrations(data.url);
    // rev.59: leva os dados do banco atual para o novo (ex.: Local -> Supabase)
    if (data.copiarDados && atual !== data.url) {
      const b = await import("@/lib/backup.server");
      const c = await abrirCliente(data.url);
      try {
        const existentes = await registrosDoSistema(c.q);
        if (existentes > 0 && !data.substituir)
          throw new Error(
            `O banco novo já tem ${existentes} registros (clientes, produtos, orçamentos ou notas). Marque "Substituir os dados do banco novo" para continuar.`,
          );
        const sql = await getSql();
        const { cabecalho, arquivo } = await b.gerarBackup(
          (t, p) => sql.query(t, p),
          b.modoDoBanco(atual) || "local",
        );
        const nome = b.nomeBackup("antes-de-trocar-banco");
        await b.guardarNoServidor(nome, arquivo);
        await c.q("begin");
        try {
          const feito = await b.restaurarBackup(c.q, b.lerBackup(arquivo));
          await registrar(c.q, "troca_banco", {
            arquivo: nome,
            tamanho: arquivo.length,
            registros: feito.registros,
            detalhe: `dados copiados de ${destinoDe(atual)} (${b.modoDoBanco(atual)}) em ${cabecalho.criadoEm}`,
            usuario: context.userId,
          });
          await c.q("commit");
        } catch (err) {
          await c.q("rollback").catch(() => undefined);
          throw err;
        }
      } finally {
        await c.fim();
      }
    }
    if (atual === data.url)
      return {
        destino: destinoDe(data.url),
        reiniciando: false,
      };
    await gravarEnv(data.url);
    setTimeout(() => {
      process.exit(0);
    }, 1200);
    return {
      destino: destinoDe(data.url),
      reiniciando: true,
    };
  });
