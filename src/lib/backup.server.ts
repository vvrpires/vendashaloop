// rev.59: backup e restauração portáveis entre PostgreSQL local e Supabase (nos dois sentidos).
//
// Formato: JSON compactado com gzip (.json.gz)
//   { "cabecalho": { formato, versao, criadoEm, origem, migracoes[], contagem{} },
//     "tabelas": { "<tabela>": [ { coluna: valor, ... }, ... ], ... } }
// - Só as tabelas do sistema no schema public (sem _migrations, session e verification).
// - Exportado com json_agg e restaurado com json_populate_recordset: SQL padrão do PostgreSQL,
//   sem pg_dump, sem comandos de superusuário (funciona com o usuário postgres do Supabase).
// - Restauração: numa transação só (se algo falhar, nada muda), na ordem das chaves estrangeiras,
//   só com as colunas que existem nos dois lados, e reajusta as sequências dos IDs.
import { gunzipSync, gzipSync } from "node:zlib";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type Consulta = (texto: string, params?: unknown[]) => Promise<Record<string, any>[]>;

export const FORMATO = "haloop-vendas-backup";
// backups_registro fica de fora: o histórico de backups do servidor não volta no tempo numa restauração
const FORA = ["_migrations", "session", "verification", "cd_backups_registro"];
// rev.62: nomes antigos (backups da rev.59/60, formato 1) -> nomes com prefixo cd_
export const NOMES_ANTIGOS: Record<string, string> = {
  clientes: "cd_clientes",
  orcamentos: "cd_orcamentos",
  produtos: "cd_produtos",
  produtos_fornecedor: "cd_produtos_fornecedor",
  estoque_movimentos: "cd_estoque_movimentos",
  notas_entrada: "cd_nfe_entrada",
  notas_fiscais: "cd_notas_fiscais",
  inutilizacoes: "cd_inutilizacoes",
  empresa: "cd_empresa",
  profiles: "cd_usuarios",
  grupos: "cd_perfis",
  temas: "cd_temas",
  backups_registro: "cd_backups_registro",
};
const nomeAtual = (t: string) => NOMES_ANTIGOS[t] ?? t;
const id = (nome: string) => `"${String(nome).replace(/"/g, '""')}"`;

