import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button, Card, Field, SelectInput, TextInput } from "@/components/ui";
import { NotasFiscais } from "@/components/notas-fiscais";
import { comCarregando } from "@/lib/carregando";
import { brl } from "@/lib/money";
import { emitirNota, listarVendasNota } from "@/lib/nfe.functions";
import { alertaCertificado } from "@/lib/certificado.functions";

export const Route = createFileRoute("/_app/emissao-nf")({ component: EmissaoNfPage });

// rev.65: Financeiro › Emissão de NF-e / NFS-e (tl_emissao_nf).
// Lista as vendas confirmadas; cada venda abre o painel de notas (emitir, PDF, e-mail/WhatsApp, A4, térmica, cancelar).
// Trava: só produtos → só NF-e; só serviços → só NFS-e; mista → as duas (cada uma com seus itens).

type Venda = {
  id: string;
  numero: string;
  osNumero: string;
  data: string;
  cliente: string;
  doc: string;
  vendedor: string;
  total: number;
  temProduto: boolean;
  temServico: boolean;
  qtdProdutos: number;
  qtdServicos: number;
  notas: { tipo: string; numero: string; status: string }[];
  pendente: boolean;
  liberado: boolean;
  motivoLiberacao: string;
  pagamento: string;
  prazoDias: number;
  parcelas: number;
};

const dataBr = (iso) => (iso ? iso.split("-").reverse().join("/") : "");

function Composicao({ v }: { v: Venda }) {
  if (v.temProduto && v.temServico) return <span>Mista</span>;
  if (v.temProduto) return <span>Só produtos</span>;
  if (v.temServico) return <span>Só serviços</span>;
  return <span className="text-muted">Sem itens</span>;
}
function Situacao({ v }: { v: Venda }) {
  const ativas = v.notas.filter((n) => n.status !== "cancelada");
  return (
    <span className="flex flex-wrap gap-1">
      {ativas.map((n) => (
        <span key={n.tipo + n.numero} className="rounded bg-[#00a8ff1f] px-1.5 py-0.5 text-xs">
          {n.tipo === "nfe" ? "NF-e" : "NFS-e"} {n.numero}
        </span>
      ))}
      {v.pendente && v.liberado ? (
        <span className="rounded bg-[#f5a6231f] px-1.5 py-0.5 text-xs text-[#c47f00]">A emitir</span>
      ) : null}
      {v.pendente && !v.liberado ? (
        <span className="rounded bg-line px-1.5 py-0.5 text-xs text-muted" title={v.motivoLiberacao}>
          Aguardando pagamento
        </span>
      ) : null}
    </span>
  );
}

