import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Card, SelectInput, TextInput } from "@/components/ui";
import { brl } from "@/lib/money";
import { listCatalogo } from "@/lib/vendas.functions";

export const Route = createFileRoute("/_app/catalogo")({ component: CatalogoPage });

// rev.61: Catálogo (tl_catalogo) — consulta comercial, somente leitura. O cadastro fica no Almoxarifado.

const fmtQtd = (n) => Number(n || 0).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const SITUACOES = {
  disponivel: { texto: "Disponível", cor: "bg-[#22c55e]/15 text-[#22c55e]" },
  baixo: { texto: "Estoque baixo", cor: "bg-[#f5a524]/15 text-[#f5a524]" },
  sem_estoque: { texto: "Sem estoque", cor: "bg-danger/15 text-danger" },
  sem_controle: { texto: "Sob consulta", cor: "bg-white/10 text-muted" },
  servico: { texto: "Serviço", cor: "bg-[#00a8ff]/15 text-[#00a8ff]" },
};

export function CatalogoPage() {
  const [itens, setItens] = useState(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [tipo, setTipo] = useState("");
  const [soDisponiveis, setSoDisponiveis] = useState(false);

  useEffect(() => {
    listCatalogo()
      .then(setItens)
      .catch((err) => setErro(err instanceof Error ? err.message : "Não foi possível abrir o catálogo."));
  }, []);

  const termo = busca.trim().toLowerCase();
  const lista = (itens ?? []).filter(
    (i) =>
      (!termo || i.descricao.toLowerCase().includes(termo)) &&
      (!tipo || i.tipo === tipo) &&
      (!soDisponiveis || i.situacao === "disponivel" || i.situacao === "baixo" || i.situacao === "servico"),
  );
  const produtos = (itens ?? []).filter((i) => i.tipo === "produto").length;
  const servicos = (itens ?? []).filter((i) => i.tipo === "servico").length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-medium tracking-tight">Catálogo</h1>
        <p className="text-sm text-muted">
          Consulta de produtos e serviços com preço e disponibilidade. Somente leitura: o cadastro é feito
          pelo Almoxarifado.
        </p>
      </div>
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      <Card>
        <div className="grid items-center gap-3 sm:grid-cols-[1fr_220px_auto]">
          <TextInput
            placeholder="Buscar produto ou serviço"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
          <SelectInput
            className="w-48"
            value={tipo}
            onChange={(e) => setTipo(e.target.value)}
            aria-label="Tipo"
          >
            <option value="">Produtos e serviços</option>
            <option value="produto">Só produtos ({produtos})</option>
            <option value="servico">Só serviços ({servicos})</option>
          </SelectInput>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={soDisponiveis}
              onChange={(e) => setSoDisponiveis(e.target.checked)}
            />
            Só o que dá para vender agora
          </label>
        </div>
        {itens && lista.length === 0 ? <p className="mt-4 text-sm text-muted">Nada encontrado.</p> : null}
        {lista.length ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs font-semibold tracking-wide text-muted uppercase">
                <tr>
                  <th className="py-2 pr-3">Descrição</th>
                  <th className="py-2 pr-3">Tipo</th>
                  <th className="py-2 pr-3 text-right">Preço</th>
                  <th className="py-2 pr-3 text-right">Em estoque</th>
                  <th className="py-2 pr-3">Disponibilidade</th>
                </tr>
              </thead>
              <tbody>
                {lista.map((i) => {
                  const s = SITUACOES[i.situacao];
                  return (
                    <tr key={i.id} className="border-t border-line">
                      <td className="py-2 pr-3">{i.descricao}</td>
                      <td className="py-2 pr-3">{i.tipo === "produto" ? "Produto" : "Serviço"}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {brl(i.valor)}
                        <span className="text-xs text-muted"> / {i.unidade}</span>
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {i.saldo === null ? "—" : `${fmtQtd(i.saldo)} ${i.unidade}`}
                      </td>
                      <td className="py-2 pr-3">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${s.cor}`}
                        >
                          {s.texto}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
