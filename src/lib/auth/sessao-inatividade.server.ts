import { getSql } from "../db";

/**
 * rev.48: encerra a sessão parada por mais tempo que o permitido.
 * Vale o tempo do usuário; se não tiver, o do grupo; se não tiver, o do sistema (0 = sem limite).
 * `tocar` registra atividade agora (chamadas normais do sistema); a checagem periódica da tela não toca.
 * Devolve false quando a sessão expirou (ela é apagada) ou não existe mais.
 */
export async function sessaoAtiva(sessionId: string, tocar: boolean): Promise<boolean> {
  let sql;
  try {
    sql = await getSql();
  } catch {
    return true;
  }
  let linha;
  try {
    const rows = await sql`
      select coalesce(p.sessao_minutos, g.sessao_minutos, e.sessao_minutos, 0) as limite,
             extract(epoch from (now() - s.ultima_atividade)) as parado
      from "session" s
      left join cd_usuarios p on p.user_id = s."userId"
      left join cd_perfis g on g.id = p.grupo_id
      left join cd_empresa e on e.id = 1
      where s.id = ${sessionId}
    `;
    linha = rows[0];
  } catch {
    // coluna nova ainda não criada (migração pendente): não bloqueia ninguém
    return true;
  }
  if (!linha) return false;
  const limite = Number(linha.limite) || 0;
  const parado = Number(linha.parado) || 0;
  if (limite > 0 && parado > limite * 60) {
    await sql`delete from "session" where id = ${sessionId}`;
    return false;
  }
  if (tocar && parado > 30) await sql`update "session" set ultima_atividade = now() where id = ${sessionId}`;
  return true;
}