export function modoDoBanco(url: string): "local" | "nuvem" | "externo" | "" {
  try {
    const host = new URL(url).hostname;
    if (/supabase\.(co|com)$/.test(host)) return "nuvem";
    if (["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) return "local";
    return "externo";
  } catch {
    return "";
  }
}

async function tabelasDoSistema(q: Consulta) {
  const rows = await q(
    `select table_name from information_schema.tables
     where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`,
  );
  return rows.map((r) => String(r.table_name)).filter((t) => !FORA.includes(t));
}
async function migracoesAplicadas(q: Consulta) {
  try {
    return (await q("select name from _migrations order by name")).map((r) => String(r.name));
  } catch {
    return [];
  }
}

export async function gerarBackup(q: Consulta, origem: string) {
  const tabelas = await tabelasDoSistema(q);
  const contagem: Record<string, number> = {};
  const partes: string[] = [];
  for (const t of tabelas) {
    const r = (
      await q(`select coalesce(json_agg(x), '[]'::json)::text as j, count(*)::int as n from ${id(t)} x`)
    )[0];
    contagem[t] = Number(r.n);
    partes.push(`${JSON.stringify(t)}:${r.j}`);
  }
  const cabecalho = {
    formato: FORMATO,
    versao: 2, // 2 = tabelas com prefixo cd_ (rev.62)
    criadoEm: new Date().toISOString(),
    origem,
    migracoes: await migracoesAplicadas(q),
    contagem,
  };
  const texto = `{"cabecalho":${JSON.stringify(cabecalho)},"tabelas":{${partes.join(",")}}}`;
  return { cabecalho, arquivo: gzipSync(Buffer.from(texto, "utf8"), { level: 9 }) };
}

export function lerBackup(arquivo: Buffer) {
  let texto: string;
  try {
    texto = (arquivo[0] === 0x1f && arquivo[1] === 0x8b ? gunzipSync(arquivo) : arquivo).toString("utf8");
  } catch {
    throw new Error("Arquivo de backup corrompido (não consegui descompactar).");
  }
  let dados;
  try {
    dados = JSON.parse(texto);
  } catch {
    throw new Error("Esse arquivo não é um backup do sistema.");
  }
  if (dados?.cabecalho?.formato !== FORMATO || typeof dados.tabelas !== "object")
    throw new Error("Esse arquivo não é um backup do sistema de vendas.");
  // backup antigo (formato 1, antes do prefixo cd_): traz para os nomes atuais
  const renomear = (obj) => Object.fromEntries(Object.entries(obj ?? {}).map(([t, v]) => [nomeAtual(t), v]));
  dados.tabelas = renomear(dados.tabelas);
  dados.cabecalho.contagem = renomear(dados.cabecalho.contagem);
  // rev.65: backup antigo com o e-mail (SMTP) dentro de cd_empresa -> cd_config_email
  const emp = dados.tabelas.cd_empresa?.[0];
  if (!dados.tabelas.cd_config_email && emp && "smtp_host" in emp) {
    dados.tabelas.cd_config_email = [
      {
        id: 1,
        host: emp.smtp_host ?? "",
        porta: emp.smtp_porta ?? 465,
        seguranca: emp.smtp_seguranca ?? "ssl",
        usuario: emp.smtp_usuario ?? "",
        senha: emp.smtp_senha ?? "",
        remetente_nome: emp.smtp_remetente_nome ?? "",
        remetente_email: emp.smtp_remetente_email ?? "",
        testado_em: emp.smtp_testado_em ?? null,
      },
    ];
    dados.cabecalho.contagem.cd_config_email = 1;
  }
  return dados as {
    cabecalho: {
      criadoEm: string;
      origem: string;
      migracoes: string[];
      contagem: Record<string, number>;
      versao: number;
    };
    tabelas: Record<string, Record<string, unknown>[]>;
  };
}

// ordem de inserção: primeiro as tabelas referenciadas (pais), depois as que apontam para elas
async function ordemPorChaves(q: Consulta, tabelas: string[]) {
  const fks = await q(
    `select c.conrelid::regclass::text as filha, c.confrelid::regclass::text as pai
     from pg_constraint c join pg_namespace n on n.oid = c.connamespace
     where c.contype = 'f' and n.nspname = 'public'`,
  );
  const limpa = (nome: string) => nome.replace(/^public\./, "").replace(/^"|"$/g, "");
  const pais = new Map(tabelas.map((t) => [t, new Set<string>()]));
  for (const fk of fks) {
    const filha = limpa(fk.filha);
    const pai = limpa(fk.pai);
    if (filha !== pai && pais.has(filha) && pais.has(pai)) pais.get(filha)?.add(pai);
  }
  const ordem: string[] = [];
  const feito = new Set<string>();
  const visitar = (t: string, caminho: Set<string>) => {
    if (feito.has(t) || caminho.has(t)) return;
    caminho.add(t);
    for (const p of pais.get(t) ?? []) visitar(p, caminho);
    feito.add(t);
    ordem.push(t);
  };
  for (const t of tabelas) visitar(t, new Set());
  return ordem;
}

/** Restaura o backup no banco de `q` (que já deve estar dentro de uma transação). */
export async function restaurarBackup(q: Consulta, dados: ReturnType<typeof lerBackup>) {
  const aplicadas = await migracoesAplicadas(q);
  const faltando = (dados.cabecalho.migracoes ?? []).filter((m) => !aplicadas.includes(m));
  if (faltando.length)
    throw new Error(
      `Este backup é de uma versão mais nova do sistema (${faltando[faltando.length - 1]}). Atualize o sistema antes de restaurar.`,
    );
  const alvo = await tabelasDoSistema(q);
  if (alvo.length) await q(`truncate table ${alvo.map(id).join(", ")} restart identity cascade`);
  // a sessão e as verificações apontam para os usuários: saem junto (todos entram de novo)
  await q(`truncate table ${["session", "verification"].map(id).join(", ")}`).catch(() => undefined);
  let registros = 0;
  for (const t of await ordemPorChaves(q, alvo)) {
    const linhas = dados.tabelas[t];
    if (!Array.isArray(linhas) || !linhas.length) continue;
    const colunasAlvo = new Set(
      (
        await q(
          `select column_name from information_schema.columns
           where table_schema = 'public' and table_name = $1 and is_generated = 'NEVER'`,
          [t],
        )
      ).map((r) => String(r.column_name)),
    );
    const colunas = Object.keys(linhas[0]).filter((c) => colunasAlvo.has(c));
    if (!colunas.length) continue;
    const lista = colunas.map(id).join(", ");
    for (let i = 0; i < linhas.length; i += 500) {
      const lote = linhas.slice(i, i + 500);
      await q(
        `insert into ${id(t)} (${lista}) select ${lista} from json_populate_recordset(null::${id(t)}, $1::json)`,
        [JSON.stringify(lote)],
      );
    }
    registros += linhas.length;
  }
  // sequências dos IDs (serial/bigserial) continuam do maior ID restaurado
  const seqs = await q(
    `select table_name, column_name, pg_get_serial_sequence(quote_ident(table_name), column_name) as seq
     from information_schema.columns where table_schema = 'public'`,
  );
  for (const s of seqs) {
    if (!s.seq || !alvo.includes(String(s.table_name))) continue;
    await q(
      `select setval($1, coalesce((select max(${id(s.column_name)}) from ${id(s.table_name)}), 0) + 1, false)`,
      [s.seq],
    );
  }
  // rev.65: backup anterior à 0032 — dá as permissões das telas novas a quem já tinha o equivalente
  if (!(dados.cabecalho.migracoes ?? []).includes("0032_financeiro_ti.sql")) {
    await q(
      `update cd_perfis set permissoes = trim(both ',' from permissoes || ',emissao_nf')
       where (',' || permissoes || ',') like '%,orcamentos_nota,%' and (',' || permissoes || ',') not like '%,emissao_nf,%'`,
    );
    await q(
      `update cd_perfis set permissoes = trim(both ',' from permissoes || ',rel_ti')
       where lower(nome) = 'administrador' and (',' || permissoes || ',') not like '%,rel_ti,%'`,
    );
  }
  await q(`insert into cd_config_email (id) values (1) on conflict (id) do nothing`).catch(() => undefined);
  return { tabelas: Object.keys(dados.tabelas).length, registros };
}

export function nomeBackup(prefixo = "backup") {
  const agora = new Date()
    .toLocaleString("sv-SE", { timeZone: "America/Araguaina" })
    .replace(/[: ]/g, "-")
    .slice(0, 16);
  return `haloop-${prefixo}-${agora}.json.gz`;
}

// cópia no servidor (pasta backups/ da instalação); guarda as 20 mais novas
export async function guardarNoServidor(nome: string, arquivo: Buffer) {
  const pasta = join(process.cwd(), "backups");
  await mkdir(pasta, { recursive: true, mode: 0o700 });
  await writeFile(join(pasta, nome), arquivo, { mode: 0o600 });
  const arquivos = await Promise.all(
    (await readdir(pasta))
      .filter((f) => f.endsWith(".json.gz"))
      .map(async (f) => ({ f, quando: (await stat(join(pasta, f))).mtimeMs })),
  );
  arquivos.sort((a, b) => a.quando - b.quando);
  for (const { f } of arquivos.slice(0, Math.max(0, arquivos.length - 20)))
    await rm(join(pasta, f)).catch(() => undefined);
  return join(pasta, nome);
}
