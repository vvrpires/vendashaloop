import { useEffect, useRef, useState } from "react";
import { comCarregando } from "@/lib/carregando";
import { Button, SelectInput, TextInput } from "@/components/ui";
import { mascaraTelefone } from "@/lib/mascaras";
import { baixarNota, cancelarNota, compartilharNota, dadosImpressao, listarNotas } from "@/lib/nfe.functions";
import { htmlTermico } from "@/lib/cupom-termico";

/**
 * rev.52: notas fiscais do orçamento. Mostra cada NF-e/NFS-e emitida com PDF, XML e Cancelar,
 * e os botões de emissão quando não há nota ativa daquele tipo.
 */
type Nota = {
  id: string;
  tipo: "nfe" | "nfse";
  numero: string;
  status: "autorizada" | "cancelada";
  temXml: boolean;
  chave: string;
  emitidaEm: string;
  canceladaEm: string;
  justificativa: string;
  clienteNome: string;
  clienteEmail: string;
  clienteTelefone: string;
};
type Painel = { nota: Nota; tipo: "compartilhar" | "imprimir" | "termica" } | null;

const nomeTipo = (tipo) => (tipo === "nfe" ? "NF-e" : "NFS-e");
const dataHora = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR") : "");

function blobDe(arquivo) {
  const bytes = Uint8Array.from(atob(arquivo.base64), (c) => c.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: arquivo.tipo }));
}
// imprime numa moldura escondida: o navegador abre a janela de impressão com a impressora padrão
function imprimirEmMoldura(config: { src?: string; srcdoc?: string }) {
  const moldura = document.createElement("iframe");
  moldura.setAttribute("aria-hidden", "true");
  moldura.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0";
  moldura.onload = () => {
    setTimeout(() => {
      moldura.contentWindow?.focus();
      moldura.contentWindow?.print();
    }, 300);
    setTimeout(() => moldura.remove(), 120000);
  };
  if (config.srcdoc !== undefined) moldura.srcdoc = config.srcdoc;
  else moldura.src = config.src ?? "";
  document.body.appendChild(moldura);
}
const BOBINA = "haloop-bobina";
function bobinaSalva(): 80 | 58 {
  try {
    return localStorage.getItem(BOBINA) === "58" ? 58 : 80;
  } catch {
    return 80;
  }
}

