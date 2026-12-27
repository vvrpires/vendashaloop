import { createFileRoute } from "@tanstack/react-router";
import { Fragment, useEffect, useState } from "react";
import { Button, Card, Field, SelectInput, TextInput } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import { ACOES, MATRIZ } from "@/lib/permissoes";
import { OPCOES_SESSAO, nomeTempoSessao } from "@/lib/tempo-sessao";
import { usePermissoes } from "@/lib/use-permissoes";
import { deletePerfil, getTempoSessao, listPerfis, savePerfil, setTempoSessao } from "@/lib/vendas.functions";

export const Route = createFileRoute("/_app/perfis")({ component: PerfisPage });

// rev.63: Perfis de Acesso (tl_perfis) — quais telas e ações cada perfil libera.
// Um usuário pode ter vários perfis: as permissões se somam.

const vazio = {
  id: "",
  nome: "",
  descricao: "",
  permissoes: [] as string[],
  padrao: false,
  bloqueado: false,
};
const modulos = [...new Set(MATRIZ.map((l) => l.modulo))];
const chavesDaLinha = (l) => [
  ...ACOES.map((a) => l.acoes[a.id]).filter(Boolean),
  ...(l.extras ?? []).map((e) => e.id),
];
const TODAS = MATRIZ.flatMap(chavesDaLinha);

