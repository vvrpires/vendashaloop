import { createFileRoute } from "@tanstack/react-router";
import { usePermissoes } from "@/lib/use-permissoes";
import { Fragment, useEffect, useRef, useState } from "react";
import { Button, Card, Field, SelectInput, TextInput } from "@/components/ui";
import { CampoMoeda } from "@/components/campo-moeda";
import { comCarregando } from "@/lib/carregando";
import { listFormasPagamento } from "@/lib/financeiro.functions";
import { caixaAlta } from "@/lib/mascaras";
import { brl } from "@/lib/money";
import { mascaraDocumento as formatarDocumento } from "@/lib/mascaras";
import {
  baixarXmlEntrada,
  confirmarEntrada,
  estornarEntrada,
  lerXmlEntrada,
  listEntradas,
  listProdutos,
  meusLocais,
} from "@/lib/vendas.functions";

export const Route = createFileRoute("/_app/entrada-nfe")({ component: EntradaNfePage });

// rev.56: Entrada de NF-e — compras de fornecedores para revenda, com entrada automática no estoque.

const fmtQtd = (valor) => Number(valor || 0).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const dataBr = (iso) =>
  iso ? new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString("pt-BR") : "";
const dataHora = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR") : "");
const qtdNum = (texto) => Number(String(texto ?? "").replace(",", ".")) || 0;
const NOVO = "novo";
const UNIDADES = ["UNI", "CX", "MT"];

