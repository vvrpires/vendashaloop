import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { CertificadosPage } from "@/routes/_app/certificados";
import { ConfigGate } from "@/components/config-gate";
import { ContasBancariasPage } from "@/routes/_app/contas-bancarias";
import { EmailConfig } from "@/components/email-config";
import { EmpresaPage } from "@/components/empresa-page";
import { IntegracoesBancariasPage } from "@/routes/_app/integracoes-bancarias";
import { ListaChecagens } from "@/components/situacao-instalacao";
import { Button, Card } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import { concluirConfiguracao, situacaoInstalacao } from "@/lib/instalacao.functions";

// rev.79: assistente de primeira configuração (só o superadmin). Cada passo é a própria tela de sempre:
// o que se grava aqui é o mesmo que se grava pelo menu.

export const PASSOS = [
  { n: 1, titulo: "Empresa", itens: ["empresa"] },
  { n: 2, titulo: "Certificado A1", itens: ["certificado"] },
  { n: 3, titulo: "Contas e caixas", itens: ["contas"] },
  { n: 4, titulo: "Formas de pagamento", itens: ["formas"] },
  { n: 5, titulo: "Bancos", itens: ["bancos"] },
  { n: 6, titulo: "E-mail", itens: ["email"] },
  { n: 7, titulo: "Teste final", itens: [] },
];

export const ADIADO = "haloop-config-adiada";

export const Route = createFileRoute("/_app/primeira-configuracao")({
  validateSearch: (s: Record<string, unknown>) => ({
    passo: Math.min(7, Math.max(1, Number(s.passo) || 1)),
  }),
  component: () => (
    <ConfigGate>
      <Assistente />
    </ConfigGate>
  ),
});

type Dados = Awaited<ReturnType<typeof situacaoInstalacao>>;

