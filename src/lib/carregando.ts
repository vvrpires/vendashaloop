// rev.54: estado global do indicador de carregamento.
// Toda chamada ao servidor (funções do sistema e login) conta como "carregando" sozinha;
// as chamadas de fundo (checagem de sessão) passam o cabeçalho SILENCIOSO e não mostram nada.

export type EstadoCarregando = { ativos: number; mensagem: string };

let estado: EstadoCarregando = { ativos: 0, mensagem: "" };
const mensagens: string[] = [];
const padroes: string[] = [];
const mensagemAtual = () => mensagens[mensagens.length - 1] ?? padroes[padroes.length - 1] ?? "";
const ouvintes = new Set<() => void>();

function avisar() {
  for (const ouvinte of ouvintes) ouvinte();
}

export function assinarCarregando(ouvinte: () => void) {
  ouvintes.add(ouvinte);
  return () => ouvintes.delete(ouvinte);
}

export function lerCarregando(): EstadoCarregando {
  return estado;
}

const ESTADO_SERVIDOR: EstadoCarregando = { ativos: 0, mensagem: "" };
export function lerCarregandoServidor(): EstadoCarregando {
  return ESTADO_SERVIDOR;
}

export function iniciarCarregando(padrao = "") {
  if (padrao) padroes.push(padrao);
  estado = { ativos: estado.ativos + 1, mensagem: mensagemAtual() };
  avisar();
}

export function terminarCarregando(padrao = "") {
  if (padrao) padroes.splice(padroes.lastIndexOf(padrao), 1);
  estado = { ativos: Math.max(0, estado.ativos - 1), mensagem: mensagemAtual() };
  avisar();
}

/**
 * Mostra o carregamento com uma mensagem própria enquanto a tarefa roda
 * (ex.: comCarregando("Emitindo NF-e...", () => emitirNota(...))).
 */
export async function comCarregando<T>(mensagem: string, tarefa: () => Promise<T>): Promise<T> {
  mensagens.push(mensagem);
  iniciarCarregando();
  try {
    return await tarefa();
  } finally {
    mensagens.splice(mensagens.lastIndexOf(mensagem), 1);
    terminarCarregando();
  }
}

/** Cabeçalho para chamadas de fundo que não devem mostrar o carregamento. */
export const SILENCIOSO = { "x-silencioso": "1" };

/** Mensagem padrão da chamada, ou "" quando ela não deve mostrar o carregamento. */
function mensagemDaChamada(entrada: RequestInfo | URL, init?: RequestInit): string {
  const url = typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
  const cabecalhos = new Headers(init?.headers ?? (entrada instanceof Request ? entrada.headers : undefined));
  const metodo = String(init?.method ?? (entrada instanceof Request ? entrada.method : "GET")).toUpperCase();
  if (cabecalhos.get("x-silencioso")) return "";
  if (cabecalhos.get("x-tsr-serverFn")) return metodo === "GET" ? "Carregando..." : "Salvando...";
  if (url.includes("/api/auth/sign-in")) return "Entrando...";
  if (url.includes("/api/auth/sign-out")) return "Saindo...";
  if (url.includes("/api/auth/") && !url.includes("get-session")) return "Aguarde...";
  return "";
}

let instalado = false;
/** Faz o fetch do navegador contar as chamadas ao servidor. Roda uma vez, no navegador. */
export function instalarCarregandoNoFetch() {
  if (instalado || typeof window === "undefined") return;
  instalado = true;
  const original = window.fetch.bind(window);
  window.fetch = async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const padrao = mensagemDaChamada(entrada, init);
    if (!padrao) return original(entrada, init);
    iniciarCarregando(padrao);
    try {
      return await original(entrada, init);
    } finally {
      terminarCarregando(padrao);
    }
  };
}
