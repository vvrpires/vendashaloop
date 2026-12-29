import { createFileRoute } from "@tanstack/react-router";
import { ConfigEncargos } from "@/components/config-encargos";
import { useEffect, useState } from "react";
import { CampoMoeda } from "@/components/campo-moeda";
import { Button, Card, Field, SelectInput, TextInput } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import { caixaAlta } from "@/lib/mascaras";
import { brl, todayIso } from "@/lib/money";
import {
  cancelarTransferencia,
  deleteConta,
  listCategorias,
  listContas,
  listFormasPagamento,
  listTransferencias,
  saveCategoria,
  saveConta,
  saveFormasPagamento,
  transferir,
} from "@/lib/financeiro.functions";
import { opcoesIntegracao } from "@/lib/integracoes.functions";

export const Route = createFileRoute("/_app/contas-bancarias")({ component: ContasBancariasPage });

// rev.67: Financeiro › Contas e Caixas (tl_contas_bancarias)

const TIPOS = {
  caixa: "Caixa físico",
  corrente: "Conta corrente",
  poupanca: "Poupança",
  carteira: "Carteira digital",
};
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");

type Conta = Awaited<ReturnType<typeof listContas>>["contas"][number];
const vazia = () => ({
  id: 0,
  nome: "",
  tipo: "corrente",
  banco: "",
  agencia: "",
  numero: "",
  saldoInicial: 0,
  dataReferencia: todayIso(),
  padrao: false,
  ativo: true,
  integracaoId: "",
});