function custoUnit(item) {
  const q = qtdNum(item.quantidade);
  return q > 0 ? Number(item.total || 0) / q : 0;
}
function margemDe(item) {
  const custo = custoUnit(item);
  const preco = Number(item.precoVenda || 0);
  if (!custo || !preco) return "";
  return ((preco / custo - 1) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
}
const itemManual = () => ({
  chave: Math.random().toString(36).slice(2),
  item: 0,
  codigo: "",
  descricao: "",
  ncm: "",
  unidadeNota: "",
  unidade: "UNI",
  quantidade: "",
  total: 0,
  produtoId: NOVO,
  vinculo: "",
  precoVenda: 0,
  margem: "",
});

export function EntradaNfePage() {
  const permissao = usePermissoes();
  const [entradas, setEntradas] = useState([]);
  const [produtos, setProdutos] = useState([]);
  const [form, setForm] = useState(null);
  const [aberta, setAberta] = useState("");
  const [estorno, setEstorno] = useState({ id: "", motivo: "" });
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const arquivo = useRef(null);
  // rev.64: local de estoque que recebe a nota (os que o usuário movimenta)
  const [locais, setLocais] = useState([]);
  const [localId, setLocalId] = useState("");
  // rev.69: formas de pagamento para as contas a pagar da nota
  const [formas, setFormas] = useState([]);
  useEffect(() => {
    listFormasPagamento()
      .then((f) => setFormas(f.filter((x) => x.ativo)))
      .catch(() => setFormas([]));
  }, []);
  useEffect(() => {
    meusLocais()
      .then((lista) => {
        const mov = lista.filter((l) => l.movimentar);
        setLocais(mov);
        setLocalId((mov.find((l) => l.padrao) ?? mov[0])?.id ?? "");
      })
      .catch(() => setLocais([]));
  }, []);

  const produtosEstoque = produtos.filter((p) => p.tipo === "produto");
  const porId = new Map(produtos.map((p) => [String(p.id), p]));

  async function carregar() {
    try {
      const [lista, prods] = await Promise.all([listEntradas(), listProdutos()]);
      setEntradas(lista);
      setProdutos(prods);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível carregar as entradas.");
    }
  }
  useEffect(() => {
    void carregar();
  }, []);

  function prepararItens(itens) {
    return itens.map((item, i) => {
      const prod = porId.get(String(item.produtoId));
      const base = {
        ...item,
        chave: `${i}-${item.codigo}`,
        quantidade: String(item.quantidade).replace(".", ","),
        produtoId: item.produtoId || NOVO,
        precoVenda: prod ? Number(prod.valor) : 0,
      };
      return { ...base, margem: margemDe(base) };
    });
  }

  async function onArquivo(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setErro("");
    setAviso("");
    try {
      const xml = await file.text();
      const nota = await comCarregando("Lendo o XML da NF-e...", () => lerXmlEntrada({ data: { xml } }));
      setForm({
        origem: "xml",
        xml,
        cabecalho: nota,
        avisos: nota.avisos,
        itens: prepararItens(nota.itens),
        pagar: { gerar: true, formaId: "", dups: nota.duplicatas ?? [] },
      });
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível ler o XML.");
    }
  }

  function manual() {
    setErro("");
    setAviso("");
    setForm({
      origem: "manual",
      xml: "",
      avisos: [],
      cabecalho: { numero: "", serie: "", emissao: "", fornecedorNome: "", fornecedorCnpj: "", chave: "" },
      itens: [itemManual()],
      pagar: { gerar: true, formaId: "", dups: [] },
    });
  }

  const setCab = (campo, valor) => setForm({ ...form, cabecalho: { ...form.cabecalho, [campo]: valor } });
  function setItem(index, mudanca) {
    const itens = form.itens.slice();
    let item = { ...itens[index], ...mudanca };
    if ("produtoId" in mudanca) {
      const prod = porId.get(String(mudanca.produtoId));
      item.precoVenda = prod ? Number(prod.valor) : item.produtoId === NOVO ? item.precoVenda : 0;
      if (prod) item.unidade = prod.unidade || item.unidade;
    }
    if ("margem" in mudanca) {
      const m = Number(String(mudanca.margem).replace(",", "."));
      if (String(mudanca.margem).trim() !== "" && Number.isFinite(m))
        item.precoVenda = Math.round(custoUnit(item) * (1 + m / 100) * 100) / 100;
    } else item.margem = margemDe(item);
    itens[index] = item;
    setForm({ ...form, itens });
  }

  async function onConfirmar() {
    setErro("");
    const semPreco = form.itens.find((item) => item.produtoId === NOVO && !(Number(item.precoVenda) > 0));
    if (semPreco) {
      setErro(`Informe o preço de venda de ${semPreco.descricao || "todos os produtos novos"}.`);
      return;
    }
    try {
      const r = await comCarregando("Lançando a entrada no estoque...", () =>
        confirmarEntrada({
          data: {
            origem: form.origem,
            estoqueId: localId,
            xml: form.xml,
            cabecalho: form.cabecalho,
            gerarPagar: form.pagar?.gerar !== false,
            formaId: form.pagar?.formaId || "",
            duplicatas: form.pagar?.dups ?? [],
            itens: form.itens.map((item) => ({
              ...item,
              produtoId: item.produtoId === NOVO ? "" : item.produtoId,
              quantidade: qtdNum(item.quantidade),
            })),
          },
        }),
      );
      setForm(null);
      setAviso(
        `Entrada nº ${r.id} lançada: ${r.itens} ${r.itens === 1 ? "item" : "itens"} no estoque` +
          (r.novos ? `, ${r.novos} ${r.novos === 1 ? "produto novo" : "produtos novos"} no cadastro.` : "."),
      );
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível lançar a entrada.");
    }
  }

  async function onXml(id) {
    try {
      const r = await baixarXmlEntrada({ data: { id } });
      const url = URL.createObjectURL(new Blob([r.xml], { type: "application/xml" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = r.nome;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível baixar o XML.");
    }
  }

  async function onEstornar() {
    setErro("");
    try {
      await comCarregando("Estornando a entrada...", () => estornarEntrada({ data: estorno }));
      setAviso("Entrada estornada. Os produtos saíram do estoque.");
      setEstorno({ id: "", motivo: "" });
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível estornar.");
    }
  }

  const totalItens = form ? form.itens.reduce((soma, item) => soma + Number(item.total || 0), 0) : 0;
  const cab = form?.cabecalho;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight">Entrada de NF-e</h1>
          <p className="text-sm text-muted">
            Compras de fornecedores para revenda. Ao confirmar, os produtos entram no estoque.
          </p>
        </div>
        {!form && permissao.pode("entrada_nfe_lancar") ? (
          <div className="flex gap-2">
            <input
              ref={arquivo}
              type="file"
              accept=".xml,text/xml,application/xml"
              hidden
              onChange={onArquivo}
            />
            <Button variant="quiet" type="button" onClick={manual}>
              Lançamento manual
            </Button>
            <Button type="button" onClick={() => arquivo.current?.click()}>
              Importar XML
            </Button>
          </div>
        ) : null}
      </div>
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="text-sm text-[#00a8ff]">{aviso}</p> : null}

      {form ? (
        <>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold">Dados da nota</p>
              <span className="flex items-center gap-3">
                {locais.length > 1 ? (
                  <SelectInput
                    className="w-64"
                    aria-label="Local que recebe"
                    value={localId}
                    onChange={(e) => setLocalId(e.target.value)}
                  >
                    {locais.map((l) => (
                      <option key={l.id} value={l.id}>
                        Entra em: {l.nome}
                      </option>
                    ))}
                  </SelectInput>
                ) : null}
                <span className="text-xs font-semibold tracking-wide text-muted uppercase">
                  {form.origem === "xml" ? "Importada do XML" : "Lançamento manual"}
                </span>
              </span>
            </div>
            {form.avisos?.length ? (
              <ul className="mt-3 space-y-1 text-sm text-[#f5a524]">
                {form.avisos.map((a) => (
                  <li key={a}>⚠ {a}</li>
                ))}
              </ul>
            ) : null}
            {form.origem === "xml" ? (
              <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
                {[
                  ["Fornecedor", cab.fornecedorNome],
                  ["CNPJ", formatarDocumento(cab.fornecedorCnpj)],
                  ["Número / Série", `${cab.numero} / ${cab.serie}`],
                  ["Emissão", dataBr(cab.emissao)],
                  ["Valor total da nota", brl(cab.valorTotal)],
                  ["Chave de acesso", cab.chave],
                ].map(([rotulo, valor]) => (
                  <div key={rotulo}>
                    <dt className="text-xs font-semibold tracking-wide text-muted uppercase">{rotulo}</dt>
                    <dd className="mt-1 break-all">{valor || "—"}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <div className="mt-3 grid gap-3 sm:grid-cols-6">
                <div className="sm:col-span-3">
                  <Field label="Fornecedor">
                    <TextInput
                      value={cab.fornecedorNome}
                      onChange={(e) => setCab("fornecedorNome", caixaAlta(e.target.value))}
                    />
                  </Field>
                </div>
                <div className="sm:col-span-3">
                  <Field label="CNPJ / CPF">
                    <TextInput
                      inputMode="numeric"
                      value={formatarDocumento(cab.fornecedorCnpj)}
                      onChange={(e) =>
                        setCab("fornecedorCnpj", e.target.value.replace(/\D/g, "").slice(0, 14))
                      }
                    />
                  </Field>
                </div>
                <Field label="Número">
                  <TextInput
                    inputMode="numeric"
                    value={cab.numero}
                    onChange={(e) => setCab("numero", e.target.value.replace(/\D/g, "").slice(0, 9))}
                  />
                </Field>
                <Field label="Série">
                  <TextInput
                    inputMode="numeric"
                    value={cab.serie}
                    onChange={(e) => setCab("serie", e.target.value.replace(/\D/g, "").slice(0, 3))}
                  />
                </Field>
                <div className="sm:col-span-2">
                  <Field label="Emissão">
                    <TextInput
                      type="date"
                      value={cab.emissao}
                      onChange={(e) => setCab("emissao", e.target.value)}
                    />
                  </Field>
                </div>
                <div className="sm:col-span-2">
                  <Field label="Chave de acesso (opcional)">
                    <TextInput
                      inputMode="numeric"
                      value={cab.chave}
                      onChange={(e) => setCab("chave", e.target.value.replace(/\D/g, "").slice(0, 44))}
                    />
                  </Field>
                </div>
              </div>
            )}
          </Card>

          <Card>
            <p className="font-semibold">Itens da nota</p>
            <p className="mt-1 text-xs text-muted">
              Vincule cada item a um produto já cadastrado ou cadastre como novo. Se a nota vem em caixa e
              você vende por unidade, mude a quantidade que entra no estoque: o custo unitário é recalculado.
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[980px] text-left text-sm">
                <thead className="text-xs font-semibold tracking-wide text-muted uppercase">
                  <tr>
                    <th className="py-2 pr-3">Produto na nota</th>
                    <th className="py-2 pr-3">Produto no cadastro</th>
                    <th className="w-24 py-2 pr-3">Unid.</th>
                    <th className="w-28 py-2 pr-3">Qtd. estoque</th>
                    <th className="w-36 py-2 pr-3">Custo total</th>
                    <th className="py-2 pr-3 text-right">Custo unit.</th>
                    <th className="w-36 py-2 pr-3">Preço de venda</th>
                    <th className="w-24 py-2 pr-3">Margem %</th>
                    {form.origem === "manual" ? <th className="w-6" /> : null}
                  </tr>
                </thead>
                <tbody>
                  {form.itens.map((item, index) => (
                    <tr key={item.chave} className="border-t border-line align-top">
                      <td className="py-2 pr-3">
                        {form.origem === "xml" ? (
                          <>
                            <p>{item.descricao}</p>
                            <p className="mt-1 text-xs text-muted">
                              Cód. {item.codigo || "—"} · NCM {item.ncm || "—"} ·{" "}
                              {fmtQtd(item.quantidadeNota)} {item.unidadeNota} × {brl(item.valorUnitario)}
                            </p>
                          </>
                        ) : item.produtoId === NOVO ? (
                          <TextInput
                            placeholder="Descrição do produto"
                            value={item.descricao}
                            onChange={(e) => setItem(index, { descricao: caixaAlta(e.target.value) })}
                          />
                        ) : (
                          <p className="pt-2.5 text-muted">
                            {porId.get(String(item.produtoId))?.descricao ?? ""}
                          </p>
                        )}
                      </td>
                      <td className="py-2 pr-3">
                        <SelectInput
                          aria-label="Produto no cadastro"
                          value={item.produtoId}
                          onChange={(e) => setItem(index, { produtoId: e.target.value, vinculo: "" })}
                        >
                          <option value="">Selecione…</option>
                          <option value={NOVO}>+ Cadastrar como novo produto</option>
                          {produtosEstoque.map((p) => (
                            <option key={p.id} value={String(p.id)}>
                              {p.descricao}
                            </option>
                          ))}
                        </SelectInput>
                        {item.vinculo ? (
                          <p className="mt-1 text-xs text-[#00a8ff]">
                            {item.vinculo === "codigo"
                              ? "Vinculado pelo código deste fornecedor" +
                                (item.fator && item.fator !== 1
                                  ? ` (1 ${item.unidadeNota} = ${fmtQtd(item.fator)} ${porId.get(String(item.produtoId))?.unidade ?? ""})`
                                  : "")
                              : "Vinculado pela mesma descrição"}
                          </p>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3">
                        {item.produtoId === NOVO ? (
                          <SelectInput
                            aria-label="Unidade"
                            value={item.unidade}
                            onChange={(e) => setItem(index, { unidade: e.target.value })}
                          >
                            {UNIDADES.map((u) => (
                              <option key={u}>{u}</option>
                            ))}
                          </SelectInput>
                        ) : (
                          <p className="pt-2.5">
                            {porId.get(String(item.produtoId))?.unidade ?? item.unidade}
                          </p>
                        )}
                      </td>
                      <td className="py-2 pr-3">
                        <TextInput
                          aria-label="Quantidade no estoque"
                          inputMode="decimal"
                          value={item.quantidade}
                          onChange={(e) =>
                            setItem(index, { quantidade: e.target.value.replace(/[^\d,]/g, "") })
                          }
                        />
                      </td>
                      <td className="py-2 pr-3">
                        {form.origem === "xml" ? (
                          <p className="pt-2.5 tabular-nums">{brl(item.total)}</p>
                        ) : (
                          <CampoMoeda
                            aria-label="Custo total"
                            value={item.total}
                            onChange={(e) => setItem(index, { total: Number(e.target.value) })}
                          />
                        )}
                      </td>
                      <td className="py-2 pr-3 pt-4.5 text-right tabular-nums">{brl(custoUnit(item))}</td>
                      <td className="py-2 pr-3">
                        <CampoMoeda
                          aria-label="Preço de venda"
                          value={item.precoVenda}
                          onChange={(e) => setItem(index, { precoVenda: Number(e.target.value) })}
                        />
                      </td>
                      <td className="py-2 pr-3">
                        <TextInput
                          aria-label="Margem"
                          className={String(item.margem).startsWith("-") ? "text-danger!" : ""}
                          inputMode="decimal"
                          value={item.margem}
                          onChange={(e) => setItem(index, { margem: e.target.value.replace(/[^\d,-]/g, "") })}
                        />
                      </td>
                      {form.origem === "manual" ? (
                        <td className="py-2 pt-4">
                          <button
                            type="button"
                            className="text-danger"
                            aria-label="Remover item"
                            onClick={() =>
                              setForm({ ...form, itens: form.itens.filter((_, i) => i !== index) })
                            }
                          >
                            ×
                          </button>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {form.origem === "manual" ? (
              <Button
                variant="quiet"
                type="button"
                className="mt-3"
                onClick={() => setForm({ ...form, itens: [...form.itens, itemManual()] })}
              >
                Adicionar item
              </Button>
            ) : null}
            {/* rev.69: contas a pagar geradas pela nota */}
            <div className="mt-4 border-t border-line pt-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-sm font-semibold">
                  <input
                    type="checkbox"
                    checked={form.pagar?.gerar !== false}
                    onChange={(e) => setForm({ ...form, pagar: { ...form.pagar, gerar: e.target.checked } })}
                  />
                  Gerar contas a pagar
                </label>
                {form.pagar?.gerar !== false ? (
                  <div className="flex items-end gap-2">
                    <Field label="Forma de pagamento">
                      <SelectInput
                        aria-label="Forma de pagamento das duplicatas"
                        value={form.pagar?.formaId ?? ""}
                        onChange={(e) =>
                          setForm({ ...form, pagar: { ...form.pagar, formaId: e.target.value } })
                        }
                      >
                        <option value="">Não definida</option>
                        {formas.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.nome}
                          </option>
                        ))}
                      </SelectInput>
                    </Field>
                  </div>
                ) : null}
              </div>
              {form.pagar?.gerar !== false ? (
                <div className="mt-2 text-sm">
                  {!form.pagar?.dups?.length ? (
                    <p className="text-muted">
                      Uma conta à vista no valor da nota, com vencimento na emissão.{" "}
                      {form.origem === "xml" ? "A nota não tem duplicatas (<cobr>). " : ""}
                    </p>
                  ) : (
                    <table className="w-full max-w-2xl">
                      <thead>
                        <tr className="text-left text-muted">
                          <th className="py-1 pr-2">Duplicata</th>
                          <th className="py-1 pr-2">Vencimento</th>
                          <th className="py-1 pr-2">Valor</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {form.pagar.dups.map((d, i) => {
                          const mudar = (m) => {
                            const dups = form.pagar.dups.slice();
                            dups[i] = { ...d, ...m };
                            setForm({ ...form, pagar: { ...form.pagar, dups } });
                          };
                          return (
                            <tr key={i}>
                              <td className="py-1 pr-2">
                                <TextInput
                                  aria-label={`Número da duplicata ${i + 1}`}
                                  value={d.numero}
                                  onChange={(e) => mudar({ numero: e.target.value.slice(0, 20) })}
                                />
                              </td>
                              <td className="py-1 pr-2">
                                <TextInput
                                  type="date"
                                  aria-label={`Vencimento da duplicata ${i + 1}`}
                                  value={d.vencimento}
                                  onChange={(e) => mudar({ vencimento: e.target.value })}
                                />
                              </td>
                              <td className="py-1 pr-2">
                                <CampoMoeda
                                  aria-label={`Valor da duplicata ${i + 1}`}
                                  value={d.valor}
                                  onChange={(e) => mudar({ valor: Number(e.target.value) })}
                                />
                              </td>
                              <td className="py-1">
                                <Button
                                  variant="quiet"
                                  type="button"
                                  onClick={() =>
                                    setForm({
                                      ...form,
                                      pagar: {
                                        ...form.pagar,
                                        dups: form.pagar.dups.filter((_, j) => j !== i),
                                      },
                                    })
                                  }
                                >
                                  Remover
                                </Button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <Button
                      variant="quiet"
                      type="button"
                      onClick={() =>
                        setForm({
                          ...form,
                          pagar: {
                            ...form.pagar,
                            dups: [
                              ...(form.pagar?.dups ?? []),
                              {
                                numero: String((form.pagar?.dups?.length ?? 0) + 1).padStart(3, "0"),
                                vencimento: form.cabecalho.emissao || new Date().toISOString().slice(0, 10),
                                valor: 0,
                              },
                            ],
                          },
                        })
                      }
                    >
                      Adicionar duplicata
                    </Button>
                    {form.pagar?.dups?.length ? (
                      <span
                        className={
                          Math.round(form.pagar.dups.reduce((t, d) => t + Number(d.valor || 0), 0) * 100) ===
                          Math.round((Number(form.cabecalho.valorTotal) || totalItens) * 100)
                            ? "text-muted"
                            : "text-danger"
                        }
                      >
                        Soma {brl(form.pagar.dups.reduce((t, d) => t + Number(d.valor || 0), 0))} de{" "}
                        {brl(Number(form.cabecalho.valorTotal) || totalItens)}
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
              <p className="text-sm text-muted">
                {form.itens.length} {form.itens.length === 1 ? "item" : "itens"} · custo total{" "}
                <span className="font-semibold text-ink tabular-nums">{brl(totalItens)}</span>
              </p>
              <div className="flex gap-2">
                <Button variant="ghost" type="button" onClick={() => setForm(null)}>
                  Cancelar
                </Button>
                <Button
                  type="button"
                  disabled={!form.itens.length || form.itens.some((item) => !item.produtoId)}
                  onClick={onConfirmar}
                >
                  Confirmar entrada
                </Button>
              </div>
            </div>
          </Card>
        </>
      ) : null}

      <Card>
        <p className="font-semibold">Notas lançadas</p>
        {entradas.length === 0 ? (
          <p className="mt-3 text-sm text-muted">Nenhuma entrada lançada ainda.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs font-semibold tracking-wide text-muted uppercase">
                <tr>
                  <th className="py-2 pr-3">Nº</th>
                  <th className="py-2 pr-3">Lançada em</th>
                  <th className="py-2 pr-3">Nota</th>
                  <th className="py-2 pr-3">Fornecedor</th>
                  <th className="py-2 pr-3">Emissão</th>
                  <th className="py-2 pr-3 text-right">Valor</th>
                  <th className="py-2 pr-3">Situação</th>
                  <th className="py-2 pr-3" />
                </tr>
              </thead>
              <tbody>
                {entradas.map((n) => (
                  <Fragment key={n.id}>
                    <tr className="border-t border-line">
                      <td className="py-2 pr-3 tabular-nums">{n.id}</td>
                      <td className="py-2 pr-3 whitespace-nowrap tabular-nums">{dataHora(n.lancadaEm)}</td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {n.numero}
                        {n.serie ? `/${n.serie}` : ""}
                        <span className="ml-1 text-xs text-muted">
                          {n.origem === "xml" ? "XML" : "manual"}
                        </span>
                      </td>
                      <td className="py-2 pr-3">{n.fornecedor}</td>
                      <td className="py-2 pr-3 tabular-nums">{dataBr(n.emissao)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{brl(n.valorTotal)}</td>
                      <td className="py-2 pr-3">
                        {n.status === "lancada" ? (
                          <span className="inline-flex rounded-full bg-[#00a8ff]/15 px-2 py-0.5 text-xs font-semibold text-[#00a8ff]">
                            Lançada
                          </span>
                        ) : (
                          <span className="inline-flex rounded-full bg-danger/15 px-2 py-0.5 text-xs font-semibold text-danger">
                            Estornada
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-0 text-right whitespace-nowrap">
                        <Button
                          variant="ghost"
                          type="button"
                          className="h-9 px-2"
                          onClick={() => setAberta(aberta === n.id ? "" : n.id)}
                        >
                          {aberta === n.id ? "Fechar" : "Itens"}
                        </Button>
                        {n.temXml ? (
                          <Button
                            variant="ghost"
                            type="button"
                            className="h-9 px-2"
                            onClick={() => onXml(n.id)}
                          >
                            XML
                          </Button>
                        ) : null}
                        {n.status === "lancada" && permissao.pode("entrada_nfe_estornar") ? (
                          <Button
                            variant="ghost"
                            type="button"
                            className="h-9 px-2 text-danger!"
                            onClick={() => setEstorno({ id: n.id, motivo: "" })}
                          >
                            Estornar
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                    {estorno.id === n.id ? (
                      <tr>
                        <td colSpan={8} className="pb-3">
                          <div className="flex flex-wrap items-end gap-2 rounded-lg border border-danger/40 p-3">
                            <div className="min-w-64 flex-1">
                              <Field label="Motivo do estorno (os produtos saem do estoque)">
                                <TextInput
                                  value={estorno.motivo}
                                  onChange={(e) =>
                                    setEstorno({
                                      ...estorno,
                                      motivo: caixaAlta(e.target.value),
                                    })
                                  }
                                />
                              </Field>
                            </div>
                            <Button
                              variant="ghost"
                              type="button"
                              onClick={() => setEstorno({ id: "", motivo: "" })}
                            >
                              Voltar
                            </Button>
                            <Button
                              variant="danger"
                              type="button"
                              disabled={estorno.motivo.trim().length < 3}
                              onClick={onEstornar}
                            >
                              Confirmar estorno
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                    {aberta === n.id ? (
                      <tr>
                        <td colSpan={8} className="pb-3">
                          <div className="rounded-lg border border-line p-3 text-sm">
                            {n.chave ? (
                              <p className="mb-2 text-xs text-muted break-all">Chave {n.chave}</p>
                            ) : null}
                            {n.status === "estornada" && n.motivoEstorno ? (
                              <p className="mb-2 text-xs text-danger">Estornada: {n.motivoEstorno}</p>
                            ) : null}
                            <table className="w-full text-left">
                              <thead className="text-xs font-semibold tracking-wide text-muted uppercase">
                                <tr>
                                  <th className="py-1 pr-3">Produto</th>
                                  <th className="py-1 pr-3 text-right">Qtd.</th>
                                  <th className="py-1 pr-3 text-right">Custo unit.</th>
                                  <th className="py-1 pr-3 text-right">Total</th>
                                </tr>
                              </thead>
                              <tbody>
                                {n.itens.map((item, i) => (
                                  <tr key={i} className="border-t border-line">
                                    <td className="py-1 pr-3">{item.produto}</td>
                                    <td className="py-1 pr-3 text-right tabular-nums">
                                      {fmtQtd(item.quantidade)} {item.unidade}
                                    </td>
                                    <td className="py-1 pr-3 text-right tabular-nums">
                                      {brl(item.custoUnitario)}
                                    </td>
                                    <td className="py-1 pr-3 text-right tabular-nums">{brl(item.total)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            <p className="mt-2 text-xs text-muted">Lançada por {n.usuario || "—"}</p>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
