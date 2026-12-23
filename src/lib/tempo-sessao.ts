// rev.48: tempo de sessão por inatividade (opções em minutos; 0 = sem limite).
export const OPCOES_SESSAO: [number, string][] = [
  [0, "Sem limite"],
  [15, "15 minutos"],
  [30, "30 minutos"],
  [60, "1 hora"],
  [120, "2 horas"],
  [240, "4 horas"],
  [480, "8 horas"],
  [720, "12 horas"],
  [1440, "24 horas"],
];

export function nomeTempoSessao(minutos: number | null | undefined): string {
  const achado = OPCOES_SESSAO.find(([valor]) => valor === Number(minutos));
  return achado ? achado[1] : `${minutos} minutos`;
}

export function minutosValidos(valor: unknown): number | null {
  if (valor === null || valor === undefined || valor === "") return null;
  const n = Number(valor);
  return OPCOES_SESSAO.some(([opcao]) => opcao === n) ? n : null;
}
