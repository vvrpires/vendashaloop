import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button, Card, Field, SelectInput, TextInput } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import { caixaAlta } from "@/lib/mascaras";
import { OPCOES_SESSAO } from "@/lib/tempo-sessao";
import { usePermissoes } from "@/lib/use-permissoes";
import {
  createVendedor,
  deleteUsuario,
  listEquipe,
  listGruposUsuarios,
  listPerfis,
  redefinirSenha,
  setAtivo,
  setPerfisUsuario,
  setTempoSessao,
} from "@/lib/vendas.functions";

export const Route = createFileRoute("/_app/equipe")({ component: EquipePage });

// rev.63: Usuários (tl_usuarios) — cadastro com um ou mais Perfis de Acesso e um Grupo (auditoria).

const novoVazio = {
  name: "",
  username: "",
  password: "",
  trocarSenha: true,
  senhaExpira: false,
  perfis: [] as string[],
  grupoUsuarioId: "",
};

function ListaPerfis({ perfis, marcados, onChange, desabilitado = false }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-2">
      {perfis.map((p) => (
        <label
          key={p.id}
          className={`flex items-center gap-2 text-sm ${p.bloqueado || desabilitado ? "opacity-50" : ""}`}
          title={p.bloqueado ? "Só o administrador do sistema dá o perfil Administrador" : p.descricao}
        >
          <input
            type="checkbox"
            checked={marcados.includes(p.id)}
            disabled={p.bloqueado || desabilitado}
            onChange={(e) =>
              onChange(e.target.checked ? [...marcados, p.id] : marcados.filter((id) => id !== p.id))
            }
          />
          {p.nome}
        </label>
      ))}
    </div>
  );
}

