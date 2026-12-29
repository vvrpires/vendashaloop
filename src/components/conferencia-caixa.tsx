import { useEffect, useState } from "react";
import { Button, Card, Field, SelectInput, TextInput } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import { brl } from "@/lib/money";
import { conferirBaixas, listConferencia } from "@/lib/financeiro.functions";

// rev.76: o Financeiro confere o que os vendedores receberam no balcão (dinheiro, cartão na maquininha)

type Linha = Awaited<ReturnType<typeof listConferencia>>[number];
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");

export function ConferenciaCaixa({ onMudou }: { onMudou?: () => void }) {
  const [filtro, setFiltro] = useState({ situacao: "a_conferir", de: "", ate: "" });
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [marcados, setMarcados] = useState<number[]>([]);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");

  async function carregar(f = filtro) {
    try {
      setLinhas(await listConferencia({ data: f }));
      setMarcados([]);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível carregar.");
    }
  }
  useEffect(() => {
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const aConferir = filtro.situacao === "a_conferir";
  const porForma = new Map<string, number>();
  const porVendedor = new Map<string, number>();
  for (const l of linhas) {
    porForma.set(l.forma || "Sem forma", (porForma.get(l.forma || "Sem forma") ?? 0) + l.valor);
    porVendedor.set(l.vendedor || "-", (porVendedor.get(l.vendedor || "-") ?? 0) + l.valor);
  }
  const total = linhas.reduce((s, l) => s + l.valor, 0);
  const totalMarcado = linhas.filter((l) => marcados.includes(l.id)).reduce((s, l) => s + l.valor, 0);

  async function conferir() {
    setErro("");
    setAviso("");
    try {
      const r = await comCarregando("Conferindo...", () => conferirBaixas({ data: { ids: marcados } }));
      setAviso(`${r.conferidas} recebimento(s) conferido(s).`);
      await carregar();
      onMudou?.();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível conferir.");
    }
  }

  return (
    <Card>
      <h2 className="mb-1 text-lg font-semibold">Conferência de caixa</h2>
      <p className="mb-3 text-sm text-muted">
        Recebimentos lançados pelo vendedor ao salvar a venda como paga (dinheiro, cartão na maquininha).
        Confira o dinheiro e os comprovantes e marque como conferido. Se o valor não entrou, estorne a baixa
        no histórico do título.
      </p>
      <div className="mb-3 grid gap-3 md:grid-cols-[1fr_1fr_1fr_auto] md:items-end">
        <Field label="Situação">
          <SelectInput
            aria-label="Situação da conferência"
            value={filtro.situacao}
            onChange={(e) => {
              const f = { ...filtro, situacao: e.target.value };
              setFiltro(f);
              void carregar(f);
            }}
          >
            <option value="a_conferir">A conferir</option>
            <option value="conferidas">Conferidos</option>
          </SelectInput>
        </Field>
        <Field label="Recebido de">
          <TextInput
            type="date"
            value={filtro.de}
            onChange={(e) => setFiltro({ ...filtro, de: e.target.value })}
          />
        </Field>
        <Field label="Até">
          <TextInput
            type="date"
            value={filtro.ate}
            onChange={(e) => setFiltro({ ...filtro, ate: e.target.value })}
          />
        </Field>
        <Button type="button" variant="quiet" onClick={() => void carregar()}>
          Filtrar
        </Button>
      </div>
      {erro ? <p className="mb-2 text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="mb-2 text-sm text-[#27ae60]">{aviso}</p> : null}

      {linhas.length ? (
        <div className="mb-3 flex flex-wrap gap-4 text-sm">
          <span>
            <b>Total:</b> {brl(total)} ({linhas.length})
          </span>
          {[...porForma].map(([f, v]) => (
            <span key={f}>
              {f}: {brl(v)}
            </span>
          ))}
          <span className="text-muted">
            Por vendedor: {[...porVendedor].map(([u, v]) => `${u} ${brl(v)}`).join(" · ")}
          </span>
        </div>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-left text-muted">
              {aConferir ? (
                <th className="py-2 pr-2">
                  <input
                    type="checkbox"
                    aria-label="Marcar todos"
                    checked={linhas.length > 0 && marcados.length === linhas.length}
                    onChange={(e) => setMarcados(e.target.checked ? linhas.map((l) => l.id) : [])}
                  />
                </th>
              ) : null}
              <th className="py-2 pr-3">Data</th>
              <th className="py-2 pr-3">Venda</th>
              <th className="py-2 pr-3">Cliente</th>
              <th className="py-2 pr-3">Forma</th>
              <th className="py-2 pr-3">Conta</th>
              <th className="py-2 pr-3">Vendedor</th>
              <th className="py-2 pr-3 text-right">Valor</th>
              {aConferir ? null : <th className="py-2 pr-3">Conferido</th>}
            </tr>
          </thead>
          <tbody>
            {linhas.map((l) => (
              <tr key={l.id} className="border-b border-line">
                {aConferir ? (
                  <td className="py-2 pr-2">
                    <input
                      type="checkbox"
                      aria-label={`Conferir ${l.descricao}`}
                      checked={marcados.includes(l.id)}
                      onChange={(e) =>
                        setMarcados(
                          e.target.checked ? [...marcados, l.id] : marcados.filter((x) => x !== l.id),
                        )
                      }
                    />
                  </td>
                ) : null}
                <td className="py-2 pr-3">{dataBr(l.data)}</td>
                <td className="py-2 pr-3">
                  {l.descricao} <span className="text-muted">({l.parcela})</span>
                </td>
                <td className="py-2 pr-3">{l.cliente}</td>
                <td className="py-2 pr-3">{l.forma}</td>
                <td className="py-2 pr-3">{l.conta}</td>
                <td className="py-2 pr-3">{l.vendedor}</td>
                <td className="py-2 pr-3 text-right">{brl(l.valor)}</td>
                {aConferir ? null : (
                  <td className="py-2 pr-3 text-muted">
                    {dataBr(l.conferidaEm)} {l.conferente}
                  </td>
                )}
              </tr>
            ))}
            {!linhas.length ? (
              <tr>
                <td colSpan={9} className="py-4 text-center text-muted">
                  {aConferir ? "Nada a conferir." : "Nenhum recebimento conferido no período."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {aConferir && linhas.length ? (
        <div className="mt-3 flex items-center gap-3">
          <Button type="button" disabled={!marcados.length} onClick={() => void conferir()}>
            Marcar como conferido ({marcados.length})
          </Button>
          {marcados.length ? <span className="text-sm">{brl(totalMarcado)}</span> : null}
        </div>
      ) : null}
    </Card>
  );
}
