import { useEffect, useState } from "react";
import { Button, Card, Field, SelectInput, TextInput } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import { atualizarTaxaLegal, getEncargos, saveEncargos } from "@/lib/financeiro.functions";

// rev.81: Financeiro › Contas e Caixas › Multa e juros (regra para CPF e para CNPJ, conforme a lei)

type Dados = Awaited<ReturnType<typeof getEncargos>>;
const pct = (v: number | null, casas = 2) =>
  v === null
    ? "—"
    : `${v.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas })}%`;
const num = (s: string) => Number(String(s).replace(",", "."));

export function ConfigEncargos() {
  const [d, setD] = useState<Dados | null>(null);
  const [f, setF] = useState<Record<string, string | boolean>>({});
  const [manual, setManual] = useState("");
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");

  async function carregar() {
    const r = await getEncargos();
    setD(r);
    setF({
      multaPf: String(r.multaPf),
      jurosPfModo: r.jurosPfModo,
      jurosPf: String(r.jurosPf),
      multaPj: String(r.multaPj),
      jurosPjModo: r.jurosPjModo,
      jurosPj: String(r.jurosPj),
      enviarBanco: r.enviarBanco,
    });
  }
  useEffect(() => {
    carregar().catch((err) => setErro(err instanceof Error ? err.message : "Não foi possível carregar."));
  }, []);

  async function executar(rotulo: string, fn: () => Promise<unknown>, ok: string) {
    setErro("");
    setAviso("");
    try {
      await comCarregando(rotulo, fn);
      await carregar();
      setAviso(ok);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível concluir.");
    }
  }

  if (!d)
    return erro ? (
      <p className="text-sm text-danger">{erro}</p>
    ) : (
      <p className="text-sm text-muted">Carregando…</p>
    );
  const tl = d.taxaLegal;
  const limitePf = tl === null ? null : 2 * tl;
  const ed = d.podeEditar;
  const regra = (lado: "Pf" | "Pj") => (
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label={lado === "Pf" ? "Multa (%) — máximo 2%" : "Multa (%)"}>
        <TextInput
          aria-label={`Multa ${lado === "Pf" ? "CPF" : "CNPJ"}`}
          inputMode="decimal"
          disabled={!ed}
          value={String(f[`multa${lado}`] ?? "")}
          onChange={(e) => setF({ ...f, [`multa${lado}`]: e.target.value })}
        />
      </Field>
      <Field label="Juros por atraso">
        <SelectInput
          aria-label={`Juros ${lado === "Pf" ? "CPF" : "CNPJ"}`}
          disabled={!ed}
          value={String(f[`juros${lado}Modo`] ?? "legal")}
          onChange={(e) => setF({ ...f, [`juros${lado}Modo`]: e.target.value })}
        >
          <option value="legal">Taxa legal do mês (Selic − IPCA)</option>
          <option value="fixo">Taxa combinada (% ao mês)</option>
          <option value="nenhum">Não cobrar juros</option>
        </SelectInput>
      </Field>
      {f[`juros${lado}Modo`] === "fixo" ? (
        <Field label={lado === "Pf" ? `Juros % ao mês (até ${pct(limitePf, 4)})` : "Juros % ao mês"}>
          <TextInput
            aria-label={`Taxa de juros ${lado === "Pf" ? "CPF" : "CNPJ"}`}
            inputMode="decimal"
            disabled={!ed}
            value={String(f[`juros${lado}`] ?? "")}
            onChange={(e) => setF({ ...f, [`juros${lado}`]: e.target.value })}
          />
        </Field>
      ) : (
        <p className="self-end pb-2 text-sm text-muted">
          {f[`juros${lado}Modo`] === "legal" ? `Este mês: ${pct(tl, 4)} ao mês` : "Só a multa, se houver."}
        </p>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <Card>
        <h2 className="text-lg font-semibold">Multa e juros por atraso</h2>
        <p className="mt-1 text-sm text-muted">
          Calculados na baixa de um título vencido (multa uma vez + juros simples por dia de atraso) e
          enviados no boleto do banco. Cliente CPF é relação de consumo: a multa não passa de 2% (CDC, art.
          52, § 1º) e juros combinados não passam do dobro da taxa legal. Sem taxa combinada vale a taxa legal
          (Código Civil, art. 406, com a Lei 14.905/2024). Confirme com o contador ou advogado os valores dos
          seus contratos.
        </p>
      </Card>
      <Card>
        <h3 className="mb-2 font-semibold">Cliente pessoa física (CPF)</h3>
        {regra("Pf")}
      </Card>
      <Card>
        <h3 className="mb-2 font-semibold">Cliente empresa (CNPJ)</h3>
        {regra("Pj")}
        <p className="mt-2 text-xs text-muted">
          Entre empresas vale o que estiver no contrato ou no pedido aceito pelo cliente (a multa não passa do
          valor da dívida).
        </p>
      </Card>
      <Card>
        <h3 className="mb-2 font-semibold">Taxa legal do mês</h3>
        <p className="text-sm">
          {pct(tl, 6)} ao mês
          {d.taxaLegalRef ? ` · referência ${d.taxaLegalRef.split("-").reverse().join("/")}` : ""}
          {d.taxaLegalOrigem === "bcb"
            ? " · Banco Central"
            : d.taxaLegalOrigem === "manual"
              ? " · digitada"
              : ""}
        </p>
        {ed ? (
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <Button
              type="button"
              variant="quiet"
              onClick={() =>
                void executar(
                  "Buscando no Banco Central...",
                  () => atualizarTaxaLegal({ data: {} }),
                  "Taxa legal atualizada.",
                )
              }
            >
              Atualizar pelo Banco Central
            </Button>
            <Field label="Ou digite a taxa divulgada (% ao mês)">
              <TextInput
                aria-label="Taxa legal digitada"
                inputMode="decimal"
                placeholder="ex.: 0,612345"
                value={manual}
                onChange={(e) => setManual(e.target.value)}
              />
            </Field>
            <Button
              type="button"
              variant="quiet"
              disabled={!manual.trim()}
              onClick={() =>
                void executar(
                  "Salvando...",
                  () => atualizarTaxaLegal({ data: { manual } }),
                  "Taxa legal gravada.",
                )
              }
            >
              Usar este valor
            </Button>
          </div>
        ) : null}
      </Card>
      <Card>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            aria-label="Enviar multa e juros no boleto"
            disabled={!ed}
            checked={Boolean(f.enviarBanco)}
            onChange={(e) => setF({ ...f, enviarBanco: e.target.checked })}
          />
          Enviar a multa e os juros no boleto do banco (Inter e Cora). Na Cora, juros de no máximo 1% ao mês.
        </label>
      </Card>
      {d.avisos.length ? (
        <ul className="list-disc pl-5 text-sm text-[#c47f00]" aria-label="Avisos de multa e juros">
          {d.avisos.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      ) : null}
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="text-sm text-[#27ae60]">{aviso}</p> : null}
      {ed ? (
        <Button
          type="button"
          onClick={() =>
            void executar(
              "Salvando...",
              () =>
                saveEncargos({
                  data: {
                    multaPf: num(String(f.multaPf)),
                    jurosPfModo: f.jurosPfModo,
                    jurosPf: num(String(f.jurosPf)),
                    multaPj: num(String(f.multaPj)),
                    jurosPjModo: f.jurosPjModo,
                    jurosPj: num(String(f.jurosPj)),
                    enviarBanco: Boolean(f.enviarBanco),
                  },
                }),
              "Multa e juros salvos.",
            )
          }
        >
          Salvar multa e juros
        </Button>
      ) : null}
    </div>
  );
}