export function EquipePage() {
  const acesso = usePermissoes();
  const [aba, setAba] = useState("lista");
  const [rows, setRows] = useState([]);
  const [perfis, setPerfis] = useState([]);
  const [grupos, setGrupos] = useState([]);
  const [busca, setBusca] = useState("");
  const [filtroGrupo, setFiltroGrupo] = useState("");
  const [aberto, setAberto] = useState("");
  const [edicao, setEdicao] = useState({ perfis: [], grupoUsuarioId: "" });
  const [novo, setNovo] = useState(novoVazio);
  const [reset, setReset] = useState({ id: "", senha: "", expira: false });
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");

  async function reload() {
    const [equipe, listaPerfis, listaGrupos] = await Promise.all([
      listEquipe(),
      listPerfis(),
      listGruposUsuarios(),
    ]);
    setRows(equipe);
    setPerfis(listaPerfis);
    setGrupos(listaGrupos);
  }
  useEffect(() => {
    reload().catch((err) => setErro(err instanceof Error ? err.message : "Acesso restrito."));
  }, []);
  const falha = (err) => setErro(err instanceof Error ? err.message : "Não foi possível concluir.");
  async function acao(mensagem, fn, ok = "") {
    setErro("");
    setAviso("");
    try {
      await comCarregando(mensagem, fn);
      if (ok) setAviso(ok);
      await reload();
      return true;
    } catch (err) {
      falha(err);
      return false;
    }
  }

  async function onCriar(event) {
    event.preventDefault();
    const feito = await acao(
      "Salvando...",
      () => createVendedor({ data: novo }),
      `Usuário ${novo.username} criado.`,
    );
    if (feito) {
      setNovo(novoVazio);
      setAba("lista");
    }
  }
  function abrir(row) {
    if (aberto === row.userId) return setAberto("");
    setAberto(row.userId);
    setEdicao({ perfis: row.perfis, grupoUsuarioId: row.grupoUsuarioId });
    setReset({ id: "", senha: "", expira: false });
  }

  const termo = busca.trim().toLowerCase();
  const visiveis = rows.filter(
    (row) =>
      (!termo || `${row.name} ${row.username} ${row.grupoNome}`.toLowerCase().includes(termo)) &&
      (!filtroGrupo || row.grupoUsuarioId === filtroGrupo),
  );
  const gruposAtivos = grupos.filter((g) => g.ativo);
  const podeEditar = acesso.pode("usuarios_editar");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-medium tracking-tight">Usuários</h1>
        <p className="text-sm text-muted">
          Cada usuário tem um ou mais perfis de acesso (as permissões se somam) e um grupo, usado em auditoria
          e filtros.
        </p>
      </div>
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="text-sm text-[#00a8ff]">{aviso}</p> : null}
      <div className="flex flex-wrap gap-2">
        {[["lista", "Usuários"], ...(acesso.pode("usuarios_criar") ? [["novo", "Novo usuário"]] : [])].map(
          ([id, label]) => (
            <button
              key={id}
              type="button"
              className={`rounded px-3 py-2 text-sm font-semibold ${aba === id ? "bg-accent text-accent-fg" : "text-muted hover:text-ink"}`}
              onClick={() => setAba(id)}
            >
              {label}
            </button>
          ),
        )}
      </div>

      {aba === "novo" ? (
        <Card>
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={onCriar}>
            <Field label="Nome">
              <TextInput
                value={novo.name}
                onChange={(e) => setNovo({ ...novo, name: caixaAlta(e.target.value) })}
                required
                autoComplete="off"
              />
            </Field>
            <Field label="Usuário">
              <TextInput
                value={novo.username}
                onChange={(e) => setNovo({ ...novo, username: e.target.value })}
                required
                minLength={3}
                autoComplete="off"
              />
            </Field>
            <Field label="Senha inicial">
              <TextInput
                type="password"
                value={novo.password}
                onChange={(e) => setNovo({ ...novo, password: e.target.value })}
                minLength={8}
                required
                autoComplete="new-password"
              />
            </Field>
            <Field label="Grupo (auditoria)">
              <SelectInput
                value={novo.grupoUsuarioId}
                onChange={(e) => setNovo({ ...novo, grupoUsuarioId: e.target.value })}
              >
                <option value="">Sem grupo</option>
                {gruposAtivos.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.nome}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <div className="sm:col-span-2">
              <p className="mb-2 text-sm text-muted">Perfis de acesso</p>
              <ListaPerfis
                perfis={perfis}
                marcados={novo.perfis}
                onChange={(lista) => setNovo({ ...novo, perfis: lista })}
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={novo.trocarSenha}
                onChange={(e) => setNovo({ ...novo, trocarSenha: e.target.checked })}
              />
              Pedir nova senha no primeiro acesso
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={novo.senhaExpira}
                onChange={(e) => setNovo({ ...novo, senhaExpira: e.target.checked })}
              />
              Senha expira em 30 dias
            </label>
            <div>
              <Button type="submit">Cadastrar usuário</Button>
            </div>
          </form>
        </Card>
      ) : null}

      {aba === "lista" ? (
        <Card>
          <div className="grid gap-3 sm:grid-cols-[1fr_240px]">
            <TextInput
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar por nome, usuário ou perfil"
            />
            <SelectInput
              value={filtroGrupo}
              onChange={(e) => setFiltroGrupo(e.target.value)}
              aria-label="Grupo"
            >
              <option value="">Todos os grupos</option>
              {grupos.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.nome}
                </option>
              ))}
            </SelectInput>
          </div>
          {visiveis.length === 0 ? <p className="mt-4 text-sm text-muted">Nenhum usuário.</p> : null}
          <ul className="mt-2 divide-y divide-line">
            {visiveis.map((row) => {
              const abertoAgora = aberto === row.userId;
              const intocavel = row.role === "superadmin" || (row.role === "admin" && !acesso.superadmin);
              return (
                <li key={row.userId} className="py-3">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="font-semibold">
                        {row.name}
                        {row.ativo ? null : (
                          <span className="ml-2 text-xs font-semibold text-muted">Inativo</span>
                        )}
                      </p>
                      <p className="text-sm text-muted">
                        {row.username} ·{" "}
                        {row.role === "superadmin"
                          ? "Administrador do sistema"
                          : row.grupoNome || "sem perfil"}
                        {row.grupoUsuarioNome ? ` · Grupo ${row.grupoUsuarioNome}` : ""}
                      </p>
                    </div>
                    <Button variant="quiet" type="button" onClick={() => abrir(row)}>
                      {abertoAgora ? "Fechar" : "Abrir"}
                    </Button>
                  </div>
                  {abertoAgora ? (
                    <div className="mt-4 grid gap-4 border-t border-line pt-4">
                      {row.role === "superadmin" ? (
                        <p className="text-sm text-muted">
                          O administrador do sistema pode tudo e não usa perfis.
                        </p>
                      ) : (
                        <>
                          <div>
                            <p className="mb-2 text-sm text-muted">Perfis de acesso</p>
                            <ListaPerfis
                              perfis={perfis}
                              marcados={edicao.perfis}
                              desabilitado={intocavel || !podeEditar}
                              onChange={(lista) => setEdicao({ ...edicao, perfis: lista })}
                            />
                          </div>
                          <div className="flex flex-wrap items-end gap-3">
                            <div className="w-56">
                              <Field label="Grupo (auditoria)">
                                <SelectInput
                                  value={edicao.grupoUsuarioId}
                                  disabled={intocavel || !podeEditar}
                                  onChange={(e) => setEdicao({ ...edicao, grupoUsuarioId: e.target.value })}
                                >
                                  <option value="">Sem grupo</option>
                                  {grupos.map((g) => (
                                    <option key={g.id} value={g.id}>
                                      {g.nome}
                                    </option>
                                  ))}
                                </SelectInput>
                              </Field>
                            </div>
                            {podeEditar && !intocavel ? (
                              <Button
                                type="button"
                                onClick={() =>
                                  acao(
                                    "Salvando...",
                                    () => setPerfisUsuario({ data: { userId: row.userId, ...edicao } }),
                                    `Perfis de ${row.username} salvos.`,
                                  )
                                }
                              >
                                Salvar perfis e grupo
                              </Button>
                            ) : null}
                          </div>
                        </>
                      )}
                      {podeEditar && !intocavel ? (
                        <div className="flex flex-wrap items-end gap-2 border-t border-line pt-4">
                          {acesso.superadmin ? (
                            <div className="w-56">
                              <Field label="Tempo de sessão">
                                <SelectInput
                                  value={row.sessaoMinutos === null ? "" : String(row.sessaoMinutos)}
                                  onChange={(e) =>
                                    acao("Salvando...", () =>
                                      setTempoSessao({
                                        data: {
                                          alvo: "usuario",
                                          id: row.userId,
                                          minutos: e.target.value === "" ? null : Number(e.target.value),
                                        },
                                      }),
                                    )
                                  }
                                >
                                  <option value="">Usar o dos perfis</option>
                                  {OPCOES_SESSAO.map(([valor, nome]) => (
                                    <option key={valor} value={valor}>
                                      {nome}
                                    </option>
                                  ))}
                                </SelectInput>
                              </Field>
                            </div>
                          ) : null}
                          <Button
                            variant="quiet"
                            type="button"
                            onClick={() =>
                              acao("Salvando...", () =>
                                setAtivo({ data: { userId: row.userId, ativo: !row.ativo } }),
                              )
                            }
                          >
                            {row.ativo ? "Inativar" : "Reativar"}
                          </Button>
                          <Button
                            variant="quiet"
                            type="button"
                            onClick={() =>
                              setReset({
                                id: reset.id === row.userId ? "" : row.userId,
                                senha: "",
                                expira: false,
                              })
                            }
                          >
                            Redefinir senha
                          </Button>
                          <Button
                            variant="danger"
                            type="button"
                            onClick={() => {
                              if (confirm(`Excluir o usuário ${row.username}?`))
                                void acao("Excluindo...", () => deleteUsuario({ data: row.userId }));
                            }}
                          >
                            Excluir
                          </Button>
                        </div>
                      ) : null}
                      {reset.id === row.userId ? (
                        <form
                          className="flex flex-col gap-2 sm:flex-row sm:items-center"
                          onSubmit={async (event) => {
                            event.preventDefault();
                            const feito = await acao(
                              "Salvando...",
                              () =>
                                redefinirSenha({
                                  data: {
                                    userId: row.userId,
                                    password: reset.senha,
                                    senhaExpira: reset.expira,
                                  },
                                }),
                              "Senha temporária definida. O usuário troca no próximo acesso.",
                            );
                            if (feito) setReset({ id: "", senha: "", expira: false });
                          }}
                        >
                          <TextInput
                            type="password"
                            minLength={8}
                            required
                            value={reset.senha}
                            onChange={(e) => setReset({ ...reset, senha: e.target.value })}
                            placeholder="Senha temporária"
                          />
                          <label className="flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              checked={reset.expira}
                              onChange={(e) => setReset({ ...reset, expira: e.target.checked })}
                            />
                            Expira em 30 dias
                          </label>
                          <Button type="submit">Salvar senha</Button>
                        </form>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