export function PerfisPage() {
  const acesso = usePermissoes();
  const [perfis, setPerfis] = useState([]);
  const [form, setForm] = useState(null);
  const [sessaoSistema, setSessaoSistema] = useState(0);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");

  async function carregar(abrirId = "") {
    try {
      const lista = await listPerfis();
      setPerfis(lista);
      if (abrirId) {
        const p = lista.find((x) => x.id === abrirId);
        if (p) abrir(p, false);
      }
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível carregar os perfis.");
    }
  }
  useEffect(() => {
    void carregar();
  }, []);
  useEffect(() => {
    if (acesso.superadmin)
      getTempoSessao()
        .then((r) => setSessaoSistema(r.sistema))
        .catch(() => undefined);
  }, [acesso.superadmin]);

  function abrir(p, limpar = true) {
    if (limpar) {
      setErro("");
      setAviso("");
    }
    setForm({ ...p, permissoes: p.permissoes ? p.permissoes.split(",") : [] });
  }
  const tem = (c) => form.permissoes.includes(c);
  function marcar(chave: string, ligar: boolean, linha) {
    let lista = new Set(form.permissoes);
    if (ligar) {
      lista.add(chave);
      if (linha.acoes.ver) lista.add(linha.acoes.ver); // qualquer ação precisa ver a tela
    } else {
      lista.delete(chave);
      if (chave === linha.acoes.ver) for (const c of chavesDaLinha(linha)) lista.delete(c); // sem ver, sem nada
    }
    setForm({ ...form, permissoes: [...lista] });
  }
  function marcarLinha(linha, ligar: boolean) {
    const lista = new Set(form.permissoes);
    for (const c of chavesDaLinha(linha)) ligar ? lista.add(c) : lista.delete(c);
    setForm({ ...form, permissoes: [...lista] });
  }
  const tudo = TODAS.every((c) => form?.permissoes.includes(c));
  const podeSalvar = form && !form.bloqueado && acesso.pode(form.id ? "perfis_editar" : "perfis_criar");

  async function onSalvar() {
    setErro("");
    setAviso("");
    try {
      const r = await comCarregando("Salvando...", () =>
        savePerfil({
          data: { id: form.id, nome: form.nome, descricao: form.descricao, permissoes: form.permissoes },
        }),
      );
      setAviso(`Perfil ${form.nome} salvo.`);
      await carregar(r.id);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível salvar.");
    }
  }
  async function onExcluir() {
    setErro("");
    try {
      await comCarregando("Excluindo...", () => deletePerfil({ data: form.id }));
      setAviso(`Perfil ${form.nome} excluído.`);
      setForm(null);
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível excluir.");
    }
  }
  async function onSessao(alvo, id, valor) {
    try {
      await setTempoSessao({ data: { alvo, id, minutos: valor === "" ? null : Number(valor) } });
      if (alvo === "sistema") setSessaoSistema(Number(valor));
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível salvar o tempo de sessão.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight">Perfis de Acesso</h1>
          <p className="text-sm text-muted">
            Cada perfil libera telas e ações. Um usuário pode ter mais de um perfil: as permissões se somam.
          </p>
        </div>
        {acesso.pode("perfis_criar") ? (
          <Button type="button" onClick={() => abrir({ ...vazio, permissoes: "" })}>
            Novo perfil
          </Button>
        ) : null}
      </div>
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="text-sm text-[#00a8ff]">{aviso}</p> : null}

      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <Card className="h-fit !p-3">
          <ul className="space-y-1">
            {perfis.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => abrir(p)}
                  className={`w-full rounded px-3 py-2 text-left ${form?.id === p.id ? "bg-accent text-accent-fg" : "hover:bg-white/5"}`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{p.nome}</span>
                    {p.padrao ? (
                      <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold uppercase">
                        padrão
                      </span>
                    ) : null}
                  </span>
                  <span className={`block text-xs ${form?.id === p.id ? "text-accent-fg/80" : "text-muted"}`}>
                    {p.usuarios} usuário(s) · {p.permissoes ? p.permissoes.split(",").length : 0} permissões
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>

        {form ? (
          <Card>
            <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
              <Field label="Nome do perfil">
                <TextInput
                  value={form.nome}
                  disabled={form.bloqueado}
                  maxLength={40}
                  onChange={(e) => setForm({ ...form, nome: e.target.value })}
                />
              </Field>
              <Field label="Descrição">
                <TextInput
                  value={form.descricao}
                  disabled={form.bloqueado}
                  maxLength={160}
                  onChange={(e) => setForm({ ...form, descricao: e.target.value })}
                />
              </Field>
            </div>
            {form.bloqueado ? (
              <p className="mt-3 text-sm text-[#f5a524]">
                Só o administrador do sistema altera o perfil Administrador.
              </p>
            ) : null}
            {form.administrador ? (
              <p className="mt-3 text-sm text-muted">
                Quem tem o perfil Administrador pode tudo no sistema (menos Configuração), mesmo que alguma
                ação esteja desmarcada.
              </p>
            ) : null}

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs font-semibold tracking-wide text-muted uppercase">
                  <tr>
                    <th className="py-2 pr-3">
                      <label className="flex items-center gap-2 normal-case">
                        <input
                          type="checkbox"
                          checked={tudo}
                          disabled={form.bloqueado}
                          onChange={(e) =>
                            setForm({ ...form, permissoes: e.target.checked ? [...TODAS] : [] })
                          }
                        />
                        <span className="text-xs font-semibold tracking-wide uppercase">Selecionar tudo</span>
                      </label>
                    </th>
                    {ACOES.map((a) => (
                      <th key={a.id} className="w-24 py-2 text-center">
                        {a.nome}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {modulos.map((modulo) => (
                    <Fragment key={modulo}>
                      <tr>
                        <td
                          colSpan={5}
                          className="pt-4 pb-1 text-[11px] font-semibold tracking-wider text-muted uppercase"
                        >
                          {modulo}
                        </td>
                      </tr>
                      {MATRIZ.filter((l) => l.modulo === modulo).map((linha) => {
                        const chaves = chavesDaLinha(linha);
                        const linhaToda = chaves.every(tem);
                        return (
                          <Fragment key={linha.tela}>
                            <tr className="border-t border-line">
                              <td className="py-2 pr-3">
                                <label className="flex items-center gap-2">
                                  <input
                                    type="checkbox"
                                    checked={linhaToda}
                                    disabled={form.bloqueado}
                                    onChange={(e) => marcarLinha(linha, e.target.checked)}
                                    aria-label={`Tudo em ${linha.nome}`}
                                  />
                                  <span>
                                    {linha.nome} <code className="text-[11px] text-muted">{linha.tela}</code>
                                  </span>
                                </label>
                              </td>
                              {ACOES.map((a) => (
                                <td key={a.id} className="py-2 text-center">
                                  {linha.acoes[a.id] ? (
                                    <input
                                      type="checkbox"
                                      aria-label={`${linha.nome}: ${a.nome}`}
                                      checked={tem(linha.acoes[a.id])}
                                      disabled={form.bloqueado}
                                      onChange={(e) => marcar(linha.acoes[a.id], e.target.checked, linha)}
                                    />
                                  ) : (
                                    <span className="text-muted/40">—</span>
                                  )}
                                </td>
                              ))}
                            </tr>
                            {(linha.extras ?? []).map((extra) => (
                              <tr key={extra.id}>
                                <td colSpan={5} className="pb-2 pl-9">
                                  <label className="flex items-center gap-2 text-sm text-muted">
                                    <input
                                      type="checkbox"
                                      checked={tem(extra.id)}
                                      disabled={form.bloqueado}
                                      onChange={(e) => marcar(extra.id, e.target.checked, linha)}
                                    />
                                    {extra.nome}
                                  </label>
                                </td>
                              </tr>
                            ))}
                          </Fragment>
                        );
                      })}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-line pt-4">
              <Button type="button" disabled={!podeSalvar || form.nome.trim().length < 2} onClick={onSalvar}>
                Salvar
              </Button>
              {form.id && acesso.pode("perfis_criar") ? (
                <Button
                  variant="quiet"
                  type="button"
                  onClick={() =>
                    setForm({
                      ...form,
                      id: "",
                      nome: `${form.nome} (cópia)`.slice(0, 40),
                      padrao: false,
                      bloqueado: false,
                    })
                  }
                >
                  Duplicar
                </Button>
              ) : null}
              {form.id && !form.padrao && acesso.pode("perfis_excluir") ? (
                <Button variant="danger" type="button" onClick={onExcluir}>
                  Excluir
                </Button>
              ) : null}
              <Button variant="ghost" type="button" onClick={() => setForm(null)}>
                Fechar
              </Button>
              {form.id && acesso.superadmin ? (
                <div className="ml-auto w-60">
                  <Field label="Tempo de sessão deste perfil">
                    <SelectInput
                      value={form.sessaoMinutos === null ? "" : String(form.sessaoMinutos)}
                      onChange={(e) => {
                        setForm({
                          ...form,
                          sessaoMinutos: e.target.value === "" ? null : Number(e.target.value),
                        });
                        void onSessao("grupo", form.id, e.target.value);
                      }}
                    >
                      <option value="">Usar o do sistema</option>
                      {OPCOES_SESSAO.map(([valor, nome]) => (
                        <option key={valor} value={valor}>
                          {nome}
                        </option>
                      ))}
                    </SelectInput>
                  </Field>
                </div>
              ) : null}
            </div>
          </Card>
        ) : (
          <Card>
            <p className="text-sm text-muted">Escolha um perfil na lista para ver ou editar as permissões.</p>
          </Card>
        )}
      </div>

      {acesso.superadmin ? (
        <Card>
          <p className="font-semibold">Tempo de sessão do sistema</p>
          <p className="mt-1 text-sm text-muted">
            Desconecta depois desse tempo parado. Vale o do usuário; se não tiver, o dos perfis dele (o mais
            folgado); se não tiver, este. Hoje: {nomeTempoSessao(sessaoSistema)}.
          </p>
          <div className="mt-3 w-64">
            <SelectInput
              value={String(sessaoSistema)}
              onChange={(e) => void onSessao("sistema", "", e.target.value)}
            >
              {OPCOES_SESSAO.map(([valor, nome]) => (
                <option key={valor} value={valor}>
                  {nome}
                </option>
              ))}
            </SelectInput>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
