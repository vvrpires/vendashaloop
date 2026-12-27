import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button, Card, Field, SelectInput, TextInput } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import { brl } from "@/lib/money";
import { listContas, relatorioFinanceiro } from "@/lib/financeiro.functions";

export const Route = createFileRoute("/_app/relatorios-financeiros")({
  component: RelatoriosFinanceirosPage,
});

// rev.72: Financeiro › Relatórios Financeiros (tl_rel_financeiro): resumo por categoria, forma de pagamento,
// conta bancária e inadimplência (títulos vencidos). Imprimir e exportar (CSV).

type Dados = Awaited<ReturnType<typeof relatorioFinanceiro>>;
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");
const num = (v) => Number(v).toFixed(2).replace(".", ",");

function csv(linhas: (string | number)[][]) {
  return linhas.map((l) => l.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";")).join("\r\n");
}

export function RelatoriosFinanceirosPage() {
  const [f, setF] = useState({ de: "", ate: "", contaId: "" });
  const [secao, setSecao] = useState("todos");
  const [dados, setDados] = useState<Dados | null>(null);
  const [contas, setContas] = useState<{ id: number; nome: string }[]>([]);
  const [erro, setErro] = useState("");

  async function carregar(filtro = f) {
    setErro("");
    try {
      const d = await relatorioFinanceiro({ data: filtro });
      setDados(d);
      setF({ ...filtro, de: d.filtro.de, ate: d.filtro.ate });
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível gerar o relatório.");
    }
  }
  useEffect(() => {
    void carregar();
    listContas()
      .then((r) => setContas(r.contas.map((c) => ({ id: c.id, nome: c.nome }))))
      .catch(() => setContas([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function exportar() {
    if (!dados) return;
    const l: (string | number)[][] = [
      [`Relatório financeiro ${dataBr(dados.filtro.de)} a ${dataBr(dados.filtro.ate)}`],
      [],
    ];
    l.push(["RESUMO"], ["Receitas", num(dados.resumo.receitas)], ["Despesas", num(dados.resumo.despesas)]);
    l.push(
      ["Resultado", num(dados.resumo.resultado)],
      ["Inadimplência (a receber vencido)", num(dados.resumo.inadimplencia)],
    );
    l.push(["A pagar vencido", num(dados.resumo.pagarVencido)], []);
    l.push(["POR CATEGORIA"], ["Tipo", "Categoria", "Baixas", "Valor", "Juros", "Descontos"]);
    dados.porCategoria.forEach((c) =>
      l.push([c.tipo, c.nome, c.qtd, num(c.valor), num(c.juros), num(c.desconto)]),
    );
    l.push([], ["POR FORMA DE PAGAMENTO"], ["Tipo", "Forma", "Baixas", "Valor"]);
    dados.porForma.forEach((c) => l.push([c.tipo, c.nome, c.qtd, num(c.valor)]));
    l.push([], ["POR CONTA"], ["Conta", "Entradas", "Saídas", "Transferências (líquido)", "Saldo atual"]);
    dados.porConta.forEach((c) =>
      l.push([c.nome, num(c.entradas), num(c.saidas), num(c.transferencias), num(c.saldoAtual)]),
    );
    l.push(
      [],
      ["INADIMPLÊNCIA (A RECEBER VENCIDO)"],
      ["Cliente", "Descrição", "Parcela", "Vencimento", "Dias de atraso", "Saldo"],
    );
    dados.vencidosReceber.forEach((v) =>
      l.push([v.cliente, v.descricao, v.parcela, dataBr(v.vencimento), v.dias, num(v.saldo)]),
    );
    l.push(
      [],
      ["CONTAS A PAGAR VENCIDAS"],
      ["Fornecedor", "Descrição", "Documento", "Vencimento", "Dias de atraso", "Saldo"],
    );
    dados.vencidosPagar.forEach((v) =>
      l.push([v.fornecedor, v.descricao, v.documento, dataBr(v.vencimento), v.dias, num(v.saldo)]),
    );
    const url = URL.createObjectURL(new Blob(["\ufeff" + csv(l)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `relatorio-financeiro-${dados.filtro.de}-a-${dados.filtro.ate}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  const mostra = (s: string) => secao === "todos" || secao === s;
  const th = "border-b border-line py-1.5 pr-3 text-left font-semibold";
  const thr = "border-b border-line py-1.5 pr-3 text-right font-semibold";
  const td = "border-b border-line py-1.5 pr-3 align-top";
  const tdr = "border-b border-line py-1.5 pr-3 text-right whitespace-nowrap";

  return (
    <div className="space-y-4">
      <div className="no-print">
        <h1 className="font-display text-3xl font-medium tracking-tight">Relatórios Financeiros</h1>
        <p className="text-sm text-muted">
          Pelo que foi recebido e pago no período (baixas). Inadimplência considera os títulos vencidos até
          hoje.
        </p>
      </div>
      <Card className="no-print">
        <div className="grid gap-3 md:grid-cols-[1fr_1fr_2fr_2fr_auto] md:items-end">
          <Field label="De">
            <TextInput type="date" value={f.de} onChange={(e) => setF({ ...f, de: e.target.value })} />
          </Field>
          <Field label="Até">
            <TextInput type="date" value={f.ate} onChange={(e) => setF({ ...f, ate: e.target.value })} />
          </Field>
          <Field label="Conta">
            <SelectInput
              aria-label="Conta"
              value={f.contaId}
              onChange={(e) => setF({ ...f, contaId: e.target.value })}
            >
              <option value="">Todas</option>
              {contas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field label="Relatório">
            <SelectInput aria-label="Seção" value={secao} onChange={(e) => setSecao(e.target.value)}>
              <option value="todos">Completo</option>
              <option value="categoria">Por categoria</option>
              <option value="forma">Por forma de pagamento</option>
              <option value="conta">Por conta bancária</option>
              <option value="inadimplencia">Inadimplência</option>
            </SelectInput>
          </Field>
          <Button
            type="button"
            onClick={() => void comCarregando("Gerando o relatório...", () => carregar())}
          >
            Gerar
          </Button>
        </div>
        <div className="mt-3 flex gap-2">
          <Button type="button" disabled={!dados} onClick={() => window.print()}>
            Imprimir
          </Button>
          <Button variant="ghost" type="button" disabled={!dados} onClick={exportar}>
            Exportar (CSV)
          </Button>
        </div>
      </Card>
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}

      {dados ? (
        <div className="space-y-4 text-sm">
          <p className="print-only text-base font-semibold">
            Relatório financeiro — {dataBr(dados.filtro.de)} a {dataBr(dados.filtro.ate)}
          </p>
          <div className="grid gap-3 sm:grid-cols-5">
            {[
              ["Receitas (recebido)", dados.resumo.receitas, "text-[#27ae60]"],
              ["Despesas (pago)", dados.resumo.despesas, "text-danger"],
              [
                "Resultado",
                dados.resumo.resultado,
                dados.resumo.resultado < 0 ? "text-danger" : "text-[#00a8ff]",
              ],
              ["Inadimplência", dados.resumo.inadimplencia, dados.resumo.inadimplencia ? "text-danger" : ""],
              [
                "A pagar vencido",
                dados.resumo.pagarVencido,
                dados.resumo.pagarVencido ? "text-[#c47f00]" : "",
              ],
            ].map(([rotulo, valor, cor]) => (
              <Card key={String(rotulo)}>
                <p className="text-xs text-muted">{rotulo}</p>
                <p className={`text-lg font-semibold ${cor}`}>{brl(Number(valor))}</p>
              </Card>
            ))}
          </div>

          {mostra("categoria") ? (
            <Card>
              <h2 className="mb-2 text-lg font-semibold">Por categoria</h2>
              {dados.porCategoria.length === 0 ? (
                <p className="text-muted">Nenhuma baixa no período.</p>
              ) : null}
              {dados.porCategoria.length ? (
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className={th}>Tipo</th>
                      <th className={th}>Categoria</th>
                      <th className={thr}>Baixas</th>
                      <th className={thr}>Juros</th>
                      <th className={thr}>Descontos</th>
                      <th className={thr}>Valor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dados.porCategoria.map((c) => (
                      <tr key={c.tipo + c.nome}>
                        <td className={td}>{c.tipo === "receita" ? "Receita" : "Despesa"}</td>
                        <td className={td}>{c.nome}</td>
                        <td className={tdr}>{c.qtd}</td>
                        <td className={tdr}>{brl(c.juros)}</td>
                        <td className={tdr}>{brl(c.desconto)}</td>
                        <td
                          className={`${tdr} font-semibold ${c.tipo === "receita" ? "text-[#27ae60]" : "text-danger"}`}
                        >
                          {brl(c.valor)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </Card>
          ) : null}

          {mostra("forma") ? (
            <Card>
              <h2 className="mb-2 text-lg font-semibold">Por forma de pagamento</h2>
              {dados.porForma.length === 0 ? <p className="text-muted">Nenhuma baixa no período.</p> : null}
              {dados.porForma.length ? (
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className={th}>Tipo</th>
                      <th className={th}>Forma</th>
                      <th className={thr}>Baixas</th>
                      <th className={thr}>Valor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dados.porForma.map((c) => (
                      <tr key={c.tipo + c.nome}>
                        <td className={td}>{c.tipo === "receita" ? "Recebido" : "Pago"}</td>
                        <td className={td}>{c.nome}</td>
                        <td className={tdr}>{c.qtd}</td>
                        <td className={`${tdr} font-semibold`}>{brl(c.valor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </Card>
          ) : null}

          {mostra("conta") ? (
            <Card>
              <h2 className="mb-2 text-lg font-semibold">Por conta bancária</h2>
              <table className="w-full">
                <thead>
                  <tr>
                    <th className={th}>Conta</th>
                    <th className={thr}>Entradas</th>
                    <th className={thr}>Saídas</th>
                    <th className={thr}>Transferências</th>
                    <th className={thr}>Saldo atual</th>
                  </tr>
                </thead>
                <tbody>
                  {dados.porConta.map((c) => (
                    <tr key={c.nome}>
                      <td className={td}>
                        {c.nome}
                        {c.ativo ? "" : " (inativa)"}
                      </td>
                      <td className={`${tdr} text-[#27ae60]`}>{brl(c.entradas)}</td>
                      <td className={`${tdr} text-danger`}>{brl(c.saidas)}</td>
                      <td className={tdr}>{brl(c.transferencias)}</td>
                      <td className={`${tdr} font-semibold ${c.saldoAtual < 0 ? "text-danger" : ""}`}>
                        {brl(c.saldoAtual)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : null}

          {mostra("inadimplencia") ? (
            <>
              <Card>
                <h2 className="mb-2 text-lg font-semibold">Inadimplência por cliente</h2>
                {dados.inadimplentes.length === 0 ? (
                  <p className="text-muted">Nenhum título vencido em aberto.</p>
                ) : null}
                {dados.inadimplentes.length ? (
                  <table className="w-full">
                    <thead>
                      <tr>
                        <th className={th}>Cliente</th>
                        <th className={thr}>Títulos</th>
                        <th className={thr}>Maior atraso</th>
                        <th className={thr}>Valor vencido</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dados.inadimplentes.map((c) => (
                        <tr key={c.cliente}>
                          <td className={td}>
                            {c.cliente}
                            {c.doc ? <span className="text-muted"> ({c.doc})</span> : null}
                          </td>
                          <td className={tdr}>{c.titulos}</td>
                          <td className={tdr}>{c.maiorAtraso} dia(s)</td>
                          <td className={`${tdr} font-semibold text-danger`}>{brl(c.valor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}
              </Card>
              {dados.vencidosReceber.length ? (
                <Card>
                  <h2 className="mb-2 text-lg font-semibold">Títulos a receber vencidos</h2>
                  <table className="w-full">
                    <thead>
                      <tr>
                        <th className={th}>Vencimento</th>
                        <th className={th}>Cliente</th>
                        <th className={th}>Descrição</th>
                        <th className={thr}>Atraso</th>
                        <th className={thr}>Saldo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dados.vencidosReceber.map((v, i) => (
                        <tr key={i}>
                          <td className={td}>{dataBr(v.vencimento)}</td>
                          <td className={td}>{v.cliente}</td>
                          <td className={td}>
                            {v.descricao}
                            {v.parcela ? <span className="text-muted"> · {v.parcela}</span> : null}
                          </td>
                          <td className={tdr}>{v.dias} dia(s)</td>
                          <td className={`${tdr} font-semibold`}>{brl(v.saldo)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Card>
              ) : null}
              {dados.vencidosPagar.length ? (
                <Card>
                  <h2 className="mb-2 text-lg font-semibold">Contas a pagar vencidas</h2>
                  <table className="w-full">
                    <thead>
                      <tr>
                        <th className={th}>Vencimento</th>
                        <th className={th}>Fornecedor</th>
                        <th className={th}>Descrição</th>
                        <th className={thr}>Atraso</th>
                        <th className={thr}>Saldo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dados.vencidosPagar.map((v, i) => (
                        <tr key={i}>
                          <td className={td}>{dataBr(v.vencimento)}</td>
                          <td className={td}>{v.fornecedor}</td>
                          <td className={td}>
                            {v.descricao}
                            {v.documento ? <span className="text-muted"> · doc. {v.documento}</span> : null}
                          </td>
                          <td className={tdr}>{v.dias} dia(s)</td>
                          <td className={`${tdr} font-semibold`}>{brl(v.saldo)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Card>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