function baixarArquivo(arquivo) {
  const bytes = Uint8Array.from(atob(arquivo.base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: arquivo.tipo }));
  const link = document.createElement("a");
  link.href = url;
  link.download = arquivo.nome;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function NotasFiscais({
  orcamentoId,
  emitindo,
  onEmitir,
  versao,
  temProduto = true,
  temServico = true,
  podeEmitir = true,
  liberado = true,
  motivoBloqueio = "",
}: {
  orcamentoId: string;
  emitindo: string;
  onEmitir: (tipo: "nfe" | "nfse") => Promise<void> | void;
  versao: number;
  temProduto?: boolean;
  temServico?: boolean;
  podeEmitir?: boolean;
  liberado?: boolean;
  motivoBloqueio?: string;
}) {
  const [notas, setNotas] = useState<Nota[]>([]);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [ocupado, setOcupado] = useState("");
  const [cancelando, setCancelando] = useState<Nota | null>(null);
  const [justificativa, setJustificativa] = useState("");
  const [motivo, setMotivo] = useState("1");
  // rev.58: opções da nota
  const [painel, setPainel] = useState<Painel>(null);
  const [destaque, setDestaque] = useState("");
  const [canal, setCanal] = useState<"email" | "whatsapp">("email");
  const [destino, setDestino] = useState<"cadastro" | "outro">("cadastro");
  const [outro, setOutro] = useState("");
  const [bobina, setBobina] = useState<80 | 58>(80);
  const [cupom, setCupom] = useState<{ notaId: string; dados: any } | null>(null);
  const conhecidas = useRef<Set<string> | null>(null);

  async function carregar() {
    if (!orcamentoId) return setNotas([]);
    try {
      const lista = (await listarNotas({ data: { id: orcamentoId } })) as Nota[];
      // nota que acabou de ser emitida: destaca e mostra as opções
      if (conhecidas.current) {
        const nova = lista.find((n) => n.status === "autorizada" && !conhecidas.current?.has(n.id));
        if (nova) {
          setDestaque(nova.id);
          setAviso(`${nomeTipo(nova.tipo)} nº ${nova.numero} autorizada. Escolha o que fazer com ela.`);
        }
      }
      conhecidas.current = new Set(lista.map((n) => n.id));
      setNotas(lista);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível carregar as notas.");
    }
  }
  useEffect(() => {
    void carregar();
  }, [orcamentoId, versao]);
  useEffect(() => {
    conhecidas.current = null;
    setDestaque("");
    setPainel(null);
  }, [orcamentoId]);
  useEffect(() => setBobina(bobinaSalva()), []);

  function abrir(nota: Nota, tipo: "compartilhar" | "imprimir" | "termica") {
    setErro("");
    setAviso("");
    setCancelando(null);
    if (painel?.nota.id === nota.id && painel.tipo === tipo) return setPainel(null);
    setPainel({ nota, tipo });
    if (tipo === "compartilhar") {
      setCanal("email");
      setDestino(nota.clienteEmail ? "cadastro" : "outro");
      setOutro("");
    }
    if (tipo === "termica") void carregarCupom(nota);
  }
  function trocarCanal(novo: "email" | "whatsapp", nota: Nota) {
    setCanal(novo);
    setDestino((novo === "email" ? nota.clienteEmail : nota.clienteTelefone) ? "cadastro" : "outro");
    setOutro("");
  }

  async function gerarPdf(nota: Nota) {
    setErro("");
    // abre a aba já no clique (senão o navegador bloqueia como pop-up)
    const aba = window.open("", "_blank");
    aba?.document.write(
      '<p style="font-family:sans-serif;padding:24px;color:#555">Gerando o PDF da nota...</p>',
    );
    try {
      const arquivo = await comCarregando("Gerando PDF...", () =>
        baixarNota({ data: { notaId: nota.id, formato: "pdf" } }),
      );
      if (aba) {
        const url = blobDe(arquivo);
        aba.location.href = url;
        setTimeout(() => URL.revokeObjectURL(url), 300000);
      } else baixarArquivo(arquivo);
    } catch (err) {
      aba?.close();
      setErro(err instanceof Error ? err.message : "Não foi possível gerar o PDF.");
    }
  }

  async function imprimirA4(nota: Nota) {
    setErro("");
    try {
      const arquivo = await comCarregando("Preparando a impressão...", () =>
        baixarNota({ data: { notaId: nota.id, formato: "pdf" } }),
      );
      imprimirEmMoldura({ src: blobDe(arquivo) });
      setPainel(null);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível imprimir.");
    }
  }

  async function carregarCupom(nota: Nota) {
    if (cupom?.notaId === nota.id) return;
    try {
      const dados = await comCarregando("Montando o cupom...", () =>
        dadosImpressao({ data: { notaId: nota.id } }),
      );
      setCupom({ notaId: nota.id, dados });
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível montar o cupom.");
    }
  }
  function escolherBobina(largura: 80 | 58) {
    setBobina(largura);
    try {
      localStorage.setItem(BOBINA, String(largura));
    } catch {
      // sem armazenamento: vale só nesta tela
    }
  }

  async function compartilhar(nota: Nota) {
    setErro("");
    setAviso("");
    const cadastrado = canal === "email" ? nota.clienteEmail : nota.clienteTelefone;
    const para = destino === "cadastro" ? cadastrado : outro;
    const aba = canal === "whatsapp" ? window.open("", "_blank") : null;
    try {
      const r = await comCarregando(
        canal === "email" ? "Enviando e-mail..." : "Preparando a mensagem...",
        () => compartilharNota({ data: { notaId: nota.id, canal, para } }),
      );
      if (canal === "whatsapp") {
        if (aba) aba.location.href = r.url;
        else window.location.href = r.url;
        setAviso(`WhatsApp aberto com a mensagem da nota.${r.aviso ? ` ${r.aviso}` : ""}`);
      } else setAviso(`${nomeTipo(nota.tipo)} nº ${nota.numero} enviada para ${para} (PDF e XML em anexo).`);
      setPainel(null);
    } catch (err) {
      aba?.close();
      setErro(err instanceof Error ? err.message : "Não foi possível compartilhar.");
    }
  }

  async function baixar(nota: Nota, formato: "pdf" | "xml" | "xml-cancelamento") {
    setErro("");
    setOcupado(`${nota.id}-${formato}`);
    try {
      baixarArquivo(
        await comCarregando(formato === "pdf" ? "Gerando PDF..." : "Preparando o XML...", () =>
          baixarNota({ data: { notaId: nota.id, formato } }),
        ),
      );
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível baixar.");
    } finally {
      setOcupado("");
    }
  }
  async function confirmarCancelamento() {
    if (!cancelando) return;
    setErro("");
    setAviso("");
    setOcupado(`${cancelando.id}-cancelar`);
    try {
      await comCarregando(`Cancelando ${nomeTipo(cancelando.tipo)}...`, () =>
        cancelarNota({ data: { notaId: cancelando.id, justificativa, motivo } }),
      );
      setAviso(`${nomeTipo(cancelando.tipo)} ${cancelando.numero} cancelada.`);
      setCancelando(null);
      setJustificativa("");
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "O cancelamento falhou.");
    } finally {
      setOcupado("");
    }
  }

  const ativa = (tipo) => notas.some((nota) => nota.tipo === tipo && nota.status === "autorizada");

  return (
    <div className="mt-4 rounded border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">Notas fiscais</p>
        <div className="flex flex-wrap gap-2">
          {/* rev.65: trava por tipo de item — NF-e só produtos, NFS-e só serviços */}
          {podeEmitir && !ativa("nfse") ? (
            <span
              title={
                !liberado ? motivoBloqueio : temServico ? "" : "Disponível apenas para vendas com serviços"
              }
            >
              <Button
                type="button"
                disabled={emitindo !== "" || !temServico || !liberado}
                onClick={() => void onEmitir("nfse")}
              >
                {emitindo === "nfse" ? "Emitindo NFS-e..." : "Emitir NFS-e"}
              </Button>
            </span>
          ) : null}
          {podeEmitir && !ativa("nfe") ? (
            <span
              title={
                !liberado ? motivoBloqueio : temProduto ? "" : "Disponível apenas para vendas com produtos"
              }
            >
              <Button
                type="button"
                disabled={emitindo !== "" || !temProduto || !liberado}
                onClick={() => void onEmitir("nfe")}
              >
                {emitindo === "nfe" ? "Emitindo NF-e..." : "Emitir NF-e"}
              </Button>
            </span>
          ) : null}
        </div>
      </div>
      {notas.length === 0 ? <p className="mt-2 text-sm text-muted">Nenhuma nota emitida.</p> : null}
      <ul className="mt-2 divide-y divide-line">
        {notas.map((nota) => {
          const aberto = painel?.nota.id === nota.id ? painel.tipo : "";
          const cadastrado = canal === "email" ? nota.clienteEmail : nota.clienteTelefone;
          return (
            <li
              key={nota.id}
              className={`py-2 ${destaque === nota.id ? "-mx-2 rounded border border-accent/60 bg-accent/5 px-2" : ""}`}
            >
              <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
                <div className="text-sm">
                  <p className="font-semibold">
                    {nomeTipo(nota.tipo)} nº {nota.numero}{" "}
                    <span className={nota.status === "cancelada" ? "text-danger" : "text-accent"}>
                      {nota.status === "cancelada" ? "Cancelada" : "Autorizada"}
                    </span>
                  </p>
                  <p className="text-xs text-muted">
                    Emitida em {dataHora(nota.emitidaEm)}
                    {nota.status === "cancelada" ? ` · cancelada em ${dataHora(nota.canceladaEm)}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="quiet"
                    type="button"
                    disabled={ocupado !== ""}
                    onClick={() => void gerarPdf(nota)}
                  >
                    Gerar PDF
                  </Button>
                  <Button
                    variant={aberto === "compartilhar" ? "primary" : "quiet"}
                    type="button"
                    disabled={ocupado !== ""}
                    onClick={() => abrir(nota, "compartilhar")}
                  >
                    Compartilhar
                  </Button>
                  <Button
                    variant={aberto === "imprimir" ? "primary" : "quiet"}
                    type="button"
                    disabled={ocupado !== ""}
                    onClick={() => abrir(nota, "imprimir")}
                  >
                    Imprimir
                  </Button>
                  <Button
                    variant={aberto === "termica" ? "primary" : "quiet"}
                    type="button"
                    disabled={ocupado !== ""}
                    onClick={() => abrir(nota, "termica")}
                  >
                    Imprimir em térmica
                  </Button>
                  <Button
                    variant="quiet"
                    type="button"
                    disabled={ocupado !== ""}
                    onClick={() => void baixar(nota, "xml")}
                  >
                    XML
                  </Button>
                  {nota.status === "cancelada" ? (
                    <Button
                      variant="quiet"
                      type="button"
                      disabled={ocupado !== ""}
                      onClick={() => void baixar(nota, "xml-cancelamento")}
                    >
                      XML do cancelamento
                    </Button>
                  ) : (
                    <Button
                      variant="danger"
                      type="button"
                      disabled={ocupado !== "" || !podeEmitir}
                      onClick={() => {
                        setPainel(null);
                        setCancelando(nota);
                        setJustificativa("");
                        setMotivo("1");
                        setErro("");
                      }}
                    >
                      Cancelar nota
                    </Button>
                  )}
                </div>
              </div>

              {aberto === "compartilhar" ? (
                <div className="mt-3 grid gap-3 rounded border border-line p-3 text-sm">
                  <p className="font-semibold">
                    Compartilhar {nomeTipo(nota.tipo)} nº {nota.numero}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant={canal === "email" ? "primary" : "quiet"}
                      type="button"
                      onClick={() => trocarCanal("email", nota)}
                    >
                      E-mail
                    </Button>
                    <Button
                      variant={canal === "whatsapp" ? "primary" : "quiet"}
                      type="button"
                      onClick={() => trocarCanal("whatsapp", nota)}
                    >
                      WhatsApp
                    </Button>
                  </div>
                  <div className="grid gap-2">
                    <label className={`flex items-center gap-2 ${cadastrado ? "" : "opacity-50"}`}>
                      <input
                        type="radio"
                        name={`destino-${nota.id}`}
                        checked={destino === "cadastro"}
                        disabled={!cadastrado}
                        onChange={() => setDestino("cadastro")}
                      />
                      {cadastrado ? (
                        <span>
                          {canal === "email" ? "E-mail" : "Telefone"} do cadastro:{" "}
                          <b>{canal === "email" ? cadastrado : mascaraTelefone(cadastrado)}</b>
                          {nota.clienteNome ? (
                            <span className="text-muted"> ({nota.clienteNome})</span>
                          ) : null}
                        </span>
                      ) : (
                        <span>O cliente não tem {canal === "email" ? "e-mail" : "telefone"} no cadastro</span>
                      )}
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="radio"
                        name={`destino-${nota.id}`}
                        checked={destino === "outro"}
                        onChange={() => setDestino("outro")}
                      />
                      Outro {canal === "email" ? "e-mail" : "telefone"}
                    </label>
                    {destino === "outro" ? (
                      <TextInput
                        autoFocus
                        type={canal === "email" ? "email" : "tel"}
                        placeholder={canal === "email" ? "cliente@exemplo.com.br" : "(63) 99999-9999"}
                        value={outro}
                        onChange={(e) =>
                          setOutro(
                            canal === "email"
                              ? e.target.value.toLowerCase().replace(/\s/g, "")
                              : mascaraTelefone(e.target.value),
                          )
                        }
                      />
                    ) : null}
                  </div>
                  <p className="text-xs text-muted">
                    {canal === "email"
                      ? "Vai pelo e-mail de envio (Gestão de TI › E-mail), com o PDF e o XML da nota em anexo."
                      : "Abre o WhatsApp com a mensagem pronta: número, valor, chave de acesso e o link do PDF."}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      disabled={destino === "outro" ? !outro : !cadastrado}
                      onClick={() => void compartilhar(nota)}
                    >
                      {canal === "email" ? "Enviar e-mail" : "Abrir WhatsApp"}
                    </Button>
                    <Button variant="ghost" type="button" onClick={() => setPainel(null)}>
                      Voltar
                    </Button>
                  </div>
                </div>
              ) : null}

              {aberto === "imprimir" ? (
                <div className="mt-3 grid gap-2 rounded border border-line p-3 text-sm">
                  <p className="font-semibold">Deseja imprimir na impressora padrão?</p>
                  <p className="text-xs text-muted">
                    A nota sai em A4. O navegador abre a janela de impressão com a impressora padrão já
                    escolhida.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" onClick={() => void imprimirA4(nota)}>
                      Sim
                    </Button>
                    <Button variant="quiet" type="button" onClick={() => setPainel(null)}>
                      Não
                    </Button>
                  </div>
                </div>
              ) : null}

              {aberto === "termica" ? (
                <div className="mt-3 grid gap-3 rounded border border-line p-3 text-sm lg:grid-cols-[auto_1fr]">
                  <div className="overflow-hidden rounded bg-white">
                    {cupom?.notaId === nota.id ? (
                      <iframe
                        title="Prévia do cupom"
                        className="block h-[520px] bg-white"
                        style={{ width: bobina === 80 ? "302px" : "219px" }}
                        srcDoc={htmlTermico(cupom.dados, bobina)}
                      />
                    ) : (
                      <p className="p-4 text-muted">Montando o cupom...</p>
                    )}
                  </div>
                  <div className="grid content-start gap-3">
                    <p className="font-semibold">Imprimir em impressora térmica</p>
                    <div>
                      <p className="mb-1 text-xs text-muted">Largura da bobina</p>
                      <div className="flex gap-2">
                        {[80, 58].map((largura) => (
                          <Button
                            key={largura}
                            variant={bobina === largura ? "primary" : "quiet"}
                            type="button"
                            onClick={() => escolherBobina(largura as 80 | 58)}
                          >
                            {largura} mm
                          </Button>
                        ))}
                      </div>
                    </div>
                    <p className="text-xs text-muted">
                      Funciona com impressoras térmicas fiscais e não fiscais instaladas no computador (Elgin,
                      Bematech, Epson, Daruma...). Escolha a térmica na janela de impressão ou deixe-a como
                      impressora padrão. A largura fica guardada neste computador.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        disabled={cupom?.notaId !== nota.id}
                        onClick={() => {
                          imprimirEmMoldura({ srcdoc: htmlTermico(cupom?.dados, bobina) });
                          setPainel(null);
                        }}
                      >
                        Imprimir
                      </Button>
                      <Button variant="ghost" type="button" onClick={() => setPainel(null)}>
                        Voltar
                      </Button>
                    </div>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {cancelando ? (
        <div className="mt-3 grid gap-2 rounded border border-line p-3">
          <p className="text-sm font-semibold">
            Cancelar {nomeTipo(cancelando.tipo)} nº {cancelando.numero}
          </p>
          <p className="text-xs text-muted">
            O cancelamento vai para a {cancelando.tipo === "nfe" ? "SEFAZ" : "NFS-e Nacional"} e não pode ser
            desfeito. A NF-e só pode ser cancelada em até 24 horas da autorização.
          </p>
          {cancelando.tipo === "nfse" ? (
            <label className="flex flex-col gap-1 text-sm text-muted">
              Motivo
              <SelectInput value={motivo} onChange={(e) => setMotivo(e.target.value)}>
                <option value="1">Erro na emissão</option>
                <option value="2">Serviço não prestado</option>
                <option value="9">Outros</option>
              </SelectInput>
            </label>
          ) : null}
          <label className="flex flex-col gap-1 text-sm text-muted">
            Justificativa (mínimo 15 letras)
            <TextInput
              value={justificativa}
              maxLength={255}
              onChange={(e) => setJustificativa(e.target.value)}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              type="button"
              disabled={ocupado !== "" || justificativa.trim().length < 15}
              onClick={() => void confirmarCancelamento()}
            >
              {ocupado === `${cancelando.id}-cancelar` ? "Cancelando..." : "Confirmar cancelamento"}
            </Button>
            <Button variant="ghost" type="button" onClick={() => setCancelando(null)}>
              Voltar
            </Button>
          </div>
        </div>
      ) : null}
      {erro ? <p className="mt-2 text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="mt-2 text-sm text-accent">{aviso}</p> : null}
    </div>
  );
}
