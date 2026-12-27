import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button, Card, Field, SelectInput, TextInput } from "@/components/ui";
import { CampoMoeda } from "@/components/campo-moeda";
import { comCarregando } from "@/lib/carregando";
import { caixaAlta } from "@/lib/mascaras";
import { brl } from "@/lib/money";
import { usePermissoes } from "@/lib/use-permissoes";
import { listEstoque, listMovimentos, movimentarEstoque } from "@/lib/vendas.functions";

export const Route = createFileRoute("/_app/estoque")({ component: EstoquePage });

// rev.55/64: Posição / Mov. de Estoque (tl_estoque) — saldo por local, mínimo, valor em estoque,
// entrada, saída, ajuste, transferência entre locais e histórico (kardex).

const fmtQtd = (valor) => Number(valor || 0).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const dataHora = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR") : "");
const TIPOS_FILTRO = [
  ["", "Todos os tipos"],
  ["entrada", "Entrada"],
  ["saida", "Saída"],
  ["ajuste", "Ajuste (balanço)"],
  ["transferencia", "Transferência"],
  ["venda", "Venda"],
  ["estorno_venda", "Estorno de venda"],
  ["entrada_nfe", "Entrada NF-e"],
  ["estorno_nfe", "Estorno de entrada NF-e"],
];
const vazio = {
  produtoId: "",
  tipo: "entrada",
  quantidade: "",
  custoUnitario: 0,
  motivo: "",
  estoqueId: "",
  destinoId: "",
};

