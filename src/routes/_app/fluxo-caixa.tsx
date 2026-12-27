import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button, Card, Field, SelectInput, TextInput } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import { brl } from "@/lib/money";
import {
  conciliarOfx,
  fluxoCaixa,
  lerExtratoOfx,
  listCategorias,
  listImportacoesOfx,
} from "@/lib/financeiro.functions";

export const Route = createFileRoute("/_app/fluxo-caixa")({ component: FluxoCaixaPage });

// rev.70: Financeiro › Fluxo de Caixa (tl_fluxo_caixa): saldos, extrato realizado/previsto e conciliação OFX

type Fluxo = Awaited<ReturnType<typeof fluxoCaixa>>;
type Extrato = Awaited<ReturnType<typeof lerExtratoOfx>>;
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");
const TIPOS = {
  caixa: "Caixa físico",
  corrente: "Conta corrente",
  poupanca: "Poupança",
  carteira: "Carteira digital",
};
const MAX = 5 * 1024 * 1024;

export function FluxoCaixaPage() {
  const [aba, setAba] = useState("extrato");
  const [f, setF] = useState({ de: "", ate: "", contaId: "", modo: "realizado" });
  const [dados, setDados] = useState<Fluxo | null>(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  // conciliação
  const [contaOfx, setContaOfx] = useState("");
  const [arquivo, setArquivo] = useState<{ nome: string; conteudo: string } | null>(null);
  const [extrato, setExtrato] = useState<Extrato | null>(null);
  const [decisoes, setDecisoes] = useState<
    Record<string, { acao: string; tituloId: number; categoriaId: string }>
  >({});
  const [cats, setCats] = useState<Awaited<ReturnType<typeof listCategorias>>>([]);
  const [importacoes, setImportacoes] = useState<Awaited<ReturnType<typeof listImportacoesOfx>>>([]);
  const [chave, setChave] = useState(0);

  async function carregar(filtro = f) {
    try {
      const d = await fluxoCaixa({ data: filtro });
      setDados(d);
      setF({ ...filtro, de: d.filtro.de, ate: d.filtro.ate });
      if (!contaOfx) setContaOfx(String(d.contas.find((c) => c.ativo && c.tipo !== "caixa")?.id ?? ""));
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível carregar o fluxo de caixa.");
    }
  }
  useEffect(() => {
    void carregar();
    listCategorias()
      .then((c) => setCats(c.filter((x) => x.ativo)))
      .catch(() => setCats([]));
    listImportacoesOfx()
      .then(setImportacoes)
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function escolherArquivo(file) {
    setErro("");
    setExtrato(null);
    if (!file) return setArquivo(null);
    if (!/\.ofx$/i.test(file.name)) {
      setErro("Escolha um arquivo .ofx.");
      return;
    }
    if (file.size > MAX) {
      setErro("O arquivo passa de 5 MB.");
      return;
    }
    // UTF-8 quando for válido; senão Latin-1 (comum no OFX 1.x dos bancos brasileiros)
    void file.arrayBuffer().then((buf) => {
      let conteudo = "";
      try {
        conteudo = new TextDecoder("utf-8", { fatal: true }).decode(buf);
      } catch {
        conteudo = new TextDecoder("iso-8859-1").decode(buf);
      }
      setArquivo({ nome: file.name, conteudo });
    });
  }

  async function lerExtrato() {
    if (!arquivo || !contaOfx) return setErro("Escolha a conta e o arquivo .ofx.");
    setErro("");
    setAviso("");
    try {
      const r = await comCarregando("Lendo o extrato...", () =>
        lerExtratoOfx({ data: { contaId: contaOfx, nome: arquivo.nome, conteudo: arquivo.conteudo } }),
      );
      setExtrato(r);
      setDecisoes(
        Object.fromEntries(
          r.itens.map((t) => [
            t.fitid,
            { acao: t.importada ? "" : t.acao, tituloId: t.tituloId, categoriaId: "" },
          ]),
        ),
      );
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível ler o extrato.");
    }
  }

  async function conciliar() {
    if (!extrato || !arquivo) return;
    setErro("");
    setAviso("");
    const lista = Object.entries(decisoes)
      .filter(([, d]) => d.acao)
      .map(([fitid, d]) => ({ fitid, ...d }));
    if (!lista.length) return setErro("Nenhum lançamento para conciliar.");
    try {
      const r = await comCarregando("Conciliando o extrato...", () =>
        conciliarOfx({
          data: { contaId: contaOfx, nome: arquivo.nome, conteudo: arquivo.conteudo, decisoes: lista },
        }),
      );
      setAviso(
        `Extrato conciliado: ${r.baixado} baixa(s), ${r.lancado} lançamento(s) novo(s), ${r.ignorado} ignorado(s).`,
      );
      setExtrato(null);
      setArquivo(null);
      setChave((n) => n + 1);
      await carregar();
      setImportacoes(await listImportacoesOfx());
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível conciliar.");
    }
  }

  const ativas = dados?.contas.filter((c) => c.ativo) ?? [];
  const total = ativas.reduce((t, c) => t + c.saldo, 0);
  const pendentes = extrato?.itens.filter((t) => !t.importada).length ?? 0;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-3xl font-medium tracking-tight">Fluxo de Caixa</h1>
        <p className="text-sm text-muted">
          Saldos das contas, extrato do período e conciliação do extrato do banco (OFX).
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {ativas.map((c) => (
          <Card key={c.id}>
            <p className="text-xs text-muted">{TIPOS[c.tipo]}</p>
            <p className="font-semibold">{c.nome}</p>
            <p className={`text-xl font-semibold ${c.saldo < 0 ? "text-danger" : ""}`}>{brl(c.saldo)}</p>
          </Card>
        ))}
        <Card>
          <p className="text-xs text-muted">Todas as contas ativas</p>
          <p className="font-semibold">Saldo Total Consolidado</p>
          <p className={`text-xl font-semibold ${total < 0 ? "text-danger" : "text-[#00a8ff]"}`}>
            {brl(total)}
          </p>
        </Card>
      </div>
      <div className="flex flex-wrap gap-2">
        {[
          ["extrato", "Extrato"],
          ...(dados?.podeConciliar ? [["ofx", "Conciliação OFX"]] : []),
          ["importacoes", "Importações"],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`rounded px-3 py-2 text-sm font-semibold ${aba === id ? "bg-accent text-accent-fg" : "text-muted hover:text-ink"}`}
            onClick={() => setAba(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="text-sm text-[#00a8ff]">{aviso}</p> : null}

      {aba === "extrato" && dados ? (
        <>
          <Card>
            <div className="grid gap-3 md:grid-cols-[1fr_1fr_2fr_1fr_auto] md:items-end">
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
                  <option value="">Todas as contas ativas</option>
                  {dados.contas.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome}
                      {c.ativo ? "" : " (inativa)"}
                    </option>
                  ))}
                </SelectInput>
              </Field>
              <Field label="Visão">
                <SelectInput
                  aria-label="Visão"
                  value={f.modo}
                  onChange={(e) => setF({ ...f, modo: e.target.value })}
                >
                  <option value="realizado">Realizado</option>
                  <option value="previsto">Previsto</option>
                </SelectInput>
              </Field>
              <Button
                type="button"
                onClick={() => void comCarregando("Montando o extrato...", () => carregar())}
              >
                Ver
              </Button>
            </div>
            <p className="mt-2 text-xs text-muted">
              Realizado: só o que entrou e saiu. Previsto: inclui os títulos em aberto que vencem no período.
            </p>
          </Card>
          <div className="grid gap-3 sm:grid-cols-4">
            {[
              ["Saldo em " + dataBr(dados.filtro.de), dados.saldoAnterior, ""],
              ["Entradas", dados.entradas, "text-[#27ae60]"],
              ["Saídas", dados.saidas, "text-danger"],
              [
                (dados.filtro.modo === "previsto" ? "Saldo previsto em " : "Saldo em ") +
                  dataBr(dados.filtro.ate),
                dados.saldoFinal,
                "text-[#00a8ff]",
              ],
            ].map(([rotulo, valor, cor]) => (
              <Card key={String(rotulo)}>
                <p className="text-xs text-muted">{rotulo}</p>
                <p className={`text-lg font-semibold ${cor}`}>{brl(Number(valor))}</p>
              </Card>
            ))}
          </div>
          {dados.filtro.modo === "previsto" && (dados.atrasados.receber || dados.atrasados.pagar) ? (
            <p className="text-sm text-[#c47f00]">
              Fora da previsão: vencidos em aberto — a receber {brl(dados.atrasados.receber)}, a pagar{" "}
              {brl(dados.atrasados.pagar)}.
            </p>
          ) : null}
          <Card>
            {dados.extrato.length === 0 ? (
              <p className="text-sm text-muted">Nenhum lançamento no período.</p>
            ) : null}
            {dados.extrato.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-muted">
                      <th className="py-2 pr-3">Data</th>
                      <th className="py-2 pr-3">Descrição</th>
                      <th className="py-2 pr-3">Cliente / fornecedor</th>
                      <th className="py-2 pr-3">Categoria</th>
                      <th className="py-2 pr-3">Conta</th>
                      <th className="py-2 pr-3 text-right">Entrada</th>
                      <th className="py-2 pr-3 text-right">Saída</th>
                      <th className="py-2 text-right">Saldo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dados.extrato.map((l, i) => (
                      <tr key={i} className={`border-b border-line ${l.previsto ? "italic text-muted" : ""}`}>
                        <td className="py-1.5 pr-3 whitespace-nowrap">{dataBr(l.data)}</td>
                        <td className="py-1.5 pr-3">
                          {l.descricao}
                          {l.previsto ? (
                            <span className="ml-1 rounded bg-line px-1 text-xs not-italic">previsto</span>
                          ) : null}
                          {l.origem === "ofx" ? (
                            <span className="ml-1 rounded bg-line px-1 text-xs">OFX</span>
                          ) : null}
                        </td>
                        <td className="py-1.5 pr-3">{l.pessoa || "—"}</td>
                        <td className="py-1.5 pr-3">{l.categoria || "—"}</td>
                        <td className="py-1.5 pr-3">{l.conta || "—"}</td>
                        <td className="py-1.5 pr-3 text-right text-[#27ae60]">
                          {l.tipo === "entrada" ? brl(l.valor) : ""}
                        </td>
                        <td className="py-1.5 pr-3 text-right whitespace-nowrap text-danger">
                          {l.tipo === "saida" ? brl(l.valor) : ""}
                        </td>
                        <td className={`py-1.5 text-right font-semibold whitespace-nowrap ${l.saldo < 0 ? "text-danger" : ""}`}>
                          {brl(l.saldo)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </Card>
        </>
      ) : null}

      {aba === "ofx" && dados ? (
        <>
          <Card>
            <div className="grid gap-3 md:grid-cols-[1fr_2fr_auto] md:items-end">
              <Field label="Conta do extrato">
                <SelectInput
                  aria-label="Conta do extrato"
                  value={contaOfx}
                  onChange={(e) => setContaOfx(e.target.value)}
                >
                  <option value="">Selecione…</option>
                  {ativas.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome}
                    </option>
                  ))}
                </SelectInput>
              </Field>
              <Field label="Arquivo .ofx (até 5 MB)">
                <input
                  key={chave}
                  type="file"
                  accept=".ofx"
                  aria-label="Arquivo OFX"
                  className="block w-full text-sm"
                  onChange={(e) => escolherArquivo(e.target.files?.[0])}
                />
              </Field>
              <Button type="button" disabled={!arquivo || !contaOfx} onClick={() => void lerExtrato()}>
                Ler extrato
              </Button>
            </div>
            <p className="mt-2 text-xs text-muted">
              Extrato de qualquer banco em OFX. Lançamentos já importados (mesmo FITID) não entram de novo.
            </p>
          </Card>
          {extrato ? (
            <Card>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm">
                  <span className="font-semibold">{extrato.conta}</span>
                  {extrato.inicio ? ` · ${dataBr(extrato.inicio)} a ${dataBr(extrato.fim)}` : ""} ·{" "}
                  {extrato.itens.length} lançamento(s), {pendentes} novo(s)
                  {extrato.recusadas.length ? ` · ${extrato.recusadas.length} sem dados válidos` : ""}
                </p>
                <Button type="button" disabled={!pendentes} onClick={() => void conciliar()}>
                  Conciliar
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-muted">
                      <th className="py-2 pr-3">Data</th>
                      <th className="py-2 pr-3">Descrição no banco</th>
                      <th className="py-2 pr-3 text-right">Valor</th>
                      <th className="py-2 pr-3">O que fazer</th>
                      <th className="py-2">Título / categoria</th>
                    </tr>
                  </thead>
                  <tbody>
                    {extrato.itens.map((t) => {
                      const d = decisoes[t.fitid] ?? { acao: "", tituloId: 0, categoriaId: "" };
                      const mudar = (m) => setDecisoes({ ...decisoes, [t.fitid]: { ...d, ...m } });
                      const tipoCat = t.valor > 0 ? "receita" : "despesa";
                      return (
                        <tr
                          key={t.fitid}
                          className={`border-b border-line ${t.importada ? "text-muted" : ""}`}
                        >
                          <td className="py-1.5 pr-3 whitespace-nowrap">{dataBr(t.data)}</td>
                          <td className="py-1.5 pr-3">{t.descricao || "—"}</td>
                          <td
                            className={`py-1.5 pr-3 text-right font-semibold ${t.valor > 0 ? "text-[#27ae60]" : "text-danger"}`}
                          >
                            {brl(t.valor)}
                          </td>
                          <td className="py-1.5 pr-3">
                            {t.importada ? (
                              "Já importado"
                            ) : (
                              <SelectInput
                                aria-label={`Ação ${t.fitid}`}
                                value={d.acao}
                                onChange={(e) => mudar({ acao: e.target.value })}
                              >
                                {t.candidatos.length ? (
                                  <option value="baixar">Dar baixa em título</option>
                                ) : null}
                                <option value="lancar">
                                  Lançar novo ({t.valor > 0 ? "receita" : "despesa"})
                                </option>
                                <option value="ignorar">Ignorar</option>
                              </SelectInput>
                            )}
                          </td>
                          <td className="py-1.5">
                            {!t.importada && d.acao === "baixar" ? (
                              <SelectInput
                                aria-label={`Título ${t.fitid}`}
                                value={d.tituloId}
                                onChange={(e) => mudar({ tituloId: Number(e.target.value) })}
                              >
                                {t.candidatos.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {dataBr(c.vencimento)} · {c.pessoa || c.descricao} · {brl(c.valor)}
                                    {c.dias ? ` (${c.dias} dia(s) de diferença)` : ""}
                                  </option>
                                ))}
                              </SelectInput>
                            ) : null}
                            {!t.importada && d.acao === "lancar" ? (
                              <SelectInput
                                aria-label={`Categoria ${t.fitid}`}
                                value={d.categoriaId}
                                onChange={(e) => mudar({ categoriaId: e.target.value })}
                              >
                                <option value="">Sem categoria</option>
                                {cats
                                  .filter((c) => c.tipo === tipoCat)
                                  .map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.nome}
                                    </option>
                                  ))}
                              </SelectInput>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : null}
        </>
      ) : null}

      {aba === "importacoes" ? (
        <Card>
          {importacoes.length === 0 ? <p className="text-sm text-muted">Nenhum extrato importado.</p> : null}
          {importacoes.length ? (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-muted">
                  <th className="py-2 pr-3">Quando</th>
                  <th className="py-2 pr-3">Conta</th>
                  <th className="py-2 pr-3">Arquivo</th>
                  <th className="py-2 pr-3">Período</th>
                  <th className="py-2 pr-3">Baixas / novos / ignorados</th>
                  <th className="py-2">Usuário</th>
                </tr>
              </thead>
              <tbody>
                {importacoes.map((i) => (
                  <tr key={i.id} className="border-b border-line">
                    <td className="py-1.5 pr-3">{new Date(i.em).toLocaleString("pt-BR")}</td>
                    <td className="py-1.5 pr-3">{i.conta}</td>
                    <td className="py-1.5 pr-3">{i.arquivo}</td>
                    <td className="py-1.5 pr-3">
                      {i.inicio ? `${dataBr(i.inicio)} a ${dataBr(i.fim)}` : "—"}
                    </td>
                    <td className="py-1.5 pr-3">
                      {i.baixadas} / {i.lancadas} / {i.ignoradas}
                    </td>
                    <td className="py-1.5">{i.usuario}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
