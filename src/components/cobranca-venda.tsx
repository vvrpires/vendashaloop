import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import { brl } from "@/lib/money";
import { pagamentoVenda, solicitarPagamento, trocarPixBanco } from "@/lib/vendas.functions";

// rev.77: pedido de pagamento da venda confirmada (Pix com QR Code, boletos, dados para transferência)

type Dados = Awaited<ReturnType<typeof pagamentoVenda>>;
const dataBr = (iso: string) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");
const SIT = { aberto: "Em aberto", parcial: "Parcial", pago: "Pago" };

function Copiar({ texto, rotulo }: { texto: string; rotulo: string }) {
  const [ok, setOk] = useState(false);
  return (
    <Button
      variant="quiet"
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(texto).then(() => {
          setOk(true);
          setTimeout(() => setOk(false), 2000);
        });
      }}
    >
      {ok ? "Copiado!" : rotulo}
    </Button>
  );
}

export function CobrancaVenda({ id, gerarAoAbrir = false }: { id: string; gerarAoAbrir?: boolean }) {
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");

  // rev.83: Pix aberto num banco que não é mais o da forma
  async function trocar(receberId: number) {
    setErro("");
    try {
      setDados(
        await comCarregando("Gerando o Pix no banco atual...", () =>
          trocarPixBanco({ data: { id, receberId } }),
        ),
      );
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível trocar o banco do Pix.");
    }
  }
  async function gerar() {
    setErro("");
    try {
      const r = await comCarregando("Gerando a cobrança no banco...", () =>
        solicitarPagamento({ data: { id } }),
      );
      setDados(r);
      if (r.falhas.length) setErro(r.falhas.join(" "));
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível gerar a cobrança.");
    }
  }
  useEffect(() => {
    let vivo = true;
    pagamentoVenda({ data: { id } })
      .then((d) => {
        if (!vivo) return;
        setDados(d);
        // confirmação da venda: gera o que falta automaticamente
        if (gerarAoAbrir && d.pendentes > 0 && ["pix", "boleto", "link"].includes(d.tipo) && d.integracao)
          void gerar();
      })
      .catch((err) => setErro(err instanceof Error ? err.message : "Não foi possível carregar o pagamento."));
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (!dados) return erro ? <p className="text-sm text-danger">{erro}</p> : null;
  const geravel = ["pix", "boleto", "link"].includes(dados.tipo) && dados.integracao && dados.pendentes > 0;

  return (
    <div
      className="rounded border border-line p-3 text-sm sm:col-span-2 lg:col-span-3"
      aria-label="Pagamento da venda"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">
          Pagamento da venda {dados.numero} · {dados.forma || "sem forma"}
          {dados.integracao ? (
            <span className="font-normal text-muted"> · banco: {dados.integracao}</span>
          ) : null}
        </p>
        {geravel ? (
          <Button type="button" onClick={() => void gerar()}>
            {dados.tipo === "pix"
              ? "Gerar Pix"
              : dados.tipo === "link"
                ? "Gerar link"
                : `Gerar boleto${dados.pendentes > 1 ? "s" : ""}`}
          </Button>
        ) : null}
      </div>
      {dados.aviso ? <p className="mt-2 text-[#c47f00]">{dados.aviso}</p> : null}
      {erro ? <p className="mt-2 text-danger">{erro}</p> : null}
      {dados.tipo === "nenhuma" ? (
        <p className="mt-2 text-muted">
          Recebido no balcão (dinheiro ou cartão na maquininha). A nota é liberada quando o pagamento é
          lançado.
        </p>
      ) : null}
      {dados.tipo === "transferencia" && dados.conta ? (
        <p className="mt-2">
          Transferência para <b>{dados.conta.nome}</b>
          {dados.conta.banco ? ` · Banco ${dados.conta.banco}` : ""}
          {dados.conta.agencia ? ` · Ag. ${dados.conta.agencia}` : ""}
          {dados.conta.numero ? ` · Conta ${dados.conta.numero}` : ""}. O Financeiro confirma o recebimento
          pelo extrato.
        </p>
      ) : null}
      <div className="mt-2 grid gap-3 md:grid-cols-2">
        {dados.titulos.map((t) => (
          <div key={t.id} className="rounded border border-line p-2">
            <p>
              <b>
                {t.totalParcelas > 1 ? `Parcela ${t.parcela}/${t.totalParcelas}` : "Valor"}:{" "}
                {brl(t.saldo || t.valor)}
              </b>{" "}
              · vence {dataBr(t.vencimento)} · {SIT[t.status] ?? t.status}
            </p>
            {t.cobranca && t.status !== "pago" ? (
              <p className="mt-1 text-xs text-muted">Gerado na {t.cobranca.integracao}</p>
            ) : null}
            {t.cobranca &&
            t.status !== "pago" &&
            dados.integracaoId &&
            t.cobranca.integracaoId !== dados.integracaoId ? (
              <div className="mt-2 rounded border border-[#c47f00] p-2 text-xs text-[#c47f00]">
                {t.cobranca.tipo === "pix" ? (
                  <>
                    Este Pix foi gerado na {t.cobranca.integracao}, mas o banco da forma {dados.forma} agora é
                    a {dados.integracao}.{" "}
                    <Button type="button" onClick={() => void trocar(t.id)}>
                      Gerar novo Pix na {dados.integracao}
                    </Button>
                  </>
                ) : (
                  <>
                    Esta cobrança foi emitida na {t.cobranca.integracao}; o banco da forma agora é a{" "}
                    {dados.integracao}. Boleto não troca de banco sozinho: cancele-o na{" "}
                    {t.cobranca.integracao} antes de emitir outro.
                  </>
                )}
              </div>
            ) : null}
            {t.cobranca && t.status !== "pago" ? (
              <div className="mt-2 flex flex-wrap items-start gap-3">
                {t.cobranca.qr ? (
                  <img
                    src={t.cobranca.qr}
                    alt={t.cobranca.linkUrl ? `QR Code do link ${t.parcela}` : `QR Code Pix ${t.parcela}`}
                    className="h-40 w-40 rounded bg-white p-1"
                  />
                ) : null}
                <div className="min-w-0 flex-1 space-y-2">
                  {t.cobranca.linhaDigitavel ? (
                    <div>
                      <p className="text-xs text-muted">Linha digitável do boleto</p>
                      <p className="break-all font-mono text-xs">{t.cobranca.linhaDigitavel}</p>
                      <Copiar texto={t.cobranca.linhaDigitavel} rotulo="Copiar linha digitável" />
                    </div>
                  ) : null}
                  {t.cobranca.linkUrl ? (
                    <div>
                      <p className="text-xs text-muted">
                        Link de pagamento: o cliente escolhe Pix ou cartão de crédito em até 12x
                      </p>
                      <p className="break-all font-mono text-xs">{t.cobranca.linkUrl}</p>
                      <div className="flex flex-wrap gap-2">
                        <Copiar texto={t.cobranca.linkUrl} rotulo="Copiar link" />
                        <a
                          href={t.cobranca.linkUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center rounded border border-line px-3 py-1.5 text-sm"
                        >
                          Abrir link
                        </a>
                      </div>
                    </div>
                  ) : null}
                  {t.cobranca.pixCopiaECola ? (
                    <div>
                      <p className="text-xs text-muted">Pix copia e cola</p>
                      <p className="break-all font-mono text-xs">{t.cobranca.pixCopiaECola}</p>
                      <Copiar texto={t.cobranca.pixCopiaECola} rotulo="Copiar Pix" />
                    </div>
                  ) : null}
                </div>
              </div>
            ) : t.status === "pago" ? (
              <p className="mt-1 text-[#27ae60]">Pagamento confirmado.</p>
            ) : ["pix", "boleto", "link"].includes(dados.tipo) && dados.integracao ? (
              <p className="mt-1 text-muted">Cobrança ainda não gerada.</p>
            ) : null}
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted">
        Quando o pagamento for confirmado (pelo banco ou pelo Financeiro), a venda fica paga e a nota
        (NF-e/NFS-e) é liberada para emissão.
      </p>
    </div>
  );
}
