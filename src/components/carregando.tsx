import { useRouterState } from "@tanstack/react-router";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  assinarCarregando,
  instalarCarregandoNoFetch,
  lerCarregando,
  lerCarregandoServidor,
} from "@/lib/carregando";

/**
 * rev.54: indicador de carregamento global.
 * Pontos brancos girando em círculo sobre um fundo escuro semitransparente, com mensagem opcional.
 * Aparece sozinho em toda chamada ao servidor e na troca de telas. Enquanto há algo em andamento,
 * uma camada invisível bloqueia cliques (evita clique duplo); o desenho só aparece se demorar mais
 * de 250 ms, para não piscar nas respostas rápidas.
 */
const PONTOS = 8;

export function Spinner({ tamanho = 56 }: { tamanho?: number }) {
  return (
    <div className="haloop-spinner" style={{ width: tamanho, height: tamanho }} role="presentation">
      {Array.from({ length: PONTOS }, (_, i) => (
        <span
          key={i}
          style={{
            transform: `rotate(${(360 / PONTOS) * i}deg) translateY(-${tamanho / 2 - 5}px)`,
            animationDelay: `${(-1.2 / PONTOS) * (PONTOS - i)}s`,
          }}
        />
      ))}
    </div>
  );
}

export function CarregandoGlobal() {
  useEffect(() => instalarCarregandoNoFetch(), []);
  const estado = useSyncExternalStore(assinarCarregando, lerCarregando, lerCarregandoServidor);
  const trocandoTela = useRouterState({ select: (s) => s.status === "pending" });
  const ocupado = estado.ativos > 0 || trocandoTela;
  const [visivel, setVisivel] = useState(false);

  useEffect(() => {
    if (!ocupado) {
      setVisivel(false);
      return;
    }
    const espera = window.setTimeout(() => setVisivel(true), 250);
    return () => window.clearTimeout(espera);
  }, [ocupado]);

  if (!ocupado) return null;
  return (
    <div
      className={`haloop-carregando ${visivel ? "haloop-carregando-visivel" : ""}`}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      {visivel ? (
        <div className="flex flex-col items-center gap-4">
          <Spinner />
          <p className="text-sm font-medium text-white">{estado.mensagem || "Carregando..."}</p>
        </div>
      ) : null}
    </div>
  );
}
