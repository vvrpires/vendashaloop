import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ConfigGate } from "@/components/config-gate";
import { Button, Card, Field, TextInput } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import {
  ativarCertificado,
  excluirCertificado,
  listaCertificados,
  salvarCertificado,
  trocarSenhaCertificado,
} from "@/lib/certificado.functions";

export const Route = createFileRoute("/_app/certificados")({
  component: () => (
    <ConfigGate>
      <CertificadosPage />
    </ConfigGate>
  ),
});

// rev.65: Gestão de TI › Certificados (tl_certificados). Certificado A1 guardado no banco:
// acompanha o backup portável e a troca Local <-> Nuvem. A senha fica criptografada.

type Cert = {
  id: number;
  arquivo: string;
  titular: string;
  cnpj: string;
  validade: string;
  dias: number | null;
  ativo: boolean;
  enviadoPor: string;
  enviadoEm: string;
  senhaOk: boolean;
};

const mascaraCnpj = (c) =>
  c.length === 14 ? c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : c || "—";
const dataBr = (iso) => (iso ? new Date(iso).toLocaleDateString("pt-BR") : "—");

function Validade({ c }: { c: Cert }) {
  if (c.dias === null) return <span>—</span>;
  if (c.dias < 0) return <span className="font-semibold text-danger">Vencido em {dataBr(c.validade)}</span>;
  if (c.dias <= 30)
    return (
      <span className="font-semibold text-[#c47f00]">
        {dataBr(c.validade)} — vence em {c.dias} dia(s)
      </span>
    );
  return (
    <span>
      {dataBr(c.validade)} <span className="text-muted">({c.dias} dias)</span>
    </span>
  );
}

