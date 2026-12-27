import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button, Card, Field, TextInput } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import { caixaAlta } from "@/lib/mascaras";
import { usePermissoes } from "@/lib/use-permissoes";
import { deleteGrupoUsuario, listGruposUsuarios, saveGrupoUsuario } from "@/lib/vendas.functions";

export const Route = createFileRoute("/_app/grupos-usuarios")({ component: GruposUsuariosPage });

// rev.63: Grupos de Usuários (tl_grupos_usuarios) — setores (Comercial, Financeiro, TI...) só para
// auditoria e filtros de relatório. Não dão permissão: quem libera telas são os Perfis de Acesso.

const vazio = { id: "", nome: "", descricao: "", ativo: true };

export function GruposUsuariosPage() {
  const acesso = usePermissoes();
  const [grupos, setGrupos] = useState([]);
  const [form, setForm] = useState(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");

  async function carregar() {
    try {
      setGrupos(await listGruposUsuarios());
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível carregar os grupos.");
    }
  }
  useEffect(() => {
    void carregar();
  }, []);
  async function acao(msg, fn, ok) {
    setErro("");
    setAviso("");
    try {
      await comCarregando(msg, fn);
      setAviso(ok);
      setForm(null);
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível concluir.");
    }
  }
  const podeSalvar = form && acesso.pode(form.id ? "grupos_usuarios_editar" : "grupos_usuarios_criar");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight">Grupos de Usuários</h1>
          <p className="text-sm text-muted">
            Setores da empresa, usados na auditoria e nos filtros dos relatórios. Não dão acesso a telas: isso
            é feito pelos Perfis de Acesso.
          </p>
        </div>
        {acesso.pode("grupos_usuarios_criar") ? (
          <Button type="button" onClick={() => setForm({ ...vazio })}>
            Novo grupo
          </Button>
        ) : null}
      </div>
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="text-sm text-[#00a8ff]">{aviso}</p> : null}

      {form ? (
        <Card>
          <div className="grid gap-3 sm:grid-cols-[1fr_2fr_auto]">
            <Field label="Nome">
              <TextInput
                value={form.nome}
                maxLength={40}
                onChange={(e) => setForm({ ...form, nome: caixaAlta(e.target.value) })}
              />
            </Field>
            <Field label="Descrição">
              <TextInput
                value={form.descricao}
                maxLength={160}
                onChange={(e) => setForm({ ...form, descricao: e.target.value })}
              />
            </Field>
            <label className="flex items-center gap-2 pt-6 text-sm">
              <input
                type="checkbox"
                checked={form.ativo}
                onChange={(e) => setForm({ ...form, ativo: e.target.checked })}
              />
              Ativo
            </label>
          </div>
          <div className="mt-3 flex gap-2">
            <Button
              type="button"
              disabled={!podeSalvar || form.nome.trim().length < 2}
              onClick={() =>
                acao("Salvando...", () => saveGrupoUsuario({ data: form }), `Grupo ${form.nome} salvo.`)
              }
            >
              Salvar
            </Button>
            <Button variant="ghost" type="button" onClick={() => setForm(null)}>
              Cancelar
            </Button>
          </div>
        </Card>
      ) : null}

      <Card>
        {grupos.length === 0 ? <p className="text-sm text-muted">Nenhum grupo cadastrado.</p> : null}
        {grupos.length ? (
          <table className="w-full text-left text-sm">
            <thead className="text-xs font-semibold tracking-wide text-muted uppercase">
              <tr>
                <th className="py-2 pr-3">Grupo</th>
                <th className="py-2 pr-3">Descrição</th>
                <th className="py-2 pr-3 text-right">Usuários</th>
                <th className="py-2 pr-3">Situação</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {grupos.map((g) => (
                <tr key={g.id} className="border-t border-line">
                  <td className="py-2 pr-3 font-semibold">{g.nome}</td>
                  <td className="py-2 pr-3 text-muted">{g.descricao}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{g.usuarios}</td>
                  <td className="py-2 pr-3">
                    {g.ativo ? "Ativo" : <span className="text-muted">Inativo</span>}
                  </td>
                  <td className="py-2 text-right whitespace-nowrap">
                    {acesso.pode("grupos_usuarios_editar") ? (
                      <Button
                        variant="ghost"
                        type="button"
                        className="h-9 px-2"
                        onClick={() => setForm({ ...g })}
                      >
                        Editar
                      </Button>
                    ) : null}
                    {acesso.pode("grupos_usuarios_excluir") ? (
                      <Button
                        variant="ghost"
                        type="button"
                        className="h-9 px-2 text-danger!"
                        onClick={() => {
                          if (confirm(`Excluir o grupo ${g.nome}?`))
                            void acao(
                              "Excluindo...",
                              () => deleteGrupoUsuario({ data: g.id }),
                              `Grupo ${g.nome} excluído.`,
                            );
                        }}
                      >
                        Excluir
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </Card>
    </div>
  );
}