function Assistente() {
  const { passo } = Route.useSearch();
  const navigate = useNavigate();
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");

  async function atualizar() {
    try {
      setDados(await situacaoInstalacao());
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível conferir a instalação.");
    }
  }
  useEffect(() => {
    void atualizar();
    setErro("");
    setAviso("");
  }, [passo]);

  const ir = (n: number) => void navigate({ to: "/primeira-configuracao", search: { passo: n } });
  const estado = (p: (typeof PASSOS)[number]) => {
    if (!dados || !p.itens.length) return "";
    const n = p.itens.map((id) => dados.itens.find((i) => i.id === id)?.nivel);
    return n.includes("erro") ? "erro" : n.includes("aviso") ? "aviso" : "ok";
  };
  const feitos = PASSOS.filter((p) => estado(p) === "ok").length;

  function adiar() {
    try {
      window.sessionStorage.setItem(ADIADO, "1");
    } catch {
      // sem armazenamento: o assistente abre de novo no próximo acesso
    }
    void navigate({ to: "/painel" });
  }

  async function concluir() {
    setErro("");
    try {
      await comCarregando("Concluindo...", () => concluirConfiguracao());
      setAviso("Configuração concluída. A situação fica em Gestão de TI › Situação da instalação.");
      await atualizar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível concluir.");
    }
  }

  const atual = PASSOS[passo - 1];
  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-3xl font-medium tracking-tight">Primeira configuração</h1>
        <p className="text-sm text-muted">
          Passo a passo para deixar a instalação pronta. Cada passo grava na hora; dá para parar e continuar
          depois.
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
        <Card>
          <nav aria-label="Passos da configuração" className="space-y-1 text-sm">
            {PASSOS.map((p) => {
              const e = estado(p);
              return (
                <button
                  key={p.n}
                  type="button"
                  aria-current={p.n === passo ? "step" : undefined}
                  onClick={() => ir(p.n)}
                  className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left ${p.n === passo ? "bg-accent text-accent-fg font-semibold" : "hover:bg-[#0000000d]"}`}
                >
                  <span
                    aria-hidden="true"
                    className={`inline-block w-4 text-center ${p.n === passo ? "" : e === "ok" ? "text-[#27ae60]" : e === "erro" ? "text-danger" : e === "aviso" ? "text-[#c47f00]" : "text-muted"}`}
                  >
                    {e === "ok" ? "✓" : e === "erro" ? "!" : e === "aviso" ? "•" : "○"}
                  </span>
                  {p.n}. {p.titulo}
                </button>
              );
            })}
          </nav>
          <div className="mt-3 h-1.5 rounded bg-[#0000001a]" aria-hidden="true">
            <div
              className="h-1.5 rounded bg-[#27ae60]"
              style={{ width: `${Math.round((feitos / 6) * 100)}%` }}
            />
          </div>
          <p className="mt-1 text-xs text-muted">{feitos} de 6 passos em ordem</p>
          {dados?.concluida ? (
            <p className="mt-2 text-xs text-[#27ae60]">
              Concluída em {new Date(dados.concluidaEm).toLocaleDateString("pt-BR")}
            </p>
          ) : null}
        </Card>

        <div className="min-w-0 space-y-4">
          {/* rev.82: o resultado da checagem deste passo, com o motivo, no topo do passo */}
          {dados && atual.itens.length
            ? atual.itens.map((id) => {
                const i = dados.itens.find((x) => x.id === id);
                if (!i) return null;
                const cor =
                  i.nivel === "ok"
                    ? "border-[#27ae60] text-[#27ae60]"
                    : i.nivel === "erro"
                      ? "border-danger text-danger"
                      : "border-[#c47f00] text-[#c47f00]";
                return (
                  <div key={id} role="status" className={`rounded border px-3 py-2 text-sm ${cor}`}>
                    <b>{i.nivel === "ok" ? "Em ordem" : i.nivel === "erro" ? "Pendente" : "Atenção"}:</b>{" "}
                    {i.detalhe}{" "}
                    <button
                      type="button"
                      className="underline"
                      onClick={() => void comCarregando("Conferindo...", atualizar)}
                    >
                      Conferir de novo
                    </button>
                  </div>
                );
              })
            : null}
          {passo === 1 ? <EmpresaPage /> : null}
          {passo === 2 ? <CertificadosPage /> : null}
          {passo === 3 ? <ContasBancariasPage abaInicial="contas" soAba /> : null}
          {passo === 4 ? <ContasBancariasPage abaInicial="formas" soAba /> : null}
          {passo === 5 ? (
            <>
              <p className="text-sm text-muted">
                Opcional. Com um banco integrado, o sistema gera Pix, boleto ou link de pagamento ao confirmar
                a venda e dá baixa sozinho quando o cliente paga. Depois de ativar, ligue a conta do banco à
                integração no passo 3.
              </p>
              <IntegracoesBancariasPage />
            </>
          ) : null}
          {passo === 6 ? (
            <div className="space-y-2">
              <h2 className="text-xl font-semibold">E-mail de envio</h2>
              <p className="text-sm text-muted">
                Conta que envia as notas fiscais e avisos. Envie um e-mail de teste.
              </p>
              <EmailConfig />
            </div>
          ) : null}
          {passo === 7 ? (
            <Card>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xl font-semibold">Teste final</h2>
                <Button
                  variant="quiet"
                  type="button"
                  onClick={() => void comCarregando("Conferindo...", atualizar)}
                >
                  Conferir de novo
                </Button>
              </div>
              {dados ? (
                <>
                  <p className="mb-3 text-sm" aria-live="polite">
                    {dados.erros
                      ? `${dados.erros} item(ns) obrigatório(s) pendente(s) e ${dados.avisos} aviso(s).`
                      : dados.avisos
                        ? `Tudo o que é obrigatório está pronto. ${dados.avisos} aviso(s) para conferir.`
                        : "Tudo pronto."}
                  </p>
                  <ListaChecagens dados={dados} />
                </>
              ) : (
                <p className="text-sm text-muted">Conferindo…</p>
              )}
            </Card>
          ) : null}

          {erro ? <p className="text-sm text-danger">{erro}</p> : null}
          {aviso ? <p className="text-sm text-[#27ae60]">{aviso}</p> : null}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <Button variant="quiet" type="button" disabled={passo === 1} onClick={() => ir(passo - 1)}>
              Voltar
            </Button>
            <div className="flex flex-wrap gap-2">
              {dados?.concluida ? null : (
                <Button variant="quiet" type="button" onClick={adiar}>
                  Fazer depois
                </Button>
              )}
              {passo < 7 ? (
                <Button type="button" onClick={() => ir(passo + 1)}>
                  Continuar: {PASSOS[passo].titulo}
                </Button>
              ) : dados?.concluida ? (
                <Button type="button" onClick={() => void navigate({ to: "/painel" })}>
                  Ir para o sistema
                </Button>
              ) : (
                <Button type="button" onClick={() => void concluir()}>
                  Concluir configuração
                </Button>
              )}
            </div>
          </div>
          <p className="sr-only">Passo atual: {atual.titulo}</p>
        </div>
      </div>
    </div>
  );
}
