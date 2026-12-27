import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button, Card, Field, SelectInput, TextInput } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import { caixaAlta } from "@/lib/mascaras";
import { copiarUsuario, listEquipe, listPerfis } from "@/lib/vendas.functions";

export const Route = createFileRoute("/_app/copia-usuarios")({ component: CopiaUsuariosPage });

// rev.63: Cópia de Usuários (tl_copia_usuarios) — copia perfis, grupo e tempo de sessão de um usuário
// para um usuário novo ou para outro que já existe (mesclando ou substituindo o que ele tem).

export function CopiaUsuariosPage() {
  const [usuarios, setUsuarios] = useState([]);
  const [perfis, setPerfis] = useState([]);
  const [origemId, setOrigemId] = useState("");
  const [tipo, setTipo] = useState("novo");
  const [destinoId, setDestinoId] = useState("");
  const [novo, setNovo] = useState({ name: "", username: "", password: "", trocarSenha: true });
  const [modo, setModo] = useState("");
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");

  async function carregar() {
    const [lista, listaPerfis] = await Promise.all([listEquipe(), listPerfis()]);
    setUsuarios(lista.filter((u) => u.role !== "superadmin"));
    setPerfis(listaPerfis);
  }
  useEffect(() => {
    carregar().catch((err) => setErro(err instanceof Error ? err.message : "Acesso restrito."));
  }, []);
  const nomePerfis = (ids) =>
    ids
      .map((id) => perfis.find((p) => p.id === id)?.nome)
      .filter(Boolean)
      .join(", ") || "nenhum perfil";
  const origem = usuarios.find((u) => u.userId === origemId);
  const destino = usuarios.find((u) => u.userId === destinoId);
  // destino já existente com perfis: precisa decidir entre mesclar e substituir
  const precisaEscolher =
    tipo === "existente" && destino && (destino.perfis.length > 0 || destino.grupoUsuarioId);
  const resultado =
    origem && destino && modo === "mesclar"
      ? [...new Set([...destino.perfis, ...origem.perfis])]
      : (origem?.perfis ?? []);

  async function onCopiar(event) {
    event.preventDefault();
    setErro("");
    setAviso("");
    try {
      const r = await comCarregando("Copiando usuário...", () =>
        copiarUsuario({
          data: {
            origemId,
            modo: modo || "substituir",
            destino: tipo === "novo" ? { tipo, ...novo } : { tipo, userId: destinoId },
          },
        }),
      );
      const alvo = tipo === "novo" ? novo.username : destino?.username;
      setAviso(
        `Cópia feita: ${alvo} ficou com ${r.perfis} perfil(is), o grupo e o tempo de sessão de ${origem?.username}.`,
      );
      setNovo({ name: "", username: "", password: "", trocarSenha: true });
      setDestinoId("");
      setModo("");
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível copiar.");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-medium tracking-tight">Cópia de Usuários</h1>
        <p className="text-sm text-muted">
          Copia os perfis de acesso, o grupo e o tempo de sessão de um usuário para um usuário novo ou já
          existente.
        </p>
      </div>
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="text-sm text-[#00a8ff]">{aviso}</p> : null}

      <form className="grid gap-4 lg:grid-cols-2" onSubmit={onCopiar}>
        <Card>
          <p className="font-semibold">1. Usuário de origem</p>
          <div className="mt-3">
            <Field label="Copiar de">
              <SelectInput value={origemId} onChange={(e) => setOrigemId(e.target.value)} required>
                <option value="">Escolha…</option>
                {usuarios.map((u) => (
                  <option key={u.userId} value={u.userId}>
                    {u.name} ({u.username})
                  </option>
                ))}
              </SelectInput>
            </Field>
          </div>
          {origem ? (
            <dl className="mt-3 grid gap-2 text-sm">
              <div>
                <dt className="text-xs font-semibold tracking-wide text-muted uppercase">Perfis</dt>
                <dd>{nomePerfis(origem.perfis)}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold tracking-wide text-muted uppercase">Grupo</dt>
                <dd>{origem.grupoUsuarioNome || "sem grupo"}</dd>
              </div>
            </dl>
          ) : null}
        </Card>

        <Card>
          <p className="font-semibold">2. Para quem</p>
          <div className="mt-3 flex gap-2">
            {[
              ["novo", "Um usuário novo"],
              ["existente", "Um usuário que já existe"],
            ].map(([id, nome]) => (
              <Button
                key={id}
                type="button"
                variant={tipo === id ? "primary" : "quiet"}
                onClick={() => {
                  setTipo(id);
                  setModo("");
                }}
              >
                {nome}
              </Button>
            ))}
          </div>
          {tipo === "novo" ? (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label="Nome">
                <TextInput
                  required
                  value={novo.name}
                  onChange={(e) => setNovo({ ...novo, name: caixaAlta(e.target.value) })}
                />
              </Field>
              <Field label="Usuário">
                <TextInput
                  required
                  minLength={3}
                  value={novo.username}
                  onChange={(e) => setNovo({ ...novo, username: e.target.value })}
                />
              </Field>
              <Field label="Senha inicial">
                <TextInput
                  required
                  type="password"
                  minLength={8}
                  autoComplete="new-password"
                  value={novo.password}
                  onChange={(e) => setNovo({ ...novo, password: e.target.value })}
                />
              </Field>
              <label className="flex items-center gap-2 pt-6 text-sm">
                <input
                  type="checkbox"
                  checked={novo.trocarSenha}
                  onChange={(e) => setNovo({ ...novo, trocarSenha: e.target.checked })}
                />
                Pedir nova senha no primeiro acesso
              </label>
            </div>
          ) : (
            <div className="mt-3 grid gap-3">
              <Field label="Copiar para">
                <SelectInput
                  value={destinoId}
                  required
                  onChange={(e) => {
                    setDestinoId(e.target.value);
                    setModo("");
                  }}
                >
                  <option value="">Escolha…</option>
                  {usuarios
                    .filter((u) => u.userId !== origemId)
                    .map((u) => (
                      <option key={u.userId} value={u.userId}>
                        {u.name} ({u.username})
                      </option>
                    ))}
                </SelectInput>
              </Field>
              {destino ? (
                <p className="text-sm text-muted">
                  Hoje: {nomePerfis(destino.perfis)} · grupo {destino.grupoUsuarioNome || "nenhum"}
                </p>
              ) : null}
              {precisaEscolher ? (
                <div className="grid gap-2 rounded-lg border border-[#f5a524]/60 bg-[#f5a524]/5 p-3 text-sm">
                  <p className="font-semibold">
                    Deseja manter as permissões antigas (mesclar) ou substituir pelas do usuário de origem?
                  </p>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="modo"
                      checked={modo === "mesclar"}
                      onChange={() => setModo("mesclar")}
                    />
                    Mesclar: mantém o que {destino.username} já tem e soma os perfis de origem
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="modo"
                      checked={modo === "substituir"}
                      onChange={() => setModo("substituir")}
                    />
                    Substituir: {destino.username} fica igual ao usuário de origem
                  </label>
                </div>
              ) : null}
            </div>
          )}
          {origem && (tipo === "novo" || (destino && (!precisaEscolher || modo))) ? (
            <p className="mt-3 text-sm">
              Resultado: <b>{nomePerfis(resultado)}</b>
            </p>
          ) : null}
          <Button
            type="submit"
            className="mt-4"
            disabled={!origem || (tipo === "existente" && (!destino || (precisaEscolher && !modo)))}
          >
            Copiar
          </Button>
        </Card>
      </form>
    </div>
  );
}
