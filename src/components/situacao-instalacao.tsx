import { Link } from "@tanstack/react-router";
import type { situacaoInstalacao } from "@/lib/instalacao.functions";

// rev.79: lista de checagens da instalação (assistente e Gestão de TI › Situação da instalação)

type Dados = Awaited<ReturnType<typeof situacaoInstalacao>>;

const COR = { ok: "text-[#27ae60]", aviso: "text-[#c47f00]", erro: "text-danger" };
const ROTULO = { ok: "OK", aviso: "Atenção", erro: "Pendente" };

export function ListaChecagens({ dados, linkPasso = true }: { dados: Dados; linkPasso?: boolean }) {
  return (
    <ul className="divide-y divide-line rounded border border-line" aria-label="Checagens da instalação">
      {dados.itens.map((i) => (
        <li key={i.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2 text-sm">
          <div className="min-w-0 flex-1">
            <p className="font-semibold">
              <span className={`mr-2 ${COR[i.nivel]}`}>{ROTULO[i.nivel]}</span>
              {i.titulo}
            </p>
            <p className="text-muted">{i.detalhe}</p>
          </div>
          {linkPasso && i.nivel !== "ok" && i.passo < 7 ? (
            <Link
              to="/primeira-configuracao"
              search={{ passo: i.passo }}
              className="rounded border border-line px-3 py-1 text-xs"
            >
              Corrigir
            </Link>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
