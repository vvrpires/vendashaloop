import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ConfigGate } from "@/components/config-gate";
import { ListaChecagens } from "@/components/situacao-instalacao";
import { Button, Card } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import { situacaoInstalacao } from "@/lib/instalacao.functions";

// rev.79: Gestão de TI › Situação da instalação (tl_situacao_instalacao): as checagens do assistente, para o suporte

export const Route = createFileRoute("/_app/situacao-instalacao")({
  component: () => (
    <ConfigGate>
      <Situacao />
    </ConfigGate>
  ),
});

function Situacao() {
  const [dados, setDados] = useState<Awaited<ReturnType<typeof situacaoInstalacao>> | null>(null);
  const [erro, setErro] = useState("");
  async function carregar() {
    try {
      setDados(await situacaoInstalacao());
      setErro("");
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível conferir.");
    }
  }
  useEffect(() => {
    void carregar();
  }, []);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight">Situação da instalação</h1>
          <p className="text-sm text-muted">
            Empresa, certificado, contas, formas de pagamento, bancos, e-mail, endereço público e equipe.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="quiet" type="button" onClick={() => void comCarregando("Conferindo...", carregar)}>
            Conferir de novo
          </Button>
          <Link
            to="/primeira-configuracao"
            search={{ passo: 1 }}
            className="rounded border border-line px-3 py-2 text-sm font-semibold"
          >
            Abrir assistente
          </Link>
        </div>
      </div>
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {dados ? (
        <Card>
          <p className="mb-3 text-sm" aria-live="polite">
            {dados.erros
              ? `${dados.erros} pendência(s) obrigatória(s) e ${dados.avisos} aviso(s).`
              : dados.avisos
                ? `Obrigatórios em ordem. ${dados.avisos} aviso(s).`
                : "Tudo em ordem."}
            {dados.concluida
              ? ` Assistente concluído em ${new Date(dados.concluidaEm).toLocaleDateString("pt-BR")}.`
              : " Assistente ainda não concluído."}
          </p>
          <ListaChecagens dados={dados} />
        </Card>
      ) : null}
    </div>
  );
}
