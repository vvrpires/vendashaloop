import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Button, Card, Field, SelectInput } from "@/components/ui";
import { ACOES, MATRIZ } from "@/lib/permissoes";
import { relatorioTi } from "@/lib/vendas.functions";

export const Route = createFileRoute("/_app/relatorios-ti")({ component: RelatoriosTiPage });

// rev.65: Gestão de TI › Relatórios de TI (tl_rel_ti): usuários, grupos, perfis, matriz de permissões
// por tela (tl_) e estoques vinculados. Filtros por usuário, grupo, perfil e estoque; imprimir e exportar.

type Dados = Awaited<ReturnType<typeof relatorioTi>>;
const SIGLA = { ver: "V", criar: "C", editar: "E", excluir: "X" };
const PAPEL = { superadmin: "Administrador do sistema", admin: "Administrador", vendedor: "Usuário" };

function csv(linhas: (string | number)[][]) {
  return linhas.map((l) => l.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";")).join("\r\n");
}
function baixar(nome: string, conteudo: string) {
  const url = URL.createObjectURL(new Blob(["\ufeff" + conteudo], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function RelatoriosTiPage() {
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");
  const [usuario, setUsuario] = useState("");
  const [grupo, setGrupo] = useState("");
  const [perfil, setPerfil] = useState("");
  const [estoque, setEstoque] = useState("");
  const [secao, setSecao] = useState("todos");

  useEffect(() => {
    relatorioTi()
      .then(setDados)
      .catch((err) => setErro(err instanceof Error ? err.message : "Não foi possível gerar o relatório."));
  }, []);

  const f = useMemo(() => {
    if (!dados) return null;
    const nomePerfil = new Map(dados.perfis.map((p) => [p.id, p.nome]));
    const nomeEstoque = new Map(dados.estoques.map((e) => [e.id, e.nome]));
    const usuarios = dados.usuarios.filter(
      (u) =>
        (!usuario || u.id === usuario) &&
        (!grupo || String(u.grupoId ?? "") === grupo) &&
        (!perfil || u.perfis.includes(Number(perfil))) &&
        (!estoque || u.estoques.some((e) => String(e.id) === estoque)),
    );
    const filtrando = Boolean(usuario || grupo || perfil || estoque);
    const idsPerfis = new Set(usuarios.flatMap((u) => u.perfis));
    const perfis = dados.perfis.filter((p) =>
      perfil ? String(p.id) === perfil : filtrando ? idsPerfis.has(p.id) : true,
    );
    const idsGrupos = new Set(usuarios.map((u) => u.grupoId));
    const grupos = dados.grupos.filter((g) =>
      grupo ? String(g.id) === grupo : filtrando ? idsGrupos.has(g.id) : true,
    );
    const idsEstoques = new Set(usuarios.flatMap((u) => u.estoques.map((e) => e.id)));
    const estoques = dados.estoques.filter((e) =>
      estoque ? String(e.id) === estoque : filtrando ? idsEstoques.has(e.id) : true,
    );
    return { usuarios, perfis, grupos, estoques, nomePerfil, nomeEstoque };
  }, [dados, usuario, grupo, perfil, estoque]);

  function exportar() {
    if (!f || !dados) return;
    const linhas: (string | number)[][] = [];
    linhas.push(["USUÁRIOS"]);
    linhas.push(["Nome", "Usuário", "Papel", "Situação", "Grupo", "Perfis", "Estoques"]);
    f.usuarios.forEach((u) =>
      linhas.push([
        u.nome,
        u.usuario,
        PAPEL[u.papel] || u.papel,
        u.ativo ? "Ativo" : "Inativo",
        u.grupo,
        u.perfis.map((id) => f.nomePerfil.get(id)).join(", "),
        u.estoques
          .map(
            (e) =>
              `${f.nomeEstoque.get(e.id)} (${e.movimentar ? "movimenta" : "visualiza"}${e.padrao ? ", padrão" : ""})`,
          )
          .join(", "),
      ]),
    );
    linhas.push([]);
    linhas.push(["MATRIZ DE PERMISSÕES"]);
    linhas.push(["Perfil", "Tela", "Código", ...ACOES.map((a) => a.nome), "Ações próprias"]);
    f.perfis.forEach((p) =>
      MATRIZ.forEach((m) => {
        const marcas = ACOES.map((a) =>
          m.acoes[a.id] ? (p.permissoes.includes(m.acoes[a.id]!) ? "Sim" : "Não") : "—",
        );
        const extras = (m.extras ?? []).filter((x) => p.permissoes.includes(x.id)).map((x) => x.nome);
        if (marcas.includes("Sim") || extras.length)
          linhas.push([p.nome, m.nome, m.tela, ...marcas, extras.join(", ")]);
      }),
    );
    linhas.push([]);
    linhas.push(["ESTOQUES VINCULADOS"]);
    linhas.push(["Local", "Usuário", "Visualizar", "Movimentar", "Padrão"]);
    f.estoques.forEach((e) =>
      f.usuarios.forEach((u) => {
        const v = u.estoques.find((x) => x.id === e.id);
        if (v)
          linhas.push([
            e.nome,
            u.nome,
            v.visualizar ? "Sim" : "Não",
            v.movimentar ? "Sim" : "Não",
            v.padrao ? "Sim" : "Não",
          ]);
      }),
    );
    baixar(`relatorio-ti-${new Date().toISOString().slice(0, 10)}.csv`, csv(linhas));
  }

  const mostra = (s: string) => secao === "todos" || secao === s;
  const th = "border-b border-line py-1.5 pr-3 text-left font-semibold";
  const td = "border-b border-line py-1.5 pr-3 align-top";

  return (
    <div className="space-y-4">
      <div className="no-print">
        <h1 className="font-display text-3xl font-medium tracking-tight">Relatórios de TI</h1>
        <p className="text-sm text-muted">
          Usuários, grupos, perfis, permissões por tela e estoques vinculados.
        </p>
      </div>
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {dados ? (
        <Card className="no-print">
          <div className="grid gap-3 md:grid-cols-5 md:items-end">
            <Field label="Usuário">
              <SelectInput
                aria-label="Filtro usuário"
                value={usuario}
                onChange={(e) => setUsuario(e.target.value)}
              >
                <option value="">Todos</option>
                {dados.usuarios.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.nome}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Grupo">
              <SelectInput aria-label="Filtro grupo" value={grupo} onChange={(e) => setGrupo(e.target.value)}>
                <option value="">Todos</option>
                {dados.grupos.map((g) => (
                  <option key={g.id} value={String(g.id)}>
                    {g.nome}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Perfil">
              <SelectInput
                aria-label="Filtro perfil"
                value={perfil}
                onChange={(e) => setPerfil(e.target.value)}
              >
                <option value="">Todos</option>
                {dados.perfis.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.nome}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Estoque">
              <SelectInput
                aria-label="Filtro estoque"
                value={estoque}
                onChange={(e) => setEstoque(e.target.value)}
              >
                <option value="">Todos</option>
                {dados.estoques.map((e) => (
                  <option key={e.id} value={String(e.id)}>
                    {e.nome}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Relatório">
              <SelectInput aria-label="Seção" value={secao} onChange={(e) => setSecao(e.target.value)}>
                <option value="todos">Completo</option>
                <option value="usuarios">Usuários</option>
                <option value="grupos">Grupos</option>
                <option value="perfis">Perfis</option>
                <option value="matriz">Matriz de permissões</option>
                <option value="estoques">Estoques vinculados</option>
              </SelectInput>
            </Field>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" onClick={() => window.print()}>
              Imprimir
            </Button>
            <Button variant="ghost" type="button" onClick={exportar}>
              Exportar (CSV)
            </Button>
            <Button
              variant="ghost"
              type="button"
              onClick={() => {
                setUsuario("");
                setGrupo("");
                setPerfil("");
                setEstoque("");
              }}
            >
              Limpar filtros
            </Button>
          </div>
        </Card>
      ) : null}

      {f ? (
        <div className="space-y-4 text-sm">
          <p className="print-only text-base font-semibold">
            Relatório de TI — {new Date(dados!.geradoEm).toLocaleString("pt-BR")}
          </p>
          {mostra("usuarios") ? (
            <Card>
              <h2 className="mb-2 text-lg font-semibold">Usuários ({f.usuarios.length})</h2>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className={th}>Nome</th>
                      <th className={th}>Usuário</th>
                      <th className={th}>Papel</th>
                      <th className={th}>Situação</th>
                      <th className={th}>Grupo</th>
                      <th className={th}>Perfis</th>
                      <th className={th}>Estoques</th>
                    </tr>
                  </thead>
                  <tbody>
                    {f.usuarios.map((u) => (
                      <tr key={u.id}>
                        <td className={td}>{u.nome}</td>
                        <td className={td}>{u.usuario}</td>
                        <td className={td}>{PAPEL[u.papel] || u.papel}</td>
                        <td className={td}>{u.ativo ? "Ativo" : "Inativo"}</td>
                        <td className={td}>{u.grupo || "—"}</td>
                        <td className={td}>{u.perfis.map((id) => f.nomePerfil.get(id)).join(", ") || "—"}</td>
                        <td className={td}>
                          {u.estoques.length
                            ? u.estoques
                                .map(
                                  (e) =>
                                    `${f.nomeEstoque.get(e.id)}${e.padrao ? " (padrão)" : ""}${e.movimentar ? "" : " — só vê"}`,
                                )
                                .join(", ")
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : null}
          {mostra("grupos") ? (
            <Card>
              <h2 className="mb-2 text-lg font-semibold">Grupos de usuários ({f.grupos.length})</h2>
              <table className="w-full">
                <thead>
                  <tr>
                    <th className={th}>Grupo</th>
                    <th className={th}>Usuários</th>
                  </tr>
                </thead>
                <tbody>
                  {f.grupos.map((g) => {
                    const membros = f.usuarios.filter((u) => u.grupoId === g.id);
                    return (
                      <tr key={g.id}>
                        <td className={td}>{g.nome}</td>
                        <td className={td}>{membros.map((u) => u.nome).join(", ") || "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          ) : null}
          {mostra("perfis") ? (
            <Card>
              <h2 className="mb-2 text-lg font-semibold">Perfis de acesso ({f.perfis.length})</h2>
              <table className="w-full">
                <thead>
                  <tr>
                    <th className={th}>Perfil</th>
                    <th className={th}>Descrição</th>
                    <th className={th}>Telas</th>
                    <th className={th}>Usuários</th>
                  </tr>
                </thead>
                <tbody>
                  {f.perfis.map((p) => (
                    <tr key={p.id}>
                      <td className={td}>
                        {p.nome}
                        {p.padrao ? <span className="text-muted"> (padrão)</span> : null}
                      </td>
                      <td className={td}>{p.descricao || "—"}</td>
                      <td className={td}>
                        {MATRIZ.filter((m) => m.acoes.ver && p.permissoes.includes(m.acoes.ver)).length}
                      </td>
                      <td className={td}>
                        {f.usuarios
                          .filter((u) => u.perfis.includes(p.id))
                          .map((u) => u.nome)
                          .join(", ") || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : null}
          {mostra("matriz") ? (
            <Card>
              <h2 className="mb-2 text-lg font-semibold">Matriz de permissões por tela</h2>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className={th}>Tela</th>
                      <th className={th}>Código</th>
                      {f.perfis.map((p) => (
                        <th key={p.id} className={th}>
                          {p.nome}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {MATRIZ.map((m) => (
                      <tr key={m.tela}>
                        <td className={td}>
                          {m.nome}
                          <span className="block text-xs text-muted">{m.modulo}</span>
                        </td>
                        <td className={`${td} font-mono text-xs`}>{m.tela}</td>
                        {f.perfis.map((p) => {
                          const letras = ACOES.filter(
                            (a) => m.acoes[a.id] && p.permissoes.includes(m.acoes[a.id]!),
                          )
                            .map((a) => SIGLA[a.id])
                            .join(" ");
                          const extras = (m.extras ?? []).filter((x) => p.permissoes.includes(x.id)).length;
                          return (
                            <td
                              key={p.id}
                              className={td}
                              title={(m.extras ?? [])
                                .filter((x) => p.permissoes.includes(x.id))
                                .map((x) => x.nome)
                                .join("\n")}
                            >
                              {letras || "—"}
                              {extras ? <span className="text-muted"> +{extras}</span> : null}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-muted">
                V = visualizar, C = criar, E = editar, X = excluir; +N = ações próprias da tela (passe o mouse
                para ver).
              </p>
            </Card>
          ) : null}
          {mostra("estoques") ? (
            <Card>
              <h2 className="mb-2 text-lg font-semibold">Estoques vinculados</h2>
              <table className="w-full">
                <thead>
                  <tr>
                    <th className={th}>Local</th>
                    <th className={th}>Usuário</th>
                    <th className={th}>Visualizar</th>
                    <th className={th}>Movimentar</th>
                    <th className={th}>Padrão</th>
                  </tr>
                </thead>
                <tbody>
                  {f.estoques.flatMap((e) => {
                    const vinc = f.usuarios
                      .map((u) => ({ u, v: u.estoques.find((x) => x.id === e.id) }))
                      .filter((x) => x.v);
                    if (!vinc.length)
                      return [
                        <tr key={`${e.id}-0`}>
                          <td className={td}>{e.nome}</td>
                          <td className={td} colSpan={4}>
                            Nenhum usuário vinculado
                          </td>
                        </tr>,
                      ];
                    return vinc.map(({ u, v }) => (
                      <tr key={`${e.id}-${u.id}`}>
                        <td className={td}>{e.nome}</td>
                        <td className={td}>{u.nome}</td>
                        <td className={td}>{v!.visualizar ? "Sim" : "Não"}</td>
                        <td className={td}>{v!.movimentar ? "Sim" : "Não"}</td>
                        <td className={td}>{v!.padrao ? "Sim" : "—"}</td>
                      </tr>
                    ));
                  })}
                </tbody>
              </table>
            </Card>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
