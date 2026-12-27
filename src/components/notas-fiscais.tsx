import { useEffect, useState } from "react";
import { comCarregando } from "@/lib/carregando";
import { Button, SelectInput, TextInput } from "@/components/ui";
import { baixarNota, cancelarNota, listarNotas } from "@/lib/nfe.functions";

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
};

const nomeTipo = (tipo) => (tipo === "nfe" ? "NF-e" : "NFS-e");
const dataHora = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR") : "");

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
}: {
  orcamentoId: string;
  emitindo: string;
  onEmitir: (tipo: "nfe" | "nfse") => Promise<void> | void;
  versao: number;
}) {
  const [notas, setNotas] = useState<Nota[]>([]);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [ocupado, setOcupado] = useState("");
  const [cancelando, setCancelando] = useState<Nota | null>(null);
  const [justificativa, setJustificativa] = useState("");
  const [motivo, setMotivo] = useState("1");

  async function carregar() {
    if (!orcamentoId) return setNotas([]);
    try {
      setNotas((await listarNotas({ data: { id: orcamentoId } })) as Nota[]);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível carregar as notas.");
    }
  }
  useEffect(() => {
    void carregar();
  }, [orcamentoId, versao]);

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
          {!ativa("nfse") ? (
            <Button type="button" disabled={emitindo !== ""} onClick={() => void onEmitir("nfse")}>
              {emitindo === "nfse" ? "Emitindo NFS-e..." : "Emitir NFS-e"}
            </Button>
          ) : null}
          {!ativa("nfe") ? (
            <Button type="button" disabled={emitindo !== ""} onClick={() => void onEmitir("nfe")}>
              {emitindo === "nfe" ? "Emitindo NF-e..." : "Emitir NF-e"}
            </Button>
          ) : null}
        </div>
      </div>
      {notas.length === 0 ? <p className="mt-2 text-sm text-muted">Nenhuma nota emitida.</p> : null}
      <ul className="mt-2 divide-y divide-line">
        {notas.map((nota) => (
          <li
            key={nota.id}
            className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between"
          >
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
                onClick={() => void baixar(nota, "pdf")}
              >
                {ocupado === `${nota.id}-pdf` ? "Gerando..." : "PDF"}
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
                  disabled={ocupado !== ""}
                  onClick={() => {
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
          </li>
        ))}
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
