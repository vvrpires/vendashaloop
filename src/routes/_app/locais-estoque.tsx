import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button, Card, Field, TextInput } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import { caixaAlta } from "@/lib/mascaras";
import { usePermissoes } from "@/lib/use-permissoes";
import { deleteLocal, listLocais, saveLocal } from "@/lib/vendas.functions";

export const Route = createFileRoute("/_app/locais-estoque")({ component: LocaisEstoquePage });

// rev.64: Locais de Estoque (tl_locais_estoque) — depósitos, lojas, veículos... Cada local tem o próprio saldo.

const vazio = { id: "", nome: "", descricao: "", ativo: true, padrao: false };

export function LocaisEstoquePage() {
  const acesso = usePermissoes();
  const [locais, setLocais] = useState([]);
  const [form, setForm] = useState(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");

  async function carregar() {
    try {
      setLocais(await listLocais());
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível carregar os locais.");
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight">Locais de Estoque</h1>
          <p className="text-sm text-muted">
            Onde os produtos ficam guardados (depósito, loja, veículo...). Cada local tem o próprio saldo.
            Quem vê e movimenta cada local é definido em Gestão de TI › Estoque por Usuário.
          </p>
        </div>
        {acesso.pode("locais_estoque_criar") ? (
          <Button type="button" onClick={() => setForm({ ...vazio })}>
            Novo local
          </Button>
        ) : null}
      </div>
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="text-sm text-[#00a8ff]">{aviso}</p> : null}

      {form ? (
        <Card>
          <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
            <Field label="Nome do local">
              <TextInput
                value={form.nome}
                maxLength={60}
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
          </div>
          <div className="mt-3 flex flex-wrap gap-5 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.ativo}
                onChange={(e) => setForm({ ...form, ativo: e.target.checked })}
              />
              Ativo
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.padrao}
                onChange={(e) => setForm({ ...form, padrao: e.target.checked })}
              />
              Local padrão do sistema (usuários novos entram nele)
            </label>
          </div>
          <div className="mt-4 flex gap-2">
            <Button
              type="button"
              disabled={
                form.nome.trim().length < 2 ||
                !acesso.pode(form.id ? "locais_estoque_editar" : "locais_estoque_criar")
              }
              onClick={() =>
                acao("Salvando...", () => saveLocal({ data: form }), `Local ${form.nome} salvo.`)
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
        <table className="w-full text-left text-sm">
          <thead className="text-xs font-semibold tracking-wide text-muted uppercase">
            <tr>
              <th className="py-2 pr-3">Local</th>
              <th className="py-2 pr-3">Descrição</th>
              <th className="py-2 pr-3 text-right">Produtos com saldo</th>
              <th className="py-2 pr-3 text-right">Usuários</th>
              <th className="py-2 pr-3">Situação</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {locais.map((l) => (
              <tr key={l.id} className="border-t border-line">
                <td className="py-2 pr-3 font-semibold">
                  {l.nome}
                  {l.padrao ? (
                    <span className="ml-2 rounded-full bg-[#22c55e]/15 px-2 py-0.5 text-[10px] font-semibold text-[#22c55e] uppercase">
                      padrão
                    </span>
                  ) : null}
                </td>
                <td className="py-2 pr-3 text-muted">{l.descricao}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{l.produtos}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{l.usuarios}</td>
                <td className="py-2 pr-3">
                  {l.ativo ? "Ativo" : <span className="text-muted">Inativo</span>}
                </td>
                <td className="py-2 text-right whitespace-nowrap">
                  {acesso.pode("locais_estoque_editar") ? (
                    <Button
                      variant="ghost"
                      type="button"
                      className="h-9 px-2"
                      onClick={() => setForm({ ...l })}
                    >
                      Editar
                    </Button>
                  ) : null}
                  {acesso.pode("locais_estoque_excluir") && !l.padrao ? (
                    <Button
                      variant="ghost"
                      type="button"
                      className="h-9 px-2 text-danger!"
                      onClick={() => {
                        if (confirm(`Excluir o local ${l.nome}?`))
                          void acao(
                            "Excluindo...",
                            () => deleteLocal({ data: l.id }),
                            `Local ${l.nome} excluído.`,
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
      </Card>
    </div>
  );
}