export function EmissaoNfPage() {
  const inicial =
    typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("venda") || "" : "";
  const [vendas, setVendas] = useState<Venda[]>([]);
  const [podeEmitir, setPodeEmitir] = useState(false);
  const [busca, setBusca] = useState("");
  const [situacao, setSituacao] = useState("pendente");
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");
  const [aberta, setAberta] = useState(inicial);
  const [emitindo, setEmitindo] = useState("");
  const [versao, setVersao] = useState(0);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [pronto, setPronto] = useState(false);

  async function carregar(filtro = situacao) {
    try {
      const r = await listarVendasNota({
        data: { busca, situacao: inicial && !pronto ? "todas" : filtro, de, ate },
      });
      setVendas(r.vendas as Venda[]);
      setPodeEmitir(r.podeEmitir);
      if (inicial && !pronto) setSituacao("todas");
      setErro("");
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível carregar as vendas.");
    } finally {
      setPronto(true);
    }
  }
  const [diasCert, setDiasCert] = useState<number | null>(null);
  useEffect(() => {
    alertaCertificado()
      .then((r) => setDiasCert(r.dias))
      .catch(() => setDiasCert(null));
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const venda = vendas.find((v) => v.id === aberta) || null;

  async function emitir(tipo: "nfe" | "nfse") {
    if (!venda || emitindo) return;
    setErro("");
    setAviso("");
    setEmitindo(tipo);
    try {
      const nota = await comCarregando(tipo === "nfe" ? "Emitindo NF-e..." : "Emitindo NFS-e...", () =>
        emitirNota({ data: { id: venda.id, tipo } }),
      );
      setAviso(`${tipo === "nfe" ? "NF-e" : "NFS-e"} autorizada. Número ${nota.numero}.`);
      setVersao((n) => n + 1);
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "A emissão falhou.");
    } finally {
      setEmitindo("");
    }
  }

  const pendentes = vendas.filter((v) => v.pendente).length;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Emissão de NF-e / NFS-e</h1>
        <p className="text-sm text-muted">
          Vendas confirmadas. A nota sai depois do pagamento confirmado (1ª parcela no parcelado); boleto de
          10, 15 ou 20 dias para cliente com CNPJ sai na hora. NF-e só para produtos, NFS-e só para serviços.
        </p>
      </div>
      <Card>
        <div className="grid gap-3 md:grid-cols-[2fr_1fr_1fr_1fr_auto] md:items-end">
          <Field label="Buscar">
            <TextInput
              value={busca}
              placeholder="Número, cliente ou CPF/CNPJ"
              onChange={(e) => setBusca(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void carregar();
              }}
            />
          </Field>
          <Field label="Situação">
            <SelectInput
              aria-label="Situação"
              value={situacao}
              onChange={(e) => {
                setSituacao(e.target.value);
                void carregar(e.target.value);
              }}
            >
              <option value="pendente">Liberadas para emitir</option>
              <option value="aguardando">Aguardando pagamento</option>
              <option value="emitida">Emitidas</option>
              <option value="todas">Todas</option>
            </SelectInput>
          </Field>
          <Field label="De">
            <TextInput type="date" value={de} onChange={(e) => setDe(e.target.value)} />
          </Field>
          <Field label="Até">
            <TextInput type="date" value={ate} onChange={(e) => setAte(e.target.value)} />
          </Field>
          <Button type="button" onClick={() => void comCarregando("Buscando vendas...", () => carregar())}>
            Filtrar
          </Button>
        </div>
      </Card>
      {diasCert !== null && diasCert <= 30 ? (
        <p
          className={`rounded border p-3 text-sm ${diasCert < 0 ? "border-danger text-danger" : "border-[#f5a623] text-[#c47f00]"}`}
        >
          {diasCert < 0
            ? "O certificado digital está vencido: as notas não serão emitidas até o administrador enviar o novo."
            : `O certificado digital vence em ${diasCert} dia(s). Avise o administrador para renovar.`}
        </p>
      ) : null}
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="text-sm text-[#00a8ff]">{aviso}</p> : null}

      {venda ? (
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-lg font-semibold">
                Venda {venda.numero}
                {venda.osNumero ? ` · OS ${venda.osNumero}` : ""}
              </p>
              <p className="text-sm text-muted">
                {dataBr(venda.data)} · {venda.cliente || "Sem cliente"}
                {venda.doc ? ` (${venda.doc})` : ""} · Vendedor: {venda.vendedor || "—"} · {brl(venda.total)}
              </p>
              <p className="mt-1 text-sm">
                <Composicao v={venda} /> — {venda.qtdProdutos} produto(s), {venda.qtdServicos} serviço(s)
              </p>
            </div>
            <Button variant="ghost" type="button" onClick={() => setAberta("")}>
              Voltar à lista
            </Button>
          </div>
          <p className={`mt-1 text-sm ${venda.liberado ? "text-[#27ae60]" : "text-[#c47f00]"}`}>
            {venda.liberado ? `Liberada: ${venda.motivoLiberacao}.` : `Bloqueada: ${venda.motivoLiberacao}`}
            {venda.pagamento
              ? ` · ${venda.pagamento}${venda.prazoDias ? ` ${venda.prazoDias} dias` : venda.parcelas > 1 ? ` ${venda.parcelas}x` : ""}`
              : ""}
          </p>
          {podeEmitir ? (
            <NotasFiscais
              orcamentoId={venda.id}
              emitindo={emitindo}
              versao={versao}
              onEmitir={emitir}
              temProduto={venda.temProduto}
              temServico={venda.temServico}
              podeEmitir={podeEmitir}
              liberado={venda.liberado}
              motivoBloqueio={venda.motivoLiberacao}
            />
          ) : (
            <p className="mt-3 text-sm text-muted">
              Seu perfil só consulta. Para emitir, peça a permissão ao administrador.
            </p>
          )}
        </Card>
      ) : null}

      <Card>
        <p className="mb-2 text-sm text-muted">
          {vendas.length} venda(s){situacao !== "emitida" ? ` · ${pendentes} com nota a emitir` : ""}
        </p>
        {pronto && vendas.length === 0 ? (
          <p className="text-sm text-muted">Nenhuma venda encontrada.</p>
        ) : null}
        {vendas.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-muted">
                  <th className="py-2 pr-3">Venda</th>
                  <th className="py-2 pr-3">Data</th>
                  <th className="py-2 pr-3">Cliente</th>
                  <th className="py-2 pr-3">Vendedor</th>
                  <th className="py-2 pr-3">Itens</th>
                  <th className="py-2 pr-3 text-right">Total</th>
                  <th className="py-2 pr-3">Notas</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {vendas.map((v) => (
                  <tr
                    key={v.id}
                    className={`border-b border-line ${v.id === aberta ? "bg-[#00a8ff0f]" : ""}`}
                  >
                    <td className="py-2 pr-3 font-medium">{v.numero}</td>
                    <td className="py-2 pr-3">{dataBr(v.data)}</td>
                    <td className="py-2 pr-3">{v.cliente}</td>
                    <td className="py-2 pr-3">{v.vendedor}</td>
                    <td className="py-2 pr-3">
                      <Composicao v={v} />
                    </td>
                    <td className="py-2 pr-3 text-right">{brl(v.total)}</td>
                    <td className="py-2 pr-3">
                      <Situacao v={v} />
                    </td>
                    <td className="py-2 text-right">
                      <Button
                        variant="ghost"
                        type="button"
                        onClick={() => {
                          setAberta(v.id);
                          setAviso("");
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                      >
                        Abrir
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
