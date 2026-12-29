import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { CampoMoeda } from "@/components/campo-moeda";
import { ConferenciaCaixa } from "@/components/conferencia-caixa";
import { Button, Card, Field, SelectInput, TextInput } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import { caixaAlta } from "@/lib/mascaras";
import { brl } from "@/lib/money";
import {
  baixarReceber,
  calcularEncargosTitulo,
  cancelarReceber,
  estornarBaixaReceber,
  listBaixas,
  listReceber,
  opcoesReceber,
  saveReceber,
} from "@/lib/financeiro.functions";
import {
  gerarBoletosVenda,
  gerarCobranca,
  listCobrancas,
  opcoesIntegracao,
} from "@/lib/integracoes.functions";

export const Route = createFileRoute("/_app/contas-receber")({ component: ContasReceberPage });

// rev.68: Financeiro › Contas a Receber (tl_contas_receber)

type Dados = Awaited<ReturnType<typeof listReceber>>;
type Titulo = Dados["titulos"][number];
type Opcoes = Awaited<ReturnType<typeof opcoesReceber>>;

const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");
const STATUS = { aberto: "Em aberto", parcial: "Parcial", pago: "Recebido", cancelado: "Cancelado" };
const COR = {
  aberto: "bg-[#00a8ff1f] text-[#00a8ff]",
  parcial: "bg-[#f5a6231f] text-[#c47f00]",
  pago: "bg-[#2ecc711f] text-[#27ae60]",
  cancelado: "bg-line text-muted",
};

