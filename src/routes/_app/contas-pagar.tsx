import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { CampoMoeda } from "@/components/campo-moeda";
import { Button, Card, Field, SelectInput, TextInput } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import { caixaAlta } from "@/lib/mascaras";
import { brl } from "@/lib/money";
import {
  baixarPagar,
  cancelarPagar,
  estornarBaixaPagar,
  listBaixas,
  listPagar,
  opcoesPagar,
  savePagar,
} from "@/lib/financeiro.functions";

export const Route = createFileRoute("/_app/contas-pagar")({ component: ContasPagarPage });

// rev.69: Financeiro › Contas a Pagar (tl_contas_pagar)

type Dados = Awaited<ReturnType<typeof listPagar>>;
type Titulo = Dados["titulos"][number];
type Opcoes = Awaited<ReturnType<typeof opcoesPagar>>;

const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");
const STATUS = { aberto: "Em aberto", parcial: "Parcial", pago: "Pago", cancelado: "Cancelado" };
const COR = {
  aberto: "bg-[#00a8ff1f] text-[#00a8ff]",
  parcial: "bg-[#f5a6231f] text-[#c47f00]",
  pago: "bg-[#2ecc711f] text-[#27ae60]",
  cancelado: "bg-line text-muted",
};

export function ContasPagarPage() {
  const [dados, setDados] = useState<Dados | null>(null);
  const [op, setOp] = useState<Opcoes | null>(null);
  const [filtro, setFiltro] = useState({
    situacao: "abertos",
    busca: "",
    de: "",
    ate: "",
    categoriaId: "",
    formaId: "",
  });
  const [novo, setNovo] = useState<null | {
    id: number;
    fornecedorId: string;
    documento: string;
    descricao: string;
    categoriaId: string;
    formaId: string;
    vencimento: string;
    valor: number;
    vezes: number;
    modo: string;
    origem: string;
  }>(null);
  const [baixa, setBaixa] = useState<null | {
    t: Titulo;
    data: string;
    valor: number;
    juros: number;
    desconto: number;
    contaId: string;
    formaId: string;
  }>(null);
  const [historico, setHistorico] = useState<{
    t: Titulo;
    baixas: Awaited<ReturnType<typeof listBaixas>>;
  } | null>(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");

  async function carregar(f = filtro) {
    try {
      setDados(await listPagar({ data: f }));
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível carregar.");
    }
  }
  useEffect(() => {
    void carregar();
    opcoesPagar()
      .then(setOp)
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  function contaDaForma(formaId) {
    const f = op?.formas.find((x) => String(x.id) === String(formaId));
    return String(f?.contaId ?? op?.contas.find((c) => c.padrao)?.id ?? "");
  }
  function abrirBaixa(t: Titulo) {
    setNovo(null);
    setHistorico(null);
    setBaixa({
      t,
      data: dados?.hoje ?? "",
      valor: t.saldo,
      juros: 0,
      desconto: 0,
      formaId: String(t.formaId ?? ""),
      contaId: contaDaForma(t.formaId),
    });
  }
  async function abrirHistorico(t: Titulo) {
    setBaixa(null);
    setNovo(null);
    try {
      setHistorico({ t, baixas: await listBaixas({ data: { pagarId: t.id } }) });
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível abrir o histórico.");
    }
  }

  const pode = dados?.pode;
  const r = dados?.resumo;
  const abatido = baixa ? Math.round((baixa.valor - baixa.juros + baixa.desconto) * 100) / 100 : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight">Contas a Pagar</h1>
          <p className="text-sm text-muted">
            Duplicatas das notas de entrada e despesas lançadas à mão (parceladas ou fixas todo mês).
          </p>
        </div>
        {pode?.criar ? (
          <Button
            type="button"
            onClick={() => {
              setBaixa(null);
              setHistorico(null);
              setNovo({
                id: 0,
                fornecedorId: "",
                documento: "",
                descricao: "",
                categoriaId: String(op?.categorias.find((c) => c.nome === "OUTRAS DESPESAS")?.id ?? ""),
                formaId: "",
                vencimento: dados?.hoje ?? "",
                valor: 0,
                vezes: 1,
                modo: "parcelar",
                origem: "manual",
              });
            }}
          >
            Nova despesa
          </Button>
        ) : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <p className="text-xs text-muted">Em aberto (todos os vencimentos)</p>
          <p className="font-semibold">A Pagar</p>
          <p className="text-xl font-semibold text-[#00a8ff]">{brl(r?.aPagar ?? 0)}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Baixas deste mês</p>
          <p className="font-semibold">Pago</p>
          <p className="text-xl font-semibold text-[#27ae60]">{brl(r?.pagoMes ?? 0)}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">{r?.qtdAtraso ?? 0} título(s) vencido(s)</p>
          <p className="font-semibold">Em Atraso</p>
          <p className={`text-xl font-semibold ${r?.emAtraso ? "text-danger" : ""}`}>
            {brl(r?.emAtraso ?? 0)}
          </p>
        </Card>
      </div>

      <Card>
        <div className="grid gap-3 md:grid-cols-[1fr_2fr_1fr_1fr_1fr_1fr_auto] md:items-end">
          <Field label="Situação">
            <SelectInput
              aria-label="Situação"
              value={filtro.situacao}
              onChange={(e) => {
                const f = { ...filtro, situacao: e.target.value };
                setFiltro(f);
                void carregar(f);
              }}
            >
              <option value="abertos">Em aberto</option>
              <option value="atrasados">Em atraso</option>
              <option value="pagos">Pagos</option>
              <option value="cancelados">Cancelados</option>
              <option value="todos">Todos</option>
            </SelectInput>
          </Field>
          <Field label="Buscar">
            <TextInput
              value={filtro.busca}
              placeholder="Fornecedor, CNPJ, descrição ou documento"
              onChange={(e) => setFiltro({ ...filtro, busca: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter") void carregar();
              }}
            />
          </Field>
          <Field label="Vencimento de">
            <TextInput
              type="date"
              value={filtro.de}
              onChange={(e) => setFiltro({ ...filtro, de: e.target.value })}
            />
          </Field>
          <Field label="até">
            <TextInput
              type="date"
              value={filtro.ate}
              onChange={(e) => setFiltro({ ...filtro, ate: e.target.value })}
            />
          </Field>
          <Field label="Categoria">
            <SelectInput
              aria-label="Filtro categoria"
              value={filtro.categoriaId}
              onChange={(e) => setFiltro({ ...filtro, categoriaId: e.target.value })}
            >
              <option value="">Todas</option>
              {op?.categorias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field label="Forma">
            <SelectInput
              aria-label="Filtro forma"
              value={filtro.formaId}
              onChange={(e) => setFiltro({ ...filtro, formaId: e.target.value })}
            >
              <option value="">Todas</option>
              {op?.formas.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.nome}
                </option>
              ))}
            </SelectInput>
          </Field>
          <Button type="button" onClick={() => void comCarregando("Filtrando...", () => carregar())}>
            Filtrar
          </Button>
        </div>
      </Card>

      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="text-sm text-[#00a8ff]">{aviso}</p> : null}

      {novo ? (
        <Card>
          <h2 className="mb-3 text-lg font-semibold">{novo.id ? "Editar título" : "Nova despesa"}</h2>
          <form
            className="grid gap-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              void executar(
                "Salvando...",
                () => savePagar({ data: novo }),
                novo.id ? "Título salvo." : "Despesa lançada.",
              ).then((ok) => ok && setNovo(null));
            }}
          >
            <Field label="Fornecedor">
              <SelectInput
                aria-label="Fornecedor"
                value={novo.fornecedorId}
                disabled={novo.origem === "nfe" || novo.origem === "travado"}
                onChange={(e) => setNovo({ ...novo, fornecedorId: e.target.value })}
              >
                <option value="">Sem fornecedor</option>
                {op?.fornecedores.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}
                    {c.doc ? ` (${c.doc})` : ""}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Documento (boleto, contrato...)">
              <TextInput
                value={novo.documento}
                disabled={novo.origem === "nfe"}
                onChange={(e) => setNovo({ ...novo, documento: e.target.value.slice(0, 30) })}
              />
            </Field>
            <div>
              <Field label="Descrição">
                <TextInput
                  value={novo.descricao}
                  disabled={novo.origem === "nfe"}
                  onChange={(e) => setNovo({ ...novo, descricao: caixaAlta(e.target.value) })}
                />
              </Field>
            </div>
            <Field label="Categoria">
              <SelectInput
                aria-label="Categoria"
                value={novo.categoriaId}
                onChange={(e) => setNovo({ ...novo, categoriaId: e.target.value })}
              >
                <option value="">Sem categoria</option>
                {op?.categorias.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Forma de pagamento">
              <SelectInput
                aria-label="Forma de pagamento"
                value={novo.formaId}
                onChange={(e) => setNovo({ ...novo, formaId: e.target.value })}
              >
                <option value="">Não definida</option>
                {op?.formas.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.nome}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label={novo.vezes > 1 ? "1º vencimento" : "Vencimento"}>
              <TextInput
                type="date"
                value={novo.vencimento}
                onChange={(e) => setNovo({ ...novo, vencimento: e.target.value })}
              />
            </Field>
            <Field label={novo.vezes > 1 && novo.modo === "parcelar" ? "Valor total" : "Valor"}>
              <CampoMoeda
                value={novo.valor}
                disabled={novo.origem === "nfe" || novo.origem === "travado"}
                onChange={(e) => setNovo({ ...novo, valor: Number(e.target.value) })}
              />
            </Field>
            {!novo.id ? (
              <>
                <Field label="Lançamento">
                  <SelectInput
                    aria-label="Tipo de lançamento"
                    value={novo.modo}
                    onChange={(e) => setNovo({ ...novo, modo: e.target.value })}
                  >
                    <option value="parcelar">Parcelar o valor</option>
                    <option value="repetir">Repetir todo mês (despesa fixa)</option>
                  </SelectInput>
                </Field>
                <Field label={novo.modo === "repetir" ? "Repetir por (meses)" : "Parcelas"}>
                  <SelectInput
                    aria-label="Vezes"
                    value={novo.vezes}
                    onChange={(e) => setNovo({ ...novo, vezes: Number(e.target.value) })}
                  >
                    {Array.from({ length: novo.modo === "repetir" ? 60 : 24 }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n === 1
                          ? novo.modo === "repetir"
                            ? "Só este mês"
                            : "À vista"
                          : novo.modo === "repetir"
                            ? `${n} meses`
                            : `${n}x (mensal)`}
                      </option>
                    ))}
                  </SelectInput>
                </Field>
                {novo.vezes > 1 ? (
                  <p className="text-sm text-muted sm:col-span-3">
                    {novo.modo === "repetir"
                      ? `Serão ${novo.vezes} contas de ${brl(novo.valor)}, uma por mês.`
                      : `Serão ${novo.vezes} parcelas que somam ${brl(novo.valor)}.`}
                  </p>
                ) : null}
              </>
            ) : null}
            <div className="flex gap-2 sm:col-span-3">
              <Button type="submit">Salvar</Button>
              <Button variant="ghost" type="button" onClick={() => setNovo(null)}>
                Cancelar
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {baixa ? (
        <Card>
          <h2 className="text-lg font-semibold">Dar baixa</h2>
          <p className="mb-3 text-sm text-muted">
            {baixa.t.fornecedor || "Sem fornecedor"} · {baixa.t.descricao}
            {baixa.t.totalParcelas > 1 ? ` · parcela ${baixa.t.parcela}/${baixa.t.totalParcelas}` : ""} ·
            saldo {brl(baixa.t.saldo)}
          </p>
          <form
            className="grid gap-3 md:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              void executar(
                "Registrando o pagamento...",
                () => baixarPagar({ data: { ...baixa, id: baixa.t.id } }),
                abatido >= baixa.t.saldo ? "Título pago." : "Pagamento parcial registrado.",
              ).then((ok) => ok && setBaixa(null));
            }}
          >
            <Field label="Data do pagamento">
              <TextInput
                type="date"
                value={baixa.data}
                onChange={(e) => setBaixa({ ...baixa, data: e.target.value })}
              />
            </Field>
            <Field label="Valor pago">
              <CampoMoeda
                value={baixa.valor}
                onChange={(e) => setBaixa({ ...baixa, valor: Number(e.target.value) })}
              />
            </Field>
            <Field label="Juros / multa">
              <CampoMoeda
                value={baixa.juros}
                onChange={(e) => setBaixa({ ...baixa, juros: Number(e.target.value) })}
              />
            </Field>
            <Field label="Desconto">
              <CampoMoeda
                value={baixa.desconto}
                onChange={(e) => setBaixa({ ...baixa, desconto: Number(e.target.value) })}
              />
            </Field>
            <Field label="Forma de pagamento">
              <SelectInput
                aria-label="Forma da baixa"
                value={baixa.formaId}
                onChange={(e) =>
                  setBaixa({ ...baixa, formaId: e.target.value, contaId: contaDaForma(e.target.value) })
                }
              >
                <option value="">Não definida</option>
                {op?.formas.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.nome}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Conta que paga">
              <SelectInput
                aria-label="Conta que paga"
                value={baixa.contaId}
                onChange={(e) => setBaixa({ ...baixa, contaId: e.target.value })}
              >
                <option value="">Selecione…</option>
                {op?.contas.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <div className="text-sm md:col-span-2 md:self-end md:pb-2">
              Abate do título: <span className="font-semibold">{brl(abatido)}</span>
              {abatido < baixa.t.saldo && abatido > 0 ? (
                <span className="text-muted">
                  {" "}
                  · fica {brl(Math.round((baixa.t.saldo - abatido) * 100) / 100)} em aberto
                </span>
              ) : null}
              {abatido > baixa.t.saldo ? <span className="text-danger"> · maior que o saldo</span> : null}
            </div>
            <div className="flex gap-2 md:col-span-4">
              <Button type="submit">Confirmar baixa</Button>
              <Button variant="ghost" type="button" onClick={() => setBaixa(null)}>
                Cancelar
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {historico ? (
        <Card>
          <div className="flex items-start justify-between">
            <div>
              <h2 className="text-lg font-semibold">Pagamentos do título</h2>
              <p className="text-sm text-muted">
                {historico.t.fornecedor || "Sem fornecedor"} · {historico.t.descricao} ·{" "}
                {brl(historico.t.valor)}
              </p>
            </div>
            <Button variant="ghost" type="button" onClick={() => setHistorico(null)}>
              Fechar
            </Button>
          </div>
          {historico.baixas.length === 0 ? (
            <p className="mt-2 text-sm text-muted">Nenhum pagamento.</p>
          ) : null}
          <table className="mt-2 w-full text-sm">
            <tbody>
              {historico.baixas.map((b) => (
                <tr
                  key={b.id}
                  className={`border-b border-line ${b.estornada ? "text-muted line-through" : ""}`}
                >
                  <td className="py-1.5 pr-3">{dataBr(b.data)}</td>
                  <td className="py-1.5 pr-3">{b.conta}</td>
                  <td className="py-1.5 pr-3">{b.forma || "—"}</td>
                  <td className="py-1.5 pr-3 text-right">{brl(b.valor)}</td>
                  <td className="py-1.5 pr-3 text-xs text-muted">
                    {b.juros ? `juros ${brl(b.juros)} ` : ""}
                    {b.desconto ? `desc. ${brl(b.desconto)}` : ""}
                  </td>
                  <td className="py-1.5 pr-3">{b.usuario}</td>
                  <td className="py-1.5 text-right">
                    {pode?.estornar && !b.estornada ? (
                      <Button
                        variant="ghost"
                        type="button"
                        onClick={() => {
                          if (
                            !window.confirm(
                              "Estornar este pagamento? O valor volta para a conta e para o título.",
                            )
                          )
                            return;
                          void executar(
                            "Estornando...",
                            () => estornarBaixaPagar({ data: { id: b.id } }),
                            "Pagamento estornado.",
                          ).then(() => abrirHistorico(historico.t));
                        }}
                      >
                        Estornar
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}

      <Card>
        {dados && dados.titulos.length === 0 ? <p className="text-sm text-muted">Nenhum título.</p> : null}
        {dados?.titulos.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-muted">
                  <th className="py-2 pr-3">Vencimento</th>
                  <th className="py-2 pr-3">Fornecedor</th>
                  <th className="py-2 pr-3">Descrição</th>
                  <th className="py-2 pr-3">Categoria</th>
                  <th className="py-2 pr-3">Forma</th>
                  <th className="py-2 pr-3 text-right">Valor</th>
                  <th className="py-2 pr-3 text-right">Saldo</th>
                  <th className="py-2 pr-3">Situação</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {dados.titulos.map((t) => (
                  <tr key={t.id} className="border-b border-line">
                    <td
                      className={`py-2 pr-3 whitespace-nowrap ${t.atrasado ? "font-semibold text-danger" : ""}`}
                    >
                      {dataBr(t.vencimento)}
                    </td>
                    <td className="py-2 pr-3">
                      {t.fornecedor || "—"}
                      {t.documento ? (
                        <span className="block text-xs text-muted">doc. {t.documento}</span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3">
                      {t.descricao}
                      {t.totalParcelas > 1 ? (
                        <span className="text-muted">
                          {" "}
                          ·{" "}
                          {t.recorrente
                            ? `mês ${t.parcela} de ${t.totalParcelas}`
                            : `${t.parcela}/${t.totalParcelas}`}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3">{t.categoria || "—"}</td>
                    <td className="py-2 pr-3">{t.forma || "—"}</td>
                    <td className="py-2 pr-3 text-right">{brl(t.valor)}</td>
                    <td className="py-2 pr-3 text-right font-semibold">
                      {t.status === "cancelado" ? "—" : brl(t.saldo)}
                    </td>
                    <td className="py-2 pr-3">
                      <span
                        className={`rounded px-1.5 py-0.5 text-xs ${t.atrasado ? "bg-[#e74c3c1f] text-danger" : COR[t.status]}`}
                      >
                        {t.atrasado ? "Em atraso" : STATUS[t.status]}
                      </span>
                    </td>
                    <td className="py-2 text-right whitespace-nowrap">
                      {pode?.baixar && ["aberto", "parcial"].includes(t.status) ? (
                        <Button type="button" onClick={() => abrirBaixa(t)}>
                          Dar Baixa
                        </Button>
                      ) : null}
                      {t.status !== "aberto" && t.status !== "cancelado" ? (
                        <Button variant="ghost" type="button" onClick={() => void abrirHistorico(t)}>
                          Pagamentos
                        </Button>
                      ) : null}
                      {pode?.editar && ["aberto", "parcial"].includes(t.status) ? (
                        <Button
                          variant="ghost"
                          type="button"
                          onClick={() => {
                            setBaixa(null);
                            setHistorico(null);
                            setNovo({
                              id: t.id,
                              fornecedorId: String(t.fornecedorId ?? ""),
                              documento: t.documento,
                              descricao: t.descricao,
                              categoriaId: String(t.categoriaId ?? ""),
                              formaId: String(t.formaId ?? ""),
                              vencimento: t.vencimento,
                              valor: t.valor,
                              vezes: 1,
                              modo: "parcelar",
                              origem: t.origem === "nfe" ? "nfe" : t.pago > 0 ? "travado" : t.origem,
                            });
                          }}
                        >
                          Editar
                        </Button>
                      ) : null}
                      {pode?.excluir && t.origem !== "nfe" && t.status === "aberto" ? (
                        <Button
                          variant="ghost"
                          type="button"
                          onClick={() => {
                            const motivo = window.prompt("Motivo do cancelamento:");
                            if (!motivo) return;
                            const futuras =
                              t.recorrente &&
                              t.parcela < t.totalParcelas &&
                              window.confirm("Cancelar também os próximos meses desta despesa fixa?");
                            void executar(
                              "Cancelando...",
                              () => cancelarPagar({ data: { id: t.id, motivo, futuras } }),
                              futuras ? "Esta e as próximas foram canceladas." : "Título cancelado.",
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
    </div>
  );
}