export function CertificadosPage() {
  const [lista, setLista] = useState<Cert[]>([]);
  const [arquivo, setArquivo] = useState<{ nome: string; base64: string } | null>(null);
  const [senha, setSenha] = useState("");
  const [novaSenha, setNovaSenha] = useState<{ id: number; senha: string } | null>(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [chaveInput, setChaveInput] = useState(0);

  async function carregar() {
    try {
      setLista((await listaCertificados()) as Cert[]);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível carregar os certificados.");
    }
  }
  useEffect(() => {
    void carregar();
  }, []);

  function escolher(file) {
    setErro("");
    if (!file) return setArquivo(null);
    if (!/\.(pfx|p12)$/i.test(file.name)) {
      setErro("Escolha um arquivo .pfx ou .p12.");
      return;
    }
    const leitor = new FileReader();
    leitor.onload = () =>
      setArquivo({ nome: file.name, base64: String(leitor.result ?? "").split(",")[1] ?? "" });
    leitor.readAsDataURL(file);
  }

  async function enviar(event) {
    event.preventDefault();
    if (!arquivo || !senha) return setErro("Escolha o arquivo e digite a senha do certificado.");
    setErro("");
    setAviso("");
    try {
      const r = await comCarregando("Validando o certificado...", () =>
        salvarCertificado({ data: { arquivo: arquivo.base64, senha, nome: arquivo.nome, ativar: true } }),
      );
      setAviso(`Certificado de ${r.titular || "—"} enviado e ativado. Válido até ${dataBr(r.validade)}.`);
      setArquivo(null);
      setSenha("");
      setChaveInput((n) => n + 1);
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível enviar o certificado.");
    }
  }

  async function acao(fn: () => Promise<unknown>, msg: string, ok: string) {
    setErro("");
    setAviso("");
    try {
      await comCarregando(msg, fn);
      setAviso(ok);
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível concluir.");
    }
  }

  const ativo = lista.find((c) => c.ativo);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-3xl font-medium tracking-tight">Certificados Digitais</h1>
        <p className="text-sm text-muted">
          Certificado A1 (.pfx/.p12) usado para assinar NF-e e NFS-e. Fica guardado no banco e acompanha o
          backup. Só um certificado fica ativo por vez.
        </p>
      </div>
      {ativo && ativo.dias !== null && ativo.dias <= 30 ? (
        <p
          className={`rounded border p-3 text-sm ${ativo.dias < 0 ? "border-danger text-danger" : "border-[#f5a623] text-[#c47f00]"}`}
        >
          {ativo.dias < 0
            ? "O certificado ativo está vencido. Nenhuma nota será emitida até enviar um certificado novo."
            : `Atenção: o certificado ativo vence em ${ativo.dias} dia(s). Providencie a renovação.`}
        </p>
      ) : null}
      {!ativo ? (
        <p className="text-sm text-muted">Nenhum certificado ativo. Envie o certificado para emitir notas.</p>
      ) : null}
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="text-sm text-ok">{aviso}</p> : null}

      <Card>
        <h2 className="text-lg font-semibold">Enviar certificado</h2>
        <form className="mt-3 grid gap-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end" onSubmit={enviar}>
          <Field label="Arquivo .pfx ou .p12">
            <input
              key={chaveInput}
              type="file"
              accept=".pfx,.p12,application/x-pkcs12"
              aria-label="Arquivo do certificado"
              className="block w-full text-sm"
              onChange={(e) => escolher(e.target.files?.[0])}
            />
          </Field>
          <Field label="Senha do certificado">
            <TextInput
              type="password"
              autoComplete="new-password"
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
            />
          </Field>
          <Button type="submit">Enviar e ativar</Button>
        </form>
        <p className="mt-2 text-xs text-muted">
          A senha é conferida na hora (o arquivo precisa abrir) e guardada criptografada.
        </p>
      </Card>

      <Card>
        <h2 className="text-lg font-semibold">Certificados cadastrados</h2>
        {lista.length === 0 ? <p className="mt-2 text-sm text-muted">Nenhum certificado.</p> : null}
        <ul className="mt-2 divide-y divide-line">
          {lista.map((c) => (
            <li key={c.id} className="py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="text-sm">
                  <p className="font-semibold">
                    {c.titular || "Titular não identificado"}{" "}
                    {c.ativo ? (
                      <span className="ml-1 rounded bg-[#00a8ff1f] px-1.5 py-0.5 text-xs text-[#00a8ff]">
                        Ativo
                      </span>
                    ) : (
                      <span className="ml-1 rounded bg-line px-1.5 py-0.5 text-xs text-muted">Inativo</span>
                    )}
                  </p>
                  <p>CNPJ: {mascaraCnpj(c.cnpj)}</p>
                  <p>
                    Validade: <Validade c={c} />
                  </p>
                  <p className="text-xs text-muted">
                    {c.arquivo} · enviado por {c.enviadoPor || "—"} em {dataBr(c.enviadoEm)}
                  </p>
                  {!c.senhaOk ? (
                    <p className="text-xs text-danger">
                      A senha não pode ser lida neste servidor (banco veio de outro servidor). Informe a senha
                      de novo.
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  {!c.ativo ? (
                    <Button
                      type="button"
                      onClick={() =>
                        void acao(
                          () => ativarCertificado({ data: { id: c.id, ativo: true } }),
                          "Ativando...",
                          "Certificado ativado.",
                        )
                      }
                    >
                      Ativar
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      type="button"
                      onClick={() =>
                        void acao(
                          () => ativarCertificado({ data: { id: c.id, ativo: false } }),
                          "Desativando...",
                          "Certificado desativado. Nenhuma nota será emitida até ativar outro.",
                        )
                      }
                    >
                      Desativar
                    </Button>
                  )}
                  <Button variant="ghost" type="button" onClick={() => setNovaSenha({ id: c.id, senha: "" })}>
                    Informar senha
                  </Button>
                  {!c.ativo ? (
                    <Button
                      variant="danger"
                      type="button"
                      onClick={() => {
                        if (!window.confirm("Excluir este certificado do sistema?")) return;
                        void acao(
                          () => excluirCertificado({ data: { id: c.id } }),
                          "Excluindo...",
                          "Certificado excluído.",
                        );
                      }}
                    >
                      Excluir
                    </Button>
                  ) : null}
                </div>
              </div>
              {novaSenha?.id === c.id ? (
                <form
                  className="mt-2 flex flex-wrap items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void acao(
                      () => trocarSenhaCertificado({ data: novaSenha }),
                      "Conferindo a senha...",
                      "Senha do certificado atualizada.",
                    ).then(() => setNovaSenha(null));
                  }}
                >
                  <Field label="Senha do certificado">
                    <TextInput
                      type="password"
                      autoComplete="new-password"
                      value={novaSenha.senha}
                      onChange={(e) => setNovaSenha({ id: c.id, senha: e.target.value })}
                    />
                  </Field>
                  <Button type="submit">Salvar senha</Button>
                  <Button variant="ghost" type="button" onClick={() => setNovaSenha(null)}>
                    Cancelar
                  </Button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
