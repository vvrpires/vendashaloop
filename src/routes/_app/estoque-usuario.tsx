import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button, Card, Field, SelectInput } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import { usePermissoes } from "@/lib/use-permissoes";
import { getEstoqueUsuario, listEquipe, saveEstoqueUsuario } from "@/lib/vendas.functions";

export const Route = createFileRoute("/_app/estoque-usuario")({ component: EstoqueUsuarioPage });

// rev.64: Estoque por Usuário (tl_estoque_usuario) — quais locais cada usuário vê e movimenta,
// e o local padrão dele (de onde saem as vendas).

export function EstoqueUsuarioPage() {
  const acesso = usePermissoes();
  const [usuarios, setUsuarios] = useState([]);
  const [userId, setUserId] = useState("");
  const [vinculos, setVinculos] = useState([]);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");

  useEffect(() => {
    listEquipe()
      .then((lista) => setUsuarios(lista.filter((u) => u.role !== "superadmin")))
      .catch((err) => setErro(err instanceof Error ? err.message : "Acesso restrito."));
  }, []);
  async function escolher(id) {
    setUserId(id);
    setErro("");
    setAviso("");
    setVinculos(id ? await getEstoqueUsuario({ data: id }) : []);
  }
  function mudar(estoqueId, campo, valor) {
    setVinculos(
      vinculos.map((v) => {
        if (campo === "padrao")
          return {
            ...v,
            padrao: v.estoqueId === estoqueId ? valor : false,
            ...(v.estoqueId === estoqueId && valor ? { visualizar: true } : {}),
          };
        if (v.estoqueId !== estoqueId) return v;
        const novo = { ...v, [campo]: valor };
        if (campo === "movimentar" && valor) novo.visualizar = true;
        if (campo === "visualizar" && !valor) Object.assign(novo, { movimentar: false, padrao: false });
        return novo;
      }),
    );
  }
  async function onSalvar() {
    setErro("");
    setAviso("");
    try {
      await comCarregando("Salvando...", () => saveEstoqueUsuario({ data: { userId, vinculos } }));
      const u = usuarios.find((x) => x.userId === userId);
      setAviso(`Locais de ${u?.username ?? "usuário"} salvos.`);
      setVinculos(await getEstoqueUsuario({ data: userId }));
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível salvar.");
    }
  }
  const podeEditar = acesso.pode("estoque_usuario_editar");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-medium tracking-tight">Estoque por Usuário</h1>
        <p className="text-sm text-muted">
          Quais locais de estoque cada usuário vê e movimenta. O local padrão é de onde saem as vendas dele;
          com mais de um local, ele escolhe no orçamento.
        </p>
      </div>
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="text-sm text-[#00a8ff]">{aviso}</p> : null}
      <Card>
        <div className="w-80">
          <Field label="Usuário">
            <SelectInput value={userId} onChange={(e) => void escolher(e.target.value)}>
              <option value="">Escolha…</option>
              {usuarios.map((u) => (
                <option key={u.userId} value={u.userId}>
                  {u.name} ({u.username})
                </option>
              ))}
            </SelectInput>
          </Field>
        </div>
        {userId ? (
          <>
            <table className="mt-4 w-full text-left text-sm">
              <thead className="text-xs font-semibold tracking-wide text-muted uppercase">
                <tr>
                  <th className="py-2 pr-3">Local</th>
                  <th className="w-32 py-2 text-center">Visualizar</th>
                  <th className="w-32 py-2 text-center">Movimentar</th>
                  <th className="w-32 py-2 text-center">Padrão</th>
                </tr>
              </thead>
              <tbody>
                {vinculos.map((v) => (
                  <tr key={v.estoqueId} className={`border-t border-line ${v.ativo ? "" : "opacity-50"}`}>
                    <td className="py-2 pr-3">
                      {v.nome}
                      {v.ativo ? null : <span className="ml-2 text-xs text-muted">inativo</span>}
                    </td>
                    {["visualizar", "movimentar"].map((campo) => (
                      <td key={campo} className="py-2 text-center">
                        <input
                          type="checkbox"
                          aria-label={`${v.nome}: ${campo}`}
                          checked={v[campo]}
                          disabled={!podeEditar}
                          onChange={(e) => mudar(v.estoqueId, campo, e.target.checked)}
                        />
                      </td>
                    ))}
                    <td className="py-2 text-center">
                      <input
                        type="radio"
                        name="padrao"
                        aria-label={`${v.nome}: padrão`}
                        checked={v.padrao}
                        disabled={!podeEditar}
                        onChange={() => mudar(v.estoqueId, "padrao", true)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-xs text-muted">
              Movimentar = entrada, saída, ajuste, transferência e entrada de NF-e nesse local (o perfil
              também precisa liberar a ação). Para vender, basta visualizar o local.
            </p>
            {podeEditar ? (
              <Button type="button" className="mt-3" onClick={onSalvar}>
                Salvar
              </Button>
            ) : null}
          </>
        ) : null}
      </Card>
    </div>
  );
}