// rev.79: o assistente de primeira configuração abre uma aba só (contas ou formas), sem as outras
export function ContasBancariasPage({
  abaInicial = "contas",
  soAba = false,
}: { abaInicial?: string; soAba?: boolean } = {}) {
  const [aba, setAba] = useState(abaInicial);
  const [dados, setDados] = useState<Awaited<ReturnType<typeof listContas>> | null>(null);
  const [form, setForm] = useState<ReturnType<typeof vazia> | null>(null);
  const [transf, setTransf] = useState<Awaited<ReturnType<typeof listTransferencias>>>([]);
  const [novaT, setNovaT] = useState({
    origemId: "",
    destinoId: "",
    valor: 0,
    data: todayIso(),
    descricao: "",
  });
  const [formas, setFormas] = useState<Awaited<ReturnType<typeof listFormasPagamento>>>([]);
  const [novaForma, setNovaForma] = useState("");
  const [cats, setCats] = useState<Awaited<ReturnType<typeof listCategorias>>>([]);
  const [novaCat, setNovaCat] = useState({ nome: "", tipo: "despesa" });
  // rev.71: integrações configuradas pela TI (só nome; sem credenciais)
  const [integracoes, setIntegracoes] = useState<Awaited<ReturnType<typeof opcoesIntegracao>>>([]);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");

  async function carregar() {
    try {
      const d = await listContas();
      setDados(d);
      const [t, f, c] = await Promise.all([listTransferencias(), listFormasPagamento(), listCategorias()]);
      setTransf(t);
      setFormas(f);
      setCats(c);
      setIntegracoes(await opcoesIntegracao().catch(() => []));
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível carregar.");
    }
  }
  useEffect(() => {
    void carregar();
  }, []);

  async function executar(msg: string, fn: () => Promise<unknown>, ok: string) {
    setErro("");
    setAviso("");
    try {
      await comCarregando(msg, fn);
      setAviso(ok);
      await carregar();
      return true;
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível concluir.");
      return false;
    }
  }

  const pode = dados?.pode;
  const contas = dados?.contas ?? [];
  const ativas = contas.filter((c) => c.ativo);
  const total = ativas.reduce((s, c) => s + c.saldo, 0);
  const abas = [
    ["contas", "Contas e Caixas"],
    ["transferencias", "Transferências"],
    ...(pode?.config
      ? [
          ["formas", "Formas de pagamento"],
          ["categorias", "Categorias"],
          ["encargos", "Multa e juros"],
        ]
      : []),
  ];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-3xl font-medium tracking-tight">Contas e Caixas</h1>
        <p className="text-sm text-muted">
          Onde o dinheiro circula. O saldo é o saldo inicial mais as entradas e menos as saídas lançadas.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {ativas.map((c) => (
          <Card key={c.id}>
            <p className="text-xs text-muted">
              {TIPOS[c.tipo]}
              {c.padrao ? " · padrão" : ""}
            </p>
            <p className="font-semibold">{c.nome}</p>
            <p className={`text-xl font-semibold ${c.saldo < 0 ? "text-danger" : ""}`}>{brl(c.saldo)}</p>
          </Card>
        ))}
        {ativas.length ? (
          <Card>
            <p className="text-xs text-muted">Todas as contas ativas</p>
            <p className="font-semibold">Saldo consolidado</p>
            <p className={`text-xl font-semibold ${total < 0 ? "text-danger" : "text-[#00a8ff]"}`}>
              {brl(total)}
            </p>
          </Card>
        ) : null}
      </div>
      <div className={soAba ? "hidden" : "flex flex-wrap gap-2"}>
        {abas.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`rounded px-3 py-2 text-sm font-semibold ${aba === id ? "bg-accent text-accent-fg" : "text-muted hover:text-ink"}`}
            onClick={() => {
              setAba(id);
              setErro("");
              setAviso("");
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="text-sm text-[#00a8ff]">{aviso}</p> : null}

      {aba === "contas" ? (
        <>
          {form ? (
            <Card>
              <h2 className="mb-3 text-lg font-semibold">{form.id ? "Editar conta" : "Nova conta"}</h2>
              <form
                className="grid gap-3 sm:grid-cols-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void executar("Salvando a conta...", () => saveConta({ data: form }), "Conta salva.").then(
                    (ok) => ok && setForm(null),
                  );
                }}
              >
                <Field label="Nome">
                  <TextInput
                    value={form.nome}
                    onChange={(e) => setForm({ ...form, nome: caixaAlta(e.target.value) })}
                  />
                </Field>
                <Field label="Tipo">
                  <SelectInput
                    aria-label="Tipo"
                    value={form.tipo}
                    onChange={(e) => setForm({ ...form, tipo: e.target.value })}
                  >
                    {Object.entries(TIPOS).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </SelectInput>
                </Field>
                <Field label="Banco">
                  <TextInput
                    value={form.banco}
                    disabled={form.tipo === "caixa"}
                    placeholder={form.tipo === "caixa" ? "—" : "Ex.: BANCO INTER"}
                    onChange={(e) => setForm({ ...form, banco: caixaAlta(e.target.value) })}
                  />
                </Field>
                <Field label="Agência">
                  <TextInput
                    value={form.agencia}
                    disabled={form.tipo === "caixa"}
                    onChange={(e) => setForm({ ...form, agencia: e.target.value.replace(/[^\d-xX]/g, "") })}
                  />
                </Field>
                <Field label="Conta">
                  <TextInput
                    value={form.numero}
                    disabled={form.tipo === "caixa"}
                    onChange={(e) => setForm({ ...form, numero: e.target.value.replace(/[^\d-xX]/g, "") })}
                  />
                </Field>
                <Field label="Integração bancária">
                  <SelectInput
                    aria-label="Integração bancária"
                    value={form.integracaoId ?? ""}
                    disabled={form.tipo === "caixa"}
                    onChange={(e) => setForm({ ...form, integracaoId: e.target.value })}
                  >
                    <option value="">Manual / OFX</option>
                    {integracoes
                      .filter((i) => i.ativo || String(i.id) === String(form.integracaoId))
                      .map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.nome}
                          {i.ativo ? "" : " (inativa)"}
                        </option>
                      ))}
                  </SelectInput>
                </Field>
                <Field label="Saldo inicial">
                  <CampoMoeda
                    value={form.saldoInicial}
                    onChange={(e) => setForm({ ...form, saldoInicial: Number(e.target.value) })}
                  />
                </Field>
                <Field label="Data de referência do saldo">
                  <TextInput
                    type="date"
                    value={form.dataReferencia}
                    onChange={(e) => setForm({ ...form, dataReferencia: e.target.value })}
                  />
                </Field>
                <div className="flex flex-wrap items-end gap-4 pb-2 text-sm">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={form.padrao}
                      onChange={(e) => setForm({ ...form, padrao: e.target.checked })}
                    />
                    Conta padrão
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={form.ativo}
                      onChange={(e) => setForm({ ...form, ativo: e.target.checked })}
                    />
                    Ativa
                  </label>
                </div>
                <div className="flex gap-2 sm:col-span-3">
                  <Button type="submit">Salvar conta</Button>
                  <Button variant="ghost" type="button" onClick={() => setForm(null)}>
                    Cancelar
                  </Button>
                </div>
              </form>
            </Card>
          ) : pode?.criar ? (
            <Button type="button" onClick={() => setForm(vazia())}>
              Nova conta
            </Button>
          ) : null}
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-muted">
                    <th className="py-2 pr-3">Conta</th>
                    <th className="py-2 pr-3">Tipo</th>
                    <th className="py-2 pr-3">Banco / agência / conta</th>
                    <th className="py-2 pr-3">Integração</th>
                    <th className="py-2 pr-3">Formas de pagamento</th>
                    <th className="py-2 pr-3 text-right">Saldo inicial</th>
                    <th className="py-2 pr-3 text-right">Saldo atual</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody>
                  {contas.map((c: Conta) => (
                    <tr key={c.id} className={`border-b border-line ${c.ativo ? "" : "text-muted"}`}>
                      <td className="py-2 pr-3 font-medium">
                        {c.nome}
                        {c.padrao ? <span className="ml-1 text-xs text-[#00a8ff]">(padrão)</span> : null}
                        {!c.ativo ? <span className="ml-1 text-xs">(inativa)</span> : null}
                      </td>
                      <td className="py-2 pr-3">{TIPOS[c.tipo]}</td>
                      <td className="py-2 pr-3">
                        {[c.banco, c.agencia, c.numero].filter(Boolean).join(" / ") || "—"}
                      </td>
                      <td className="py-2 pr-3">{c.integracao}</td>
                      <td className="py-2 pr-3">{c.formas || "—"}</td>
                      <td className="py-2 pr-3 text-right">
                        {brl(c.saldoInicial)}
                        <span className="block text-xs text-muted">em {dataBr(c.dataReferencia)}</span>
                      </td>
                      <td
                        className={`py-2 pr-3 text-right font-semibold ${c.saldo < 0 ? "text-danger" : ""}`}
                      >
                        {brl(c.saldo)}
                      </td>
                      <td className="py-2 text-right whitespace-nowrap">
                        {pode?.editar ? (
                          <Button
                            variant="ghost"
                            type="button"
                            onClick={() =>
                              setForm({
                                id: c.id,
                                nome: c.nome,
                                tipo: c.tipo,
                                banco: c.banco,
                                agencia: c.agencia,
                                numero: c.numero,
                                saldoInicial: c.saldoInicial,
                                dataReferencia: c.dataReferencia,
                                padrao: c.padrao,
                                ativo: c.ativo,
                                integracaoId: c.integracaoId ? String(c.integracaoId) : "",
                              })
                            }
                          >
                            Editar
                          </Button>
                        ) : null}
                        {pode?.excluir && !c.padrao && !c.movimentos ? (
                          <Button
                            variant="danger"
                            type="button"
                            onClick={() => {
                              if (!window.confirm(`Excluir a conta ${c.nome}?`)) return;
                              void executar(
                                "Excluindo...",
                                () => deleteConta({ data: { id: c.id } }),
                                "Conta excluída.",
                              );
                            }}
                          >
                            Excluir
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      ) : null}

      {aba === "transferencias" ? (
        <>
          {pode?.transferir ? (
            <Card>
              <h2 className="mb-1 text-lg font-semibold">Nova transferência</h2>
              <p className="mb-3 text-sm text-muted">
                Sangria, depósito ou movimentação entre contas da empresa. Não conta como receita nem despesa.
              </p>
              <form
                className="grid gap-3 md:grid-cols-[1fr_1fr_1fr_1fr_2fr_auto] md:items-end"
                onSubmit={(e) => {
                  e.preventDefault();
                  void executar(
                    "Transferindo...",
                    () =>
                      transferir({
                        data: {
                          ...novaT,
                          origemId: Number(novaT.origemId),
                          destinoId: Number(novaT.destinoId),
                        },
                      }),
                    "Transferência registrada.",
                  ).then((ok) => ok && setNovaT({ ...novaT, valor: 0, descricao: "" }));
                }}
              >
                <Field label="De">
                  <SelectInput
                    aria-label="Conta de origem"
                    value={novaT.origemId}
                    onChange={(e) => setNovaT({ ...novaT, origemId: e.target.value })}
                  >
                    <option value="">Selecione…</option>
                    {ativas.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nome}
                      </option>
                    ))}
                  </SelectInput>
                </Field>
                <Field label="Para">
                  <SelectInput
                    aria-label="Conta de destino"
                    value={novaT.destinoId}
                    onChange={(e) => setNovaT({ ...novaT, destinoId: e.target.value })}
                  >
                    <option value="">Selecione…</option>
                    {ativas
                      .filter((c) => String(c.id) !== novaT.origemId)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.nome}
                        </option>
                      ))}
                  </SelectInput>
                </Field>
                <Field label="Valor">
                  <CampoMoeda
                    value={novaT.valor}
                    onChange={(e) => setNovaT({ ...novaT, valor: Number(e.target.value) })}
                  />
                </Field>
                <Field label="Data">
                  <TextInput
                    type="date"
                    value={novaT.data}
                    onChange={(e) => setNovaT({ ...novaT, data: e.target.value })}
                  />
                </Field>
                <Field label="Descrição">
                  <TextInput
                    value={novaT.descricao}
                    placeholder="Ex.: SANGRIA DO CAIXA"
                    onChange={(e) => setNovaT({ ...novaT, descricao: caixaAlta(e.target.value) })}
                  />
                </Field>
                <Button type="submit">Transferir</Button>
              </form>
            </Card>
          ) : null}
          <Card>
            {transf.length === 0 ? <p className="text-sm text-muted">Nenhuma transferência.</p> : null}
            {transf.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-muted">
                      <th className="py-2 pr-3">Data</th>
                      <th className="py-2 pr-3">De</th>
                      <th className="py-2 pr-3">Para</th>
                      <th className="py-2 pr-3">Descrição</th>
                      <th className="py-2 pr-3">Usuário</th>
                      <th className="py-2 pr-3 text-right">Valor</th>
                      <th className="py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {transf.map((t) => (
                      <tr
                        key={t.id}
                        className={`border-b border-line ${t.cancelada ? "text-muted line-through" : ""}`}
                      >
                        <td className="py-2 pr-3">{dataBr(t.data)}</td>
                        <td className="py-2 pr-3">{t.origem}</td>
                        <td className="py-2 pr-3">{t.destino}</td>
                        <td className="py-2 pr-3">{t.descricao}</td>
                        <td className="py-2 pr-3">{t.usuario}</td>
                        <td className="py-2 pr-3 text-right">{brl(t.valor)}</td>
                        <td className="py-2 text-right">
                          {pode?.transferir && !t.cancelada ? (
                            <Button
                              variant="ghost"
                              type="button"
                              onClick={() => {
                                if (
                                  !window.confirm(
                                    "Cancelar esta transferência? Os saldos voltam ao que eram.",
                                  )
                                )
                                  return;
                                void executar(
                                  "Cancelando...",
                                  () => cancelarTransferencia({ data: { id: t.id } }),
                                  "Transferência cancelada.",
                                );
                              }}
                            >
                              Cancelar
                            </Button>
                          ) : null}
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

      {aba === "formas" ? (
        <Card>
          <p className="mb-3 text-sm text-muted">
            Conta que recebe ou paga por padrão em cada forma de pagamento (ex.: Dinheiro → Caixa físico, PIX
            → conta PJ). Na baixa do título dá para trocar.
          </p>
          <p className="mb-3 text-sm text-muted">
            <b>Recebida no balcão</b>: o vendedor pode salvar a venda como paga (dinheiro, cartão na
            maquininha) e o recebimento fica "a conferir" em Contas a Receber › Conferência de caixa. Nas
            outras formas (Pix, boleto, transferência) a venda só fica paga pelo aviso do banco ou pela baixa
            do Financeiro.
          </p>
          <p className="mb-3 text-sm text-muted">
            <b>Ao confirmar a venda</b>: o sistema gera a cobrança no banco ligado à conta da forma (Pix com
            QR Code, um boleto por parcela) ou mostra os dados da conta para transferência.{" "}
            <b>Parcelamento</b>: quais formas aceitam parcelas no orçamento.
          </p>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-muted">
                <th className="py-2 pr-3">Forma de pagamento</th>
                <th className="py-2 pr-3">Conta padrão</th>
                <th className="py-2 pr-3">Parcelamento</th>
                <th className="py-2 pr-3">Ao confirmar a venda</th>
                <th className="py-2 pr-3">Recebida no balcão</th>
                <th className="py-2 pr-3">Ativa</th>
              </tr>
            </thead>
            <tbody>
              {formas.map((f, i) => (
                <tr key={f.id} className="border-b border-line">
                  <td className="py-2 pr-3 font-medium">{f.nome}</td>
                  <td className="py-2 pr-3">
                    <SelectInput
                      aria-label={`Conta de ${f.nome}`}
                      value={f.contaId ?? ""}
                      onChange={(e) => {
                        const lista = [...formas];
                        lista[i] = { ...f, contaId: e.target.value ? Number(e.target.value) : null };
                        setFormas(lista);
                      }}
                    >
                      <option value="">Escolher na hora</option>
                      {ativas.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.nome}
                        </option>
                      ))}
                    </SelectInput>
                  </td>
                  <td className="py-2 pr-3">
                    <SelectInput
                      aria-label={`Parcelamento de ${f.nome}`}
                      value={f.parcelamento}
                      onChange={(e) => {
                        const lista = [...formas];
                        lista[i] = { ...f, parcelamento: e.target.value };
                        setFormas(lista);
                      }}
                    >
                      <option value="nao">Só à vista</option>
                      <option value="sim">Parcela</option>
                      <option value="cnpj">Parcela só p/ empresa (CNPJ)</option>
                    </SelectInput>
                  </td>
                  <td className="py-2 pr-3">
                    <SelectInput
                      aria-label={`Cobrança de ${f.nome}`}
                      value={f.cobranca}
                      onChange={(e) => {
                        const lista = [...formas];
                        lista[i] = { ...f, cobranca: e.target.value };
                        setFormas(lista);
                      }}
                    >
                      <option value="nenhuma">Nada a gerar</option>
                      <option value="pix">Gerar Pix (QR Code)</option>
                      <option value="boleto">Gerar boleto(s)</option>
                      <option value="link">Gerar link de pagamento (Pix ou cartão)</option>
                      <option value="transferencia">Mostrar dados da conta</option>
                    </SelectInput>
                  </td>
                  <td className="py-2 pr-3">
                    <input
                      type="checkbox"
                      aria-label={`${f.nome} recebida no balcão`}
                      checked={f.recebeNoBalcao}
                      onChange={(e) => {
                        const lista = [...formas];
                        lista[i] = { ...f, recebeNoBalcao: e.target.checked };
                        setFormas(lista);
                      }}
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <input
                      type="checkbox"
                      aria-label={`${f.nome} ativa`}
                      checked={f.ativo}
                      onChange={(e) => {
                        const lista = [...formas];
                        lista[i] = { ...f, ativo: e.target.checked };
                        setFormas(lista);
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <Field label="Nova forma de pagamento">
              <TextInput
                value={novaForma}
                placeholder="Ex.: Crediário"
                onChange={(e) => setNovaForma(e.target.value)}
              />
            </Field>
            <Button
              type="button"
              onClick={() =>
                void executar(
                  "Salvando...",
                  () => saveFormasPagamento({ data: { formas, nova: novaForma } }),
                  "Formas de pagamento salvas.",
                ).then((ok) => ok && setNovaForma(""))
              }
            >
              Salvar formas de pagamento
            </Button>
          </div>
        </Card>
      ) : null}

      {aba === "encargos" ? <ConfigEncargos /> : null}

      {aba === "categorias" ? (
        <Card>
          <form
            className="mb-4 flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void executar("Salvando...", () => saveCategoria({ data: novaCat }), "Categoria criada.").then(
                (ok) => ok && setNovaCat({ ...novaCat, nome: "" }),
              );
            }}
          >
            <Field label="Nova categoria">
              <TextInput
                value={novaCat.nome}
                onChange={(e) => setNovaCat({ ...novaCat, nome: caixaAlta(e.target.value) })}
              />
            </Field>
            <Field label="Tipo">
              <SelectInput
                aria-label="Tipo da categoria"
                value={novaCat.tipo}
                onChange={(e) => setNovaCat({ ...novaCat, tipo: e.target.value })}
              >
                <option value="receita">Receita</option>
                <option value="despesa">Despesa</option>
              </SelectInput>
            </Field>
            <Button type="submit">Adicionar</Button>
          </form>
          <div className="grid gap-4 md:grid-cols-2">
            {["receita", "despesa"].map((tipo) => (
              <div key={tipo}>
                <h3 className="mb-2 font-semibold">{tipo === "receita" ? "Receitas" : "Despesas"}</h3>
                <ul className="divide-y divide-line text-sm">
                  {cats
                    .filter((c) => c.tipo === tipo)
                    .map((c) => (
                      <li
                        key={c.id}
                        className={`flex items-center justify-between py-1.5 ${c.ativo ? "" : "text-muted"}`}
                      >
                        <span>
                          {c.nome}
                          {c.padrao ? <span className="ml-1 text-xs text-muted">(padrão)</span> : null}
                        </span>
                        <Button
                          variant="ghost"
                          type="button"
                          onClick={() =>
                            void executar(
                              "Salvando...",
                              () => saveCategoria({ data: { ...c, ativo: !c.ativo } }),
                              c.ativo ? "Categoria inativada." : "Categoria reativada.",
                            )
                          }
                        >
                          {c.ativo ? "Inativar" : "Reativar"}
                        </Button>
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
