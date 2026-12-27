import { useEffect, useState } from "react";
import { Button, Card, Field, SelectInput, TextInput } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import { getEmailConfig, saveEmailConfig, testarEmail } from "@/lib/vendas.functions";

// rev.57: Configuração › E-mail — conta que envia as notas e avisos (SMTP).

const PORTAS = { ssl: 465, starttls: 587 };

export function EmailConfig() {
  const [form, setForm] = useState(null);
  const [info, setInfo] = useState({ senhaSalva: false, testadoEm: "" });
  const [para, setPara] = useState("");
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");

  async function carregar() {
    try {
      const c = await getEmailConfig();
      setForm({
        host: c.host,
        porta: String(c.porta || 465),
        seguranca: c.seguranca,
        usuario: c.usuario,
        senha: "",
        remetenteNome: c.remetenteNome,
        remetenteEmail: c.remetenteEmail,
      });
      setInfo({ senhaSalva: c.senhaSalva, testadoEm: c.testadoEm });
      setPara((atual) => atual || c.usuario);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível abrir a configuração de e-mail.");
    }
  }
  // só a situação (senha salva / testado em), sem mexer no que está digitado
  async function atualizarSituacao() {
    try {
      const c = await getEmailConfig();
      setInfo({ senhaSalva: c.senhaSalva, testadoEm: c.testadoEm });
    } catch {
      // mantém a situação anterior
    }
  }
  useEffect(() => {
    void carregar();
  }, []);

  if (!form) return erro ? <p className="text-sm text-danger">{erro}</p> : null;

  function onUsuario(valor) {
    const usuario = valor.toLowerCase().replace(/\s/g, "");
    const dominio = usuario.split("@")[1] ?? "";
    // sugere o servidor da HostGator/cPanel: mail.<domínio>
    const sugerido = !form.host || form.host === `mail.${(form.usuario.split("@")[1] ?? "").trim()}`;
    setForm({ ...form, usuario, host: sugerido && dominio.includes(".") ? `mail.${dominio}` : form.host });
    if (!para || para === form.usuario) setPara(usuario);
  }

  async function onSalvar(event) {
    event.preventDefault();
    setErro("");
    setAviso("");
    try {
      await comCarregando("Salvando...", () => saveEmailConfig({ data: form }));
      setAviso("Configuração de e-mail salva. Envie um e-mail de teste para confirmar.");
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível salvar.");
    }
  }

  async function onTestar() {
    setErro("");
    setAviso("");
    try {
      const r = await comCarregando("Enviando e-mail de teste...", () =>
        testarEmail({ data: { para, form } }),
      );
      setAviso(
        r.salvo
          ? `E-mail de teste enviado para ${para}. Confira a caixa de entrada (e o spam).`
          : `E-mail de teste enviado para ${para}. Clique em Salvar para guardar esta configuração.`,
      );
      await atualizarSituacao();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível enviar o e-mail de teste.");
    }
  }

  const situacao = !info.senhaSalva
    ? { texto: "Não configurado", cor: "text-muted" }
    : info.testadoEm
      ? {
          texto: `Funcionando — testado em ${new Date(info.testadoEm).toLocaleString("pt-BR")}`,
          cor: "text-[#00a8ff]",
        }
      : { texto: "Salvo, mas ainda não testado", cor: "text-[#f5a524]" };

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="font-semibold">E-mail de envio</p>
            <p className="mt-1 text-sm text-muted">
              Conta usada para enviar as notas fiscais e avisos aos clientes. Os dados ficam no cPanel da
              hospedagem (Contas de e-mail › Connect Devices).
            </p>
          </div>
          <p className={`text-sm font-semibold ${situacao.cor}`}>{situacao.texto}</p>
        </div>
        {erro ? <p className="mt-3 text-sm text-danger">{erro}</p> : null}
        {aviso ? <p className="mt-3 text-sm text-[#00a8ff]">{aviso}</p> : null}
        <form className="mt-4 grid gap-3 sm:grid-cols-6" onSubmit={onSalvar} autoComplete="off">
          <div className="sm:col-span-3">
            <Field label="Usuário (endereço de e-mail)">
              <TextInput
                type="email"
                placeholder="nfe@seudominio.com.br"
                value={form.usuario}
                onChange={(e) => onUsuario(e.target.value)}
                required
              />
            </Field>
          </div>
          <div className="sm:col-span-3">
            <Field label="Senha">
              <TextInput
                type="password"
                autoComplete="new-password"
                placeholder={
                  info.senhaSalva
                    ? "•••••••• salva — deixe em branco para manter"
                    : "Senha da conta de e-mail"
                }
                value={form.senha}
                onChange={(e) => setForm({ ...form, senha: e.target.value })}
              />
            </Field>
          </div>
          <div className="sm:col-span-3">
            <Field label="Servidor SMTP">
              <TextInput
                placeholder="mail.seudominio.com.br"
                value={form.host}
                onChange={(e) => setForm({ ...form, host: e.target.value.toLowerCase().replace(/\s/g, "") })}
                required
              />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Segurança">
              <SelectInput
                value={form.seguranca}
                onChange={(e) =>
                  setForm({ ...form, seguranca: e.target.value, porta: String(PORTAS[e.target.value]) })
                }
              >
                <option value="ssl">SSL/TLS (porta 465)</option>
                <option value="starttls">STARTTLS (porta 587)</option>
              </SelectInput>
            </Field>
          </div>
          <Field label="Porta">
            <TextInput
              inputMode="numeric"
              value={form.porta}
              onChange={(e) => setForm({ ...form, porta: e.target.value.replace(/\D/g, "").slice(0, 5) })}
              required
            />
          </Field>
          <div className="sm:col-span-3">
            <Field label="Nome do remetente">
              <TextInput
                placeholder="Nome da empresa"
                value={form.remetenteNome}
                maxLength={80}
                onChange={(e) => setForm({ ...form, remetenteNome: e.target.value })}
              />
            </Field>
          </div>
          <div className="sm:col-span-3">
            <Field label="E-mail do remetente (opcional)">
              <TextInput
                type="email"
                placeholder={form.usuario || "o mesmo do usuário"}
                value={form.remetenteEmail}
                onChange={(e) =>
                  setForm({ ...form, remetenteEmail: e.target.value.toLowerCase().replace(/\s/g, "") })
                }
              />
            </Field>
          </div>
          <div className="sm:col-span-6">
            <Button type="submit">Salvar</Button>
          </div>
        </form>
      </Card>

      <Card>
        <p className="font-semibold">Enviar e-mail de teste</p>
        <p className="mt-1 text-sm text-muted">
          Testa os dados da tela acima (mesmo antes de salvar). Se a senha estiver em branco, usa a senha
          salva.
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div className="min-w-64 flex-1">
            <Field label="Enviar teste para">
              <TextInput
                type="email"
                value={para}
                onChange={(e) => setPara(e.target.value.toLowerCase().replace(/\s/g, ""))}
              />
            </Field>
          </div>
          <Button
            variant="quiet"
            type="button"
            disabled={!para || !form.usuario || !form.host || (!form.senha && !info.senhaSalva)}
            onClick={onTestar}
          >
            Enviar e-mail de teste
          </Button>
        </div>
      </Card>
    </div>
  );
}
