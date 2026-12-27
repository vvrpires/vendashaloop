// rev.67: controle de acesso com resposta HTTP correta (403) para os módulos novos (Financeiro, Integrações).
// Só no servidor: importar com `await import("@/lib/acesso.server")` dentro do handler.
import { setResponseStatus } from "@tanstack/react-start/server";
import { getSql } from "@/lib/db";
import { pode } from "@/lib/permissoes";

export class AcessoNegado extends Error {
  status = 403;
}

export function negar(mensagem = "Seu usuário não tem acesso a esta ação."): never {
  try {
    setResponseStatus(403);
  } catch {
    // fora de uma requisição (testes)
  }
  throw new AcessoNegado(mensagem);
}

export async function quem(userId) {
  const sql = await getSql();
  const row = (
    await sql`
    select p.user_id, p.role, p.ativo, p.name,
           (select coalesce(string_agg(pf.permissoes, ','), '') from cd_usuario_perfis up
              join cd_perfis pf on pf.id = up.perfil_id where up.user_id = p.user_id) as permissoes
    from cd_usuarios p where p.user_id = ${String(userId)}
  `
  )[0];
  if (!row || row.ativo === false) negar("Usuário sem acesso.");
  return {
    userId: String(row.user_id),
    nome: String(row.name ?? ""),
    role: String(row.role ?? ""),
    permissoes: String(row.permissoes ?? ""),
  };
}

export function tem(who, chave: string) {
  return pode(who.role, who.permissoes, chave);
}

/** Exige uma das chaves; sem nenhuma, responde 403. */
export async function exigirPermissao(userId, chaves: string | string[]) {
  const who = await quem(userId);
  const lista = Array.isArray(chaves) ? chaves : [chaves];
  if (!lista.some((c) => tem(who, c))) negar();
  return who;
}