export function ContasReceberPage() {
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
    clienteId: string;
    descricao: string;
    categoriaId: string;
    formaId: string;
    vencimento: string;
    valor: number;
    parcelas: number;
    origem: string;
  }>(null);
  const [baixa, setBaixa] = useState<null | {
    t: Titulo;
    data: string;
    valor: number;
    juros: number;
    multa: number;
    desconto: number;
    motivoDesconto: string;
    contaId: string;
    formaId: string;
    calculo?: string;
  }>(null);
  const [historico, setHistorico] = useState<{
    t: Titulo;
    baixas: Awaited<ReturnType<typeof listBaixas>>;
  } | null>(null);
  // rev.71: cobrança no banco (boleto com Pix / Pix imediato)
  const [cobrar, setCobrar] = useState<null | {
    t: Titulo;
    integracaoId: string;
    tipo: string;
    lista: Awaited<ReturnType<typeof listCobrancas>>;
  }>(null);
  const [integracoes, setIntegracoes] = useState<Awaited<ReturnType<typeof opcoesIntegracao>>>([]);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [conferencia, setConferencia] = useState(false);

  async function carregar(f = filtro) {
    try {
      setDados(await listReceber({ data: f }));
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível carregar.");
    }
  }
  useEffect(() => {
    void carregar();
    opcoesReceber()
      .then(setOp)
      .catch(() => undefined);
    opcoesIntegracao()
      .then((l) =>
        setIntegracoes(
          l.filter(
            (i) =>
              i.ativo &&
              (i.recursos.includes("boleto") || i.recursos.includes("pix") || i.recursos.includes("link")),
          ),
        ),
      )
      .catch(() => setIntegracoes([]));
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
  // rev.81: valor recebido acompanha multa, juros e desconto (saldo + multa + juros − desconto)
  const recalcular = (b) => ({
    ...b,
    valor: Math.max(0, Math.round((b.t.saldo + b.multa + b.juros - b.desconto) * 100) / 100),
  });
  // rev.81: título vencido já abre com a multa e os juros da lei/configuração (o Financeiro confere)
  async function sugerirEncargos(b, data: string) {
    try {
      const c = await calcularEncargosTitulo({ data: { id: b.t.id, data } });
      const calculo =
        c.dias > 0
          ? `${c.dias} dia(s) de atraso · cliente ${c.tipo}: multa ${c.multaPct}% + juros ${c.jurosMesPct.toLocaleString("pt-BR", { maximumFractionDigits: 4 })}% ao mês${c.modo === "legal" ? " (taxa legal)" : ""}`
          : "";
      return {
        ...b,
        data,
        multa: c.multa,
        juros: c.juros,
        valor: Math.round((b.t.saldo + c.multa + c.juros) * 100) / 100,
        calculo,
      };
    } catch {
      return { ...b, data };
    }
  }
  async function abrirBaixa(t: Titulo) {
    setNovo(null);
    setHistorico(null);
    const b = {
      t,
      data: dados?.hoje ?? "",
      valor: t.saldo,
      juros: 0,
      multa: 0,
      desconto: 0,
      motivoDesconto: "",
      formaId: String(t.formaId ?? ""),
      contaId: contaDaForma(t.formaId),
    };
    setBaixa(b);
    setBaixa(await sugerirEncargos(b, b.data));
  }
  async function abrirHistorico(t: Titulo) {
    setBaixa(null);
    setNovo(null);
    try {
      setHistorico({ t, baixas: await listBaixas({ data: { receberId: t.id } }) });
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível abrir o histórico.");
    }
  }

  const pode = dados?.pode;
  const r = dados?.resumo;
  const abatido = baixa
    ? Math.round((baixa.valor - baixa.juros - baixa.multa + baixa.desconto) * 100) / 100
    : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight">Contas a Receber</h1>
          <p className="text-sm text-muted">
            Títulos das vendas confirmadas (à vista ou parcelados) e recebimentos lançados à mão.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {pode?.baixar ? (
            <Button type="button" variant="quiet" onClick={() => setConferencia(!conferencia)}>
              {conferencia ? "Fechar conferência" : "Conferência de caixa"}
            </Button>
          ) : null}
          {pode?.criar ? (
            <Button
              type="button"
              onClick={() => {
                setBaixa(null);
                setHistorico(null);
                setNovo({
                  id: 0,
                  clienteId: "",
                  descricao: "",
                  categoriaId: String(op?.categorias.find((c) => c.nome === "OUTRAS RECEITAS")?.id ?? ""),
                  formaId: "",
                  vencimento: dados?.hoje ?? "",
                  valor: 0,
                  parcelas: 1,
                  origem: "manual",
                });
              }}
            >
              Novo recebimento
            </Button>
          ) : null}
        </div>
      </div>

      {conferencia && pode?.baixar ? <ConferenciaCaixa onMudou={() => void carregar()} /> : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <p className="text-xs text-muted">Em aberto (todos os vencimentos)</p>
          <p className="font-semibold">A Receber</p>
          <p className="text-xl font-semibold text-[#00a8ff]">{brl(r?.aReceber ?? 0)}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Baixas deste mês</p>
          <p className="font-semibold">Recebido</p>
          <p className="text-xl font-semibold text-[#27ae60]">{brl(r?.recebidoMes ?? 0)}</p>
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
              <option value="pagos">Recebidos</option>
              <option value="cancelados">Cancelados</option>
              <option value="todos">Todos</option>
            </SelectInput>
          </Field>
          <Field label="Buscar">
            <TextInput
              value={filtro.busca}
              placeholder="Cliente, CPF/CNPJ ou descrição"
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
          <h2 className="mb-3 text-lg font-semibold">{novo.id ? "Editar título" : "Novo recebimento"}</h2>
          <form
            className="grid gap-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              void executar(
                "Salvando...",
                () => saveReceber({ data: novo }),
                novo.id ? "Título salvo." : "Recebimento lançado.",
              ).then((ok) => ok && setNovo(null));
            }}
          >
            <Field label="Cliente">
              <SelectInput
                aria-label="Cliente"
                value={novo.clienteId}
                disabled={novo.origem !== "manual"}
                onChange={(e) => setNovo({ ...novo, clienteId: e.target.value })}
              >
                <option value="">Sem cliente</option>
                {op?.clientes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}
                    {c.doc ? ` (${c.doc})` : ""}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <div className="sm:col-span-2">
              <Field label="Descrição">
                <TextInput
                  value={novo.descricao}
                  disabled={novo.origem !== "manual"}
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
            <Field label={novo.parcelas > 1 ? "1º vencimento" : "Vencimento"}>
              <TextInput
                type="date"
                value={novo.vencimento}
                onChange={(e) => setNovo({ ...novo, vencimento: e.target.value })}
              />
            </Field>
            <Field label={novo.parcelas > 1 ? "Valor total" : "Valor"}>
              <CampoMoeda
                value={novo.valor}
                disabled={novo.origem !== "manual"}
                onChange={(e) => setNovo({ ...novo, valor: Number(e.target.value) })}
              />
            </Field>
            {!novo.id ? (
              <Field label="Parcelas">
                <SelectInput
                  aria-label="Parcelas"
                  value={novo.parcelas}
                  onChange={(e) => setNovo({ ...novo, parcelas: Number(e.target.value) })}
                >
                  {Array.from({ length: 24 }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n === 1 ? "À vista" : `${n}x (mensal)`}
                    </option>
                  ))}
                </SelectInput>
              </Field>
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
            {baixa.t.cliente || "Sem cliente"} · {baixa.t.descricao}
            {baixa.t.totalParcelas > 1 ? ` · parcela ${baixa.t.parcela}/${baixa.t.totalParcelas}` : ""} ·
            saldo {brl(baixa.t.saldo)}
          </p>
          <form
            className="grid gap-3 md:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              void executar(
                "Registrando o recebimento...",
                () => baixarReceber({ data: { ...baixa, id: baixa.t.id } }),
                abatido >= baixa.t.saldo ? "Título recebido." : "Recebimento parcial registrado.",
              ).then((ok) => ok && setBaixa(null));
            }}
          >
            <Field label="Data do recebimento">
              <TextInput
                type="date"
                value={baixa.data}
                onChange={(e) => {
                  const data = e.target.value;
                  setBaixa({ ...baixa, data });
                  if (data) void sugerirEncargos(baixa, data).then(setBaixa);
                }}
              />
            </Field>
            <Field label="Valor recebido">
              <CampoMoeda
                value={baixa.valor}
                onChange={(e) => setBaixa({ ...baixa, valor: Number(e.target.value) })}
              />
            </Field>
            <Field label="Multa">
              <CampoMoeda
                aria-label="Multa"
                value={baixa.multa}
                onChange={(e) => setBaixa(recalcular({ ...baixa, multa: Number(e.target.value) }))}
              />
            </Field>
            <Field label="Juros">
              <CampoMoeda
                aria-label="Juros"
                value={baixa.juros}
                onChange={(e) => setBaixa(recalcular({ ...baixa, juros: Number(e.target.value) }))}
              />
            </Field>
            <Field label="Desconto">
              <CampoMoeda
                aria-label="Desconto"
                value={baixa.desconto}
                onChange={(e) => setBaixa(recalcular({ ...baixa, desconto: Number(e.target.value) }))}
              />
            </Field>
            {baixa.desconto > 0 ? (
              <Field label="Motivo do desconto">
                <TextInput
                  aria-label="Motivo do desconto"
                  value={baixa.motivoDesconto}
                  maxLength={200}
                  onChange={(e) => setBaixa({ ...baixa, motivoDesconto: e.target.value })}
                />
              </Field>
            ) : null}
            {baixa.calculo ? (
              <p className="text-xs text-muted sm:col-span-2 lg:col-span-3" aria-label="Cálculo do atraso">
                {baixa.calculo}. Valores sugeridos: confira antes de confirmar.
              </p>
            ) : null}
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
            <Field label="Conta que recebe">
              <SelectInput
                aria-label="Conta que recebe"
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

      {cobrar ? (
        <Card>
          <div className="flex items-start justify-between">
            <div>
              <h2 className="text-lg font-semibold">Cobrar no banco</h2>
              <p className="text-sm text-muted">
                {cobrar.t.cliente || "Sem cliente"} · {cobrar.t.descricao} · saldo {brl(cobrar.t.saldo)}
              </p>
            </div>
            <Button variant="ghost" type="button" onClick={() => setCobrar(null)}>
              Fechar
            </Button>
          </div>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <Field label="Integração">
              <SelectInput
                aria-label="Integração da cobrança"
                value={cobrar.integracaoId}
                onChange={(e) => setCobrar({ ...cobrar, integracaoId: e.target.value })}
              >
                {integracoes.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.nome}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Tipo">
              <SelectInput
                aria-label="Tipo de cobrança"
                value={cobrar.tipo}
                onChange={(e) => setCobrar({ ...cobrar, tipo: e.target.value })}
              >
                <option value="boleto">Boleto com Pix</option>
                <option value="pix">Pix imediato</option>
                <option value="link">Link de pagamento (Pix ou cartão)</option>
              </SelectInput>
            </Field>
            <Button
              type="button"
              onClick={() =>
                void executar(
                  "Emitindo no banco...",
                  () =>
                    gerarCobranca({
                      data: { receberId: cobrar.t.id, integracaoId: cobrar.integracaoId, tipo: cobrar.tipo },
                    }),
                  "Cobrança emitida. Quando o banco avisar o pagamento, a baixa é automática.",
                ).then(
                  async (ok) =>
                    ok &&
                    setCobrar({
                      ...cobrar,
                      lista: await listCobrancas({ data: { receberId: cobrar.t.id } }),
                    }),
                )
              }
            >
              Emitir cobrança
            </Button>
            {cobrar.t.orcamentoId && cobrar.t.totalParcelas > 1 ? (
              <Button
                variant="ghost"
                type="button"
                onClick={() =>
                  void executar(
                    "Emitindo os boletos das parcelas...",
                    async () => {
                      const r = await gerarBoletosVenda({
                        data: { receberId: cobrar.t.id, integracaoId: cobrar.integracaoId },
                      });
                      if (r.falhas.length)
                        throw new Error(
                          `${r.emitidos.length} boleto(s) emitido(s); a próxima parcela falhou: ${r.falhas[0]}`,
                        );
                      return r;
                    },
                    "Boletos de todas as parcelas em aberto emitidos.",
                  ).then(async () =>
                    setCobrar({
                      ...cobrar,
                      lista: await listCobrancas({ data: { receberId: cobrar.t.id } }),
                    }),
                  )
                }
              >
                Boletos de todas as parcelas ({cobrar.t.totalParcelas}x)
              </Button>
            ) : null}
          </div>
          {cobrar.lista.length ? (
            <ul className="mt-3 divide-y divide-line text-sm">
              {cobrar.lista.map((c) => (
                <li key={c.id} className="py-2">
                  <p>
                    {c.tipo === "boleto" ? "Boleto com Pix" : c.tipo === "link" ? "Link de pagamento" : "Pix"}{" "}
                    · {c.integracao} · {brl(c.valor)} · <span className="font-semibold">{c.situacao}</span> ·{" "}
                    {new Date(c.em).toLocaleString("pt-BR")}
                  </p>
                  {c.linhaDigitavel ? (
                    <p className="break-all font-mono text-xs">Linha digitável: {c.linhaDigitavel}</p>
                  ) : null}
                  {c.pixCopiaECola ? (
                    <p className="break-all font-mono text-xs">Pix copia e cola: {c.pixCopiaECola}</p>
                  ) : null}
                  {c.linkUrl ? (
                    <p className="break-all font-mono text-xs">
                      Link:{" "}
                      <a href={c.linkUrl} target="_blank" rel="noopener noreferrer" className="underline">
                        {c.linkUrl}
                      </a>
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      ) : null}

      {historico ? (
        <Card>
          <div className="flex items-start justify-between">
            <div>
              <h2 className="text-lg font-semibold">Recebimentos do título</h2>
              <p className="text-sm text-muted">
                {historico.t.cliente || "Sem cliente"} · {historico.t.descricao} · {brl(historico.t.valor)}
              </p>
            </div>
            <Button variant="ghost" type="button" onClick={() => setHistorico(null)}>
              Fechar
            </Button>
          </div>
          {historico.baixas.length === 0 ? (
            <p className="mt-2 text-sm text-muted">Nenhum recebimento.</p>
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
                    {b.multa ? `multa ${brl(b.multa)} ` : ""}
                    {b.juros ? `juros ${brl(b.juros)} ` : ""}
                    {b.desconto
                      ? `desc. ${brl(b.desconto)}${b.motivoDesconto ? ` (${b.motivoDesconto})` : ""}`
                      : ""}
                  </td>
                  <td className="py-1.5 pr-3">
                    {b.usuario}
                    {b.aConferir ? (
                      <span className="ml-1 rounded bg-[#f5a6231f] px-1 text-xs text-[#c47f00]">
                        a conferir
                      </span>
                    ) : null}
                  </td>
                  <td className="py-1.5 text-right">
                    {pode?.estornar && !b.estornada ? (
                      <Button
                        variant="ghost"
                        type="button"
                        onClick={() => {
                          if (
                            !window.confirm(
                              "Estornar este recebimento? O valor sai da conta e volta para o título.",
                            )
                          )
                            return;
                          void executar(
                            "Estornando...",
                            () => estornarBaixaReceber({ data: { id: b.id } }),
                            "Recebimento estornado.",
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
                  <th className="py-2 pr-3">Cliente</th>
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
                    <td className="py-2 pr-3">{t.cliente || "—"}</td>
                    <td className="py-2 pr-3">
                      {t.descricao}
                      {t.totalParcelas > 1 ? (
                        <span className="text-muted">
                          {" "}
                          · {t.parcela}/{t.totalParcelas}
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
                      {pode?.cobrar && integracoes.length && ["aberto", "parcial"].includes(t.status) ? (
                        <Button
                          variant="ghost"
                          type="button"
                          onClick={async () => {
                            setBaixa(null);
                            setNovo(null);
                            setHistorico(null);
                            setCobrar({
                              t,
                              integracaoId: String(integracoes[0].id),
                              tipo: "boleto",
                              lista: await listCobrancas({ data: { receberId: t.id } }).catch(() => []),
                            });
                          }}
                        >
                          Cobrar
                        </Button>
                      ) : null}
                      {t.status !== "aberto" && t.status !== "cancelado" ? (
                        <Button variant="ghost" type="button" onClick={() => void abrirHistorico(t)}>
                          Recebimentos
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
                              clienteId: String(t.clienteId ?? ""),
                              descricao: t.descricao,
                              categoriaId: String(t.categoriaId ?? ""),
                              formaId: String(t.formaId ?? ""),
                              vencimento: t.vencimento,
                              valor: t.valor,
                              parcelas: 1,
                              origem: t.recebido > 0 ? "travado" : t.origem,
                            });
                          }}
                        >
                          Editar
                        </Button>
                      ) : null}
                      {pode?.excluir && t.origem === "manual" && t.status === "aberto" ? (
                        <Button
                          variant="ghost"
                          type="button"
                          onClick={() => {
                            const motivo = window.prompt("Motivo do cancelamento:");
                            if (!motivo) return;
                            void executar(
                              "Cancelando...",
                              () => cancelarReceber({ data: { id: t.id, motivo } }),
                              "Título cancelado.",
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
