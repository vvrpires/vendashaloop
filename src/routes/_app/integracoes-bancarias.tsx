import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button, Card, Field, SelectInput, TextInput } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import { caixaAlta } from "@/lib/mascaras";
import { PROVEDORES, provedorPorId } from "@/lib/bancos/provedores";
import {
  ativarIntegracao,
  excluirIntegracao,
  listIntegracoes,
  registrarWebhook,
  revelarWebhook,
  saveIntegracao,
  testarIntegracao,
} from "@/lib/integracoes.functions";

export const Route = createFileRoute("/_app/integracoes-bancarias")({ component: IntegracoesBancariasPage });

// rev.71: Gestão de TI › Integrações Bancárias (tl_integracoes_bancarias). Só Administrador e TI.

type Dados = Awaited<ReturnType<typeof listIntegracoes>>;
type Form = {
  id: number;
  provedor: string;
  nome: string;
  ambiente: string;
  credenciais: Record<string, string>;
};

export function IntegracoesBancariasPage() {
  const [dados, setDados] = useState<Dados | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [dica, setDica] = useState<Record<string, string>>({});
  const [url, setUrl] = useState<Record<number, string>>({});
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");

  async function carregar() {
    try {
      setDados(await listIntegracoes());
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível carregar.");
    }
  }
  useEffect(() => {
    void carregar();
  }, []);

  async function executar(msg: string, fn: () => Promise<any>, ok: (r: any) => string) {
    setErro("");
    setAviso("");
    try {
      const r = await comCarregando(msg, fn);
      setAviso(ok(r));
      await carregar();
      return r;
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível concluir.");
      return null;
    }
  }

  function lerArquivo(campo: string, file?: File) {
    if (!file || !form) return;
    if (file.size > 20000) return setErro("Arquivo grande demais (máx. 20 KB).");
    void file
      .text()
      .then((t) => setForm((f) => (f ? { ...f, credenciais: { ...f.credenciais, [campo]: t } } : f)));
  }

  const prov = form ? provedorPorId(form.provedor) : null;
  const pode = dados?.pode;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight">Integrações Bancárias</h1>
          <p className="text-sm text-muted">
            Conexões com bancos (boleto, Pix, extrato e baixa automática). O Financeiro só escolhe a
            integração na conta; as credenciais ficam aqui, criptografadas.
          </p>
        </div>
        {pode?.criar && !form ? (
          <Button
            type="button"
            onClick={() => {
              setDica({});
              setForm({ id: 0, provedor: "inter", nome: "", ambiente: "homologacao", credenciais: {} });
            }}
          >
            Nova integração
          </Button>
        ) : null}
      </div>
      {dados && !dados.webhook.publico ? (
        <p className="rounded border border-[#f5a623] p-3 text-sm text-[#c47f00]">
          Webhook indisponível neste endereço: {dados.webhook.motivo} Sem webhook, as baixas são feitas pela
          conciliação OFX ou manualmente.
        </p>
      ) : null}
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="text-sm text-[#00a8ff]">{aviso}</p> : null}

      {form ? (
        <Card>
          <h2 className="mb-3 text-lg font-semibold">{form.id ? "Editar integração" : "Nova integração"}</h2>
          <form
            className="grid gap-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              void executar(
                "Salvando...",
                () => saveIntegracao({ data: form }),
                () =>
                  form.id
                    ? "Integração salva. Teste a conexão de novo antes de ativar."
                    : "Integração criada. Teste a conexão.",
              ).then((r) => r && setForm(null));
            }}
          >
            <Field label="Provedor / banco">
              <SelectInput
                aria-label="Provedor"
                value={form.provedor}
                disabled={Boolean(form.id)}
                onChange={(e) => setForm({ ...form, provedor: e.target.value, credenciais: {} })}
              >
                {PROVEDORES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nome}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Nome da integração">
              <TextInput
                value={form.nome}
                placeholder="Ex.: INTER PJ"
                onChange={(e) => setForm({ ...form, nome: caixaAlta(e.target.value) })}
              />
            </Field>
            {form.provedor === "infinitepay" ? null : (
              <Field label="Ambiente">
                <SelectInput
                  aria-label="Ambiente"
                  value={form.ambiente}
                  onChange={(e) => setForm({ ...form, ambiente: e.target.value })}
                >
                  <option value="homologacao">Homologação (Sandbox)</option>
                  <option value="producao">Produção</option>
                </SelectInput>
              </Field>
            )}
            {prov ? <p className="text-sm text-muted sm:col-span-3">{prov.descricao}</p> : null}
            {prov?.campos.map((c) => (
              <Field key={c.id} label={`${c.label}${c.obrigatorio ? "" : " (opcional)"}`}>
                {c.tipo === "arquivo" ? (
                  <div>
                    <input
                      type="file"
                      accept={c.aceita}
                      aria-label={c.label}
                      className="block w-full text-sm"
                      onChange={(e) => lerArquivo(c.id, e.target.files?.[0])}
                    />
                    <span className="text-xs text-muted">
                      {form.credenciais[c.id]
                        ? "arquivo carregado"
                        : dica[c.id]
                          ? `salvo: ${dica[c.id]}`
                          : (c.ajuda ?? "")}
                    </span>
                  </div>
                ) : (
                  <div>
                    <TextInput
                      type={c.tipo === "segredo" ? "password" : "text"}
                      autoComplete="new-password"
                      aria-label={c.label}
                      value={form.credenciais[c.id] ?? ""}
                      placeholder={
                        dica[c.id]
                          ? c.tipo === "segredo"
                            ? `${dica[c.id]} (deixe em branco para manter)`
                            : dica[c.id]
                          : ""
                      }
                      onChange={(e) =>
                        setForm({ ...form, credenciais: { ...form.credenciais, [c.id]: e.target.value } })
                      }
                    />
                    {c.ajuda ? <span className="text-xs text-muted">{c.ajuda}</span> : null}
                  </div>
                )}
              </Field>
            ))}
            <div className="flex gap-2 sm:col-span-3">
              <Button type="submit">Salvar</Button>
              <Button variant="ghost" type="button" onClick={() => setForm(null)}>
                Cancelar
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {dados?.integracoes.length === 0 ? (
        <Card>
          <p className="text-sm text-muted">Nenhuma integração. As contas funcionam no modo Manual / OFX.</p>
        </Card>
      ) : null}
      {dados?.integracoes.map((i) => (
        <Card key={i.id}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="text-sm">
              <p className="text-lg font-semibold">
                {i.nome}{" "}
                <span
                  className={`ml-1 rounded px-1.5 py-0.5 text-xs ${i.ativo ? "bg-[#2ecc711f] text-[#27ae60]" : "bg-line text-muted"}`}
                >
                  {i.ativo ? "Ativa" : "Inativa"}
                </span>
              </p>
              <p>
                {i.provedorNome} ·{" "}
                {i.provedor === "infinitepay"
                  ? "Produção (a InfinitePay não tem ambiente de teste)"
                  : i.ambiente === "producao"
                    ? "Produção"
                    : "Homologação (Sandbox)"}
                {i.contas ? ` · contas: ${i.contas}` : ""}
              </p>
              <p className="text-xs text-muted">
                {Object.entries(i.dica)
                  .map(
                    ([k, v]) =>
                      `${provedorPorId(i.provedor)?.campos.find((c) => c.id === k)?.label ?? k}: ${v}`,
                  )
                  .join(" · ") || "sem credenciais"}
              </p>
              <p
                className={`mt-1 text-xs ${i.testeOk ? "text-[#27ae60]" : i.testeOk === false ? "text-danger" : "text-muted"}`}
              >
                {i.testadoEm
                  ? `Teste ${new Date(i.testadoEm).toLocaleString("pt-BR")}: ${i.testeMensagem}${i.testeAtual ? "" : " (desatualizado: testar de novo)"}`
                  : "Ainda não testada."}
              </p>
              {provedorPorId(i.provedor)?.recursos.includes("webhook") ? (
                <p className="mt-1 text-xs">
                  Webhook: <span className="break-all font-mono">{url[i.id] || i.webhookUrl}</span>
                </p>
              ) : null}
              {i.provedor === "infinitepay" ? (
                <p className="mt-1 text-xs text-muted">
                  Na InfinitePay o aviso de pagamento vai junto com cada link (não precisa registrar). Precisa
                  do sistema em HTTPS público; sem isso, o link funciona e a baixa é feita pelo Financeiro.
                  Gerar token novo faz os links já enviados pararem de avisar.
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {pode?.editar ? (
                <>
                  <Button
                    type="button"
                    onClick={() =>
                      void executar(
                        "Testando a conexão...",
                        () => testarIntegracao({ data: { id: i.id } }),
                        (r) => (r.ok ? r.mensagem : `Falhou: ${r.mensagem}`),
                      )
                    }
                  >
                    Testar Conexão
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    disabled={!i.ativo && !(i.testeOk && i.testeAtual)}
                    title={
                      !i.ativo && !(i.testeOk && i.testeAtual)
                        ? "Teste a conexão com sucesso antes de ativar"
                        : ""
                    }
                    onClick={() =>
                      void executar(
                        "Salvando...",
                        () => ativarIntegracao({ data: { id: i.id, ativo: !i.ativo } }),
                        () => (i.ativo ? "Integração inativada." : "Integração ativada."),
                      )
                    }
                  >
                    {i.ativo ? "Inativar" : "Ativar"}
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    onClick={() => {
                      setDica(i.dica);
                      setForm({
                        id: i.id,
                        provedor: i.provedor,
                        nome: i.nome,
                        ambiente: i.ambiente,
                        credenciais: {},
                      });
                    }}
                  >
                    Editar
                  </Button>
                  {provedorPorId(i.provedor)?.recursos.includes("webhook") ? (
                    <>
                      <Button
                        variant="ghost"
                        type="button"
                        onClick={() =>
                          void executar(
                            "Buscando...",
                            () => revelarWebhook({ data: { id: i.id } }),
                            (r) => {
                              setUrl({ ...url, [i.id]: r.url });
                              return "URL do webhook exibida. Não compartilhe: o token dá acesso à baixa automática.";
                            },
                          )
                        }
                      >
                        Mostrar URL
                      </Button>
                      <Button
                        variant="ghost"
                        type="button"
                        onClick={() => {
                          if (!window.confirm("Gerar um token novo? A URL antiga para de funcionar.")) return;
                          void executar(
                            "Gerando...",
                            () => revelarWebhook({ data: { id: i.id, novo: true } }),
                            (r) => {
                              setUrl({ ...url, [i.id]: r.url });
                              return "Token novo gerado. Registre a URL nova no banco.";
                            },
                          );
                        }}
                      >
                        Novo token
                      </Button>
                      {i.provedor === "infinitepay" ? null : (
                        <Button
                          variant="ghost"
                          type="button"
                          disabled={!dados?.webhook.publico}
                          title={dados?.webhook.publico ? "" : dados?.webhook.motivo}
                          onClick={() =>
                            void executar(
                              "Registrando no banco...",
                              () => registrarWebhook({ data: { id: i.id } }),
                              (r) => r.mensagem,
                            )
                          }
                        >
                          Registrar webhook no banco
                        </Button>
                      )}
                    </>
                  ) : null}
                </>
              ) : null}
              {pode?.excluir ? (
                <Button
                  variant="danger"
                  type="button"
                  onClick={() => {
                    if (!window.confirm(`Excluir a integração ${i.nome}?`)) return;
                    void executar(
                      "Excluindo...",
                      () => excluirIntegracao({ data: { id: i.id } }),
                      () => "Integração excluída.",
                    );
                  }}
                >
                  Excluir
                </Button>
              ) : null}
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}