function Stat({ label, value, hint = "", alerta = false }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-4">
      <p className="text-xs font-semibold tracking-wide text-muted uppercase">{label}</p>
      <p className={`mt-2 font-display text-2xl tabular-nums ${alerta ? "text-danger" : ""}`}>{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export function EstoquePage() {
  const permissao = usePermissoes();
  const [local, setLocal] = useState("");
  const [dados, setDados] = useState(null);
  const [movs, setMovs] = useState([]);
  const [filtro, setFiltro] = useState({ produtoId: "", tipo: "", de: "", ate: "" });
  const [form, setForm] = useState(vazio);
  const [busca, setBusca] = useState("");
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");

  async function carregar(estoqueId = local) {
    try {
      const r = await listEstoque({ data: { estoqueId } });
      setDados(r);
      // já deixa o local padrão escolhido no formulário de movimentação
      const padrao = r.locais.find((l) => l.padrao && l.movimentar) ?? r.locais.find((l) => l.movimentar);
      setForm((f) => (f.estoqueId ? f : { ...f, estoqueId: padrao?.id ?? "" }));
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível carregar o estoque.");
    }
  }
  async function carregarMovs(f = filtro, estoqueId = local) {
    try {
      setMovs(await listMovimentos({ data: { ...f, estoqueId } }));
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível carregar o histórico.");
    }
  }
  useEffect(() => {
    void carregar("");
    void carregarMovs(filtro, "");
  }, []);
  function trocarLocal(id) {
    setLocal(id);
    void carregar(id);
    void carregarMovs(filtro, id);
  }

  const locais = dados?.locais ?? [];
  const nomeLocal = (id) => locais.find((l) => l.id === id)?.nome ?? "";
  const movimentaveis = locais.filter((l) => l.movimentar);
  const produto = dados?.itens.find((item) => item.id === form.produtoId);
  const saldoNoLocal = produto?.porLocal.find((l) => l.estoqueId === form.estoqueId)?.saldo ?? 0;
  const varios = locais.length > 1;

  async function onMovimentar(event) {
    event.preventDefault();
    setErro("");
    setAviso("");
    try {
      const r = await comCarregando("Registrando a movimentação...", () =>
        movimentarEstoque({ data: { ...form, quantidade: String(form.quantidade).replace(",", ".") } }),
      );
      setAviso(
        `${produto?.descricao ?? "Produto"}: saldo em ${r.local} agora ${fmtQtd(r.saldo)} ${produto?.unidade ?? ""}.`,
      );
      setForm({ ...vazio, produtoId: form.produtoId, tipo: form.tipo, estoqueId: form.estoqueId });
      await Promise.all([carregar(), carregarMovs()]);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível registrar.");
    }
  }

  const itens = (dados?.itens ?? []).filter((item) =>
    item.descricao.toLowerCase().includes(busca.trim().toLowerCase()),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight">Estoque</h1>
          <p className="text-sm text-muted">
            Saldo por local de estoque. A venda confirmada dá baixa no local do orçamento; o cancelamento
            devolve.
          </p>
        </div>
        {varios ? (
          <div className="w-64">
            <Field label="Local de estoque">
              <SelectInput value={local} onChange={(e) => trocarLocal(e.target.value)}>
                <option value="">Todos os meus locais</option>
                {locais.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.nome}
                  </option>
                ))}
              </SelectInput>
            </Field>
          </div>
        ) : null}
      </div>
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="text-sm text-[#00a8ff]">{aviso}</p> : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat
          label="Produtos controlados"
          value={dados ? String(dados.totalProdutos) : "—"}
          hint={local ? nomeLocal(local) : varios ? "Todos os meus locais" : ""}
        />
        <Stat
          label="Abaixo do mínimo"
          value={dados ? String(dados.abaixoMinimo) : "—"}
          alerta={Boolean(dados?.abaixoMinimo)}
          hint="Saldo igual ou menor que o estoque mínimo"
        />
        <Stat
          label="Valor em estoque"
          value={dados ? brl(dados.valorTotal) : "—"}
          hint="Saldo × custo médio"
        />
      </div>

      {permissao.pode("estoque_movimentar") && movimentaveis.length ? (
        <Card>
          <p className="font-semibold">Movimentar estoque</p>
          <form className="mt-3 grid gap-3 sm:grid-cols-6" onSubmit={onMovimentar}>
            <div className="sm:col-span-2">
              <Field label="Produto">
                <SelectInput
                  value={form.produtoId}
                  onChange={(e) => setForm({ ...form, produtoId: e.target.value })}
                  required
                >
                  <option value="">Selecione…</option>
                  {(dados?.itens ?? []).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.descricao} ({fmtQtd(item.saldo)} {item.unidade})
                    </option>
                  ))}
                </SelectInput>
              </Field>
            </div>
            <Field label="Tipo">
              <SelectInput value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })}>
                <option value="entrada">Entrada</option>
                <option value="saida">Saída</option>
                <option value="ajuste">Ajuste (balanço)</option>
                {movimentaveis.length > 1 ? <option value="transferencia">Transferência</option> : null}
              </SelectInput>
            </Field>
            <Field label={form.tipo === "transferencia" ? "Do local" : "Local"}>
              <SelectInput
                value={form.estoqueId}
                onChange={(e) => setForm({ ...form, estoqueId: e.target.value })}
                required
              >
                {movimentaveis.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.nome}
                  </option>
                ))}
              </SelectInput>
            </Field>
            {form.tipo === "transferencia" ? (
              <Field label="Para o local">
                <SelectInput
                  value={form.destinoId}
                  onChange={(e) => setForm({ ...form, destinoId: e.target.value })}
                  required
                >
                  <option value="">Selecione…</option>
                  {movimentaveis
                    .filter((l) => l.id !== form.estoqueId)
                    .map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.nome}
                      </option>
                    ))}
                </SelectInput>
              </Field>
            ) : null}
            <Field label={form.tipo === "ajuste" ? "Saldo contado" : "Quantidade"}>
              <TextInput
                inputMode="decimal"
                value={form.quantidade}
                onChange={(e) => setForm({ ...form, quantidade: e.target.value.replace(/[^\d,.]/g, "") })}
                required
              />
            </Field>
            {form.tipo === "entrada" ? (
              <Field label="Custo unitário">
                <CampoMoeda
                  value={form.custoUnitario}
                  onChange={(e) => setForm({ ...form, custoUnitario: Number(e.target.value) })}
                />
              </Field>
            ) : null}
            <div className="sm:col-span-6">
              <Field label={form.tipo === "saida" || form.tipo === "ajuste" ? "Motivo" : "Observação"}>
                <TextInput
                  value={form.motivo}
                  maxLength={200}
                  placeholder={
                    form.tipo === "entrada"
                      ? "Ex.: compra"
                      : form.tipo === "transferencia"
                        ? "Ex.: reposição da loja"
                        : "Ex.: avaria, uso interno"
                  }
                  onChange={(e) => setForm({ ...form, motivo: caixaAlta(e.target.value) })}
                />
              </Field>
            </div>
            <div className="flex items-end sm:col-span-6">
              <Button type="submit" disabled={!form.produtoId || !form.quantidade || !form.estoqueId}>
                Registrar
              </Button>
              {produto ? (
                <span className="ml-3 text-xs text-muted">
                  Saldo em {nomeLocal(form.estoqueId)}: {fmtQtd(saldoNoLocal)} {produto.unidade}
                  {form.tipo === "ajuste" ? ". O sistema lança a diferença." : ""}
                </span>
              ) : null}
            </div>
          </form>
        </Card>
      ) : null}

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold">Saldo por produto{local ? ` · ${nomeLocal(local)}` : ""}</p>
          <TextInput
            className="w-64"
            placeholder="Buscar produto"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
        </div>
        {dados && dados.itens.length === 0 ? (
          <p className="mt-3 text-sm text-muted">
            Nenhum produto controla estoque. Em Cadastro de Produtos e Serviços, marque "Controlar estoque"
            nos produtos.
          </p>
        ) : null}
        {itens.length ? (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs font-semibold tracking-wide text-muted uppercase">
                <tr>
                  <th className="py-2 pr-3">Produto</th>
                  <th className="py-2 pr-3 text-right">Saldo</th>
                  <th className="py-2 pr-3 text-right">Mínimo</th>
                  <th className="py-2 pr-3 text-right">Custo médio</th>
                  <th className="py-2 pr-3 text-right">Valor em estoque</th>
                  <th className="py-2 pr-3 text-right">Preço de venda</th>
                </tr>
              </thead>
              <tbody>
                {itens.map((item) => (
                  <tr key={item.id} className="border-t border-line align-top">
                    <td className="py-2 pr-3">
                      {item.descricao}
                      {item.abaixoMinimo ? (
                        <span className="ml-2 inline-flex rounded-full bg-danger/15 px-2 py-0.5 text-xs font-semibold text-danger">
                          Repor
                        </span>
                      ) : null}
                      {!local && varios && item.porLocal.length ? (
                        <span className="mt-0.5 block text-xs text-muted">
                          {item.porLocal
                            .map((l) => `${nomeLocal(l.estoqueId)}: ${fmtQtd(l.saldo)}`)
                            .join(" · ")}
                        </span>
                      ) : null}
                    </td>
                    <td
                      className={`py-2 pr-3 text-right tabular-nums ${item.abaixoMinimo ? "font-semibold text-danger" : ""}`}
                    >
                      {fmtQtd(item.saldo)} {item.unidade}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{fmtQtd(item.minimo)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{brl(item.custoMedio)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{brl(item.valorEstoque)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{brl(item.valorVenda)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>

      <Card>
        <p className="font-semibold">Histórico de movimentações</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-5">
          <div className="sm:col-span-2">
            <Field label="Produto">
              <SelectInput
                value={filtro.produtoId}
                onChange={(e) => setFiltro({ ...filtro, produtoId: e.target.value })}
              >
                <option value="">Todos os produtos</option>
                {(dados?.itens ?? []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.descricao}
                  </option>
                ))}
              </SelectInput>
            </Field>
          </div>
          <Field label="Tipo">
            <SelectInput value={filtro.tipo} onChange={(e) => setFiltro({ ...filtro, tipo: e.target.value })}>
              {TIPOS_FILTRO.map(([valor, nome]) => (
                <option key={valor} value={valor}>
                  {nome}
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field label="De">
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
          <div className="sm:col-span-5">
            <Button variant="quiet" type="button" onClick={() => void carregarMovs()}>
              Filtrar
            </Button>
          </div>
        </div>
        {movs.length === 0 ? (
          <p className="mt-3 text-sm text-muted">Nenhuma movimentação encontrada.</p>
        ) : null}
        {movs.length ? (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs font-semibold tracking-wide text-muted uppercase">
                <tr>
                  <th className="py-2 pr-3">Data/hora</th>
                  <th className="py-2 pr-3">Produto</th>
                  <th className="py-2 pr-3">Local</th>
                  <th className="py-2 pr-3">Tipo</th>
                  <th className="py-2 pr-3 text-right">Quantidade</th>
                  <th className="py-2 pr-3 text-right">Saldo no local</th>
                  <th className="py-2 pr-3">Motivo</th>
                  <th className="py-2 pr-3">Venda / NF-e</th>
                  <th className="py-2 pr-3">Usuário</th>
                </tr>
              </thead>
              <tbody>
                {movs.map((m) => (
                  <tr key={m.id} className="border-t border-line">
                    <td className="py-2 pr-3 whitespace-nowrap tabular-nums">{dataHora(m.quando)}</td>
                    <td className="min-w-44 py-2 pr-3">{m.produto}</td>
                    <td className="py-2 pr-3">{m.local}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{m.tipoNome}</td>
                    <td
                      className={`py-2 pr-3 text-right tabular-nums ${m.quantidade < 0 ? "text-danger" : "text-[#00a8ff]"}`}
                    >
                      {m.quantidade > 0 ? "+" : ""}
                      {fmtQtd(m.quantidade)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{fmtQtd(m.saldoApos)}</td>
                    <td className="py-2 pr-3">{m.motivo}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {m.orcamento
                        ? `Orçamento ${m.orcamento}`
                        : m.notaEntrada
                          ? `NF-e ${m.notaEntrada}`
                          : ""}
                    </td>
                    <td className="py-2 pr-3">{m.usuario}</td>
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
