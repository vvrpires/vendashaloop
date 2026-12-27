import { useEffect, useRef, useState } from "react";
import { Button, Card, Field, TextInput } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import {
  analisarBackup,
  gerarBackupBanco,
  getBanco,
  restaurarBackupBanco,
  saveBanco,
  testarBanco,
} from "@/lib/banco.functions";

// rev.59: Configuração › Banco de Dados — modo (Local/Nuvem), backup, restauração e troca para o Supabase.

const MODOS = {
  local: { titulo: "Local", texto: "PostgreSQL neste servidor (acesso pelo IP interno)" },
  nuvem: { titulo: "Nuvem", texto: "Supabase (acesso pelo domínio)" },
  externo: { titulo: "Externo", texto: "PostgreSQL em outro servidor" },
  "": { titulo: "Não configurado", texto: "" },
};
const NOMES = {
  clientes: "Clientes",
  produtos: "Produtos/serviços",
  orcamentos: "Orçamentos",
  notas_fiscais: "Notas fiscais",
  estoque_movimentos: "Movimentos de estoque",
  user: "Usuários",
};
const dataHora = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR") : "");
const num = (n) => Number(n || 0).toLocaleString("pt-BR");

function lerArquivoBase64(file): Promise<string> {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(String(leitor.result ?? "").replace(/^data:[^,]*,/, ""));
    leitor.onerror = () => reject(new Error("Não consegui ler o arquivo."));
    leitor.readAsDataURL(file);
  });
}
function baixarBase64(nome, base64) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/gzip" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function Info({ rotulo, valor }) {
  return (
    <div>
      <p className="text-xs font-semibold tracking-wide text-muted uppercase">{rotulo}</p>
      <p className="mt-1 text-sm">{valor || "—"}</p>
    </div>
  );
}

export function BancoDados() {
  const [banco, setBanco] = useState(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  // restauração
  const arquivo = useRef(null);
  const [backup, setBackup] = useState(null);
  const [confirmacao, setConfirmacao] = useState("");
  // troca de banco
  const [url, setUrl] = useState("");
  const [teste, setTeste] = useState(null);
  const [copiar, setCopiar] = useState(true);
  const [substituir, setSubstituir] = useState(false);

  async function carregar() {
    try {
      setBanco(await getBanco());
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível ler o banco.");
    }
  }
  useEffect(() => {
    void carregar();
  }, []);
  const limpar = () => {
    setErro("");
    setAviso("");
  };

  async function onBackup() {
    limpar();
    try {
      const r = await comCarregando("Gerando backup...", () => gerarBackupBanco());
      baixarBase64(r.nome, r.base64);
      setAviso(
        `Backup gerado: ${r.nome} (${num(r.resumo.registros)} registros). Uma cópia ficou no servidor.`,
      );
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível gerar o backup.");
    }
  }

  async function onEscolher(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    limpar();
    setBackup(null);
    setConfirmacao("");
    try {
      const base64 = await lerArquivoBase64(file);
      const resumo = await comCarregando("Lendo o backup...", () => analisarBackup({ data: { base64 } }));
      setBackup({ nome: file.name, base64, resumo });
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Arquivo de backup inválido.");
    }
  }

  async function onRestaurar() {
    limpar();
    try {
      const r = await comCarregando("Restaurando o backup...", () =>
        restaurarBackupBanco({ data: { base64: backup.base64, nomeArquivo: backup.nome, confirmacao } }),
      );
      setBackup(null);
      setAviso(
        `Backup restaurado (${num(r.registros)} registros). O banco anterior foi guardado em ${r.copiaAnterior}. Entre de novo no sistema.`,
      );
      setTimeout(() => window.location.assign("/login"), 5000);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "A restauração falhou. Nada foi alterado.");
    }
  }

  async function onTestar() {
    limpar();
    setTeste(null);
    try {
      const r = await comCarregando("Testando a conexão...", () => testarBanco({ data: { url } }));
      setTeste(r);
      setSubstituir(false);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível conectar.");
    }
  }

  async function onTrocar() {
    limpar();
    try {
      const r = await comCarregando(
        copiar ? "Copiando os dados para o banco novo..." : "Alterando o banco...",
        () => saveBanco({ data: { url, copiarDados: copiar, substituir } }),
      );
      setUrl("");
      setTeste(null);
      setAviso(
        r.reiniciando
          ? "Banco alterado. O sistema está reiniciando para usar o banco novo; entre de novo em alguns segundos."
          : "Esse banco já estava em uso. As tabelas foram conferidas.",
      );
      if (r.reiniciando) setTimeout(() => window.location.assign("/login"), 8000);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível alterar o banco.");
    }
  }

  if (!banco) return erro ? <p className="text-sm text-danger">{erro}</p> : null;
  const modo = MODOS[banco.modo] ?? MODOS[""];
  const paraNuvem = banco.modo !== "nuvem";

  return (
    <div className="space-y-4">
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="text-sm text-[#00a8ff]">{aviso}</p> : null}

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Banco de dados</h2>
            <p className="mt-1 text-sm text-muted">Onde ficam os dados desta instalação.</p>
          </div>
          <span
            className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-semibold ${
              banco.modo === "nuvem" ? "bg-[#00a8ff]/15 text-[#00a8ff]" : "bg-[#22c55e]/15 text-[#22c55e]"
            }`}
          >
            Modo {modo.titulo}
          </span>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-4">
          <Info rotulo="Tipo" valor={modo.texto} />
          <Info rotulo="Em uso" valor={banco.destino} />
          <Info rotulo="PostgreSQL" valor={banco.versao} />
          <Info rotulo="Tamanho" valor={banco.tamanho} />
          <Info rotulo="Clientes" valor={num(banco.totais.clientes)} />
          <Info rotulo="Produtos/serviços" valor={num(banco.totais.produtos)} />
          <Info rotulo="Orçamentos" valor={num(banco.totais.orcamentos)} />
          <Info rotulo="Notas fiscais" valor={num(banco.totais.notas)} />
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-semibold">Backup</h2>
        <p className="mt-1 text-sm text-muted">
          Gera um arquivo <b>.json.gz</b> com todos os dados do sistema. O mesmo arquivo pode ser restaurado
          aqui, em outro servidor local ou no Supabase. Uma cópia fica no servidor em {banco.pastaBackups} (as
          20 mais novas).
        </p>
        <p className="mt-3 text-sm">
          Último backup:{" "}
          {banco.ultimoBackup ? (
            <b>
              {dataHora(banco.ultimoBackup.quando)} · {num(banco.ultimoBackup.registros)} registros
            </b>
          ) : (
            <span className="text-[#f5a524]">nenhum backup feito ainda</span>
          )}
        </p>
        <Button type="button" className="mt-3" onClick={onBackup}>
          Gerar e baixar backup
        </Button>
      </Card>

      <Card>
        <h2 className="text-lg font-semibold">Restaurar backup</h2>
        <p className="mt-1 text-sm text-muted">
          Substitui <b>todos os dados</b> deste banco pelos do arquivo. Antes, o sistema guarda uma cópia do
          banco atual no servidor. Se algo der errado no meio, nada é alterado.
        </p>
        {banco.ultimaRestauracao ? (
          <p className="mt-2 text-sm">Última restauração: {dataHora(banco.ultimaRestauracao.quando)}</p>
        ) : null}
        <input ref={arquivo} type="file" accept=".gz,.json,application/gzip" hidden onChange={onEscolher} />
        <Button variant="quiet" type="button" className="mt-3" onClick={() => arquivo.current?.click()}>
          Escolher arquivo de backup
        </Button>
        {backup ? (
          <div className="mt-4 grid gap-3 rounded-lg border border-danger/50 p-4">
            <p className="text-sm font-semibold">{backup.nome}</p>
            <div className="grid gap-3 sm:grid-cols-4">
              <Info rotulo="Gerado em" valor={dataHora(backup.resumo.criadoEm)} />
              <Info rotulo="Origem" valor={MODOS[backup.resumo.origem]?.titulo ?? backup.resumo.origem} />
              <Info rotulo="Tabelas" valor={num(backup.resumo.tabelas)} />
              <Info rotulo="Registros" valor={num(backup.resumo.registros)} />
              {backup.resumo.principais.map((p) => (
                <Info key={p.tabela} rotulo={NOMES[p.tabela] ?? p.tabela} valor={num(p.total)} />
              ))}
            </div>
            <p className="text-sm text-danger">
              Os dados atuais (clientes, orçamentos, notas, usuários...) serão apagados e trocados pelos do
              backup. Todos os usuários precisarão entrar de novo.
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-56">
                <Field label="Digite RESTAURAR para confirmar">
                  <TextInput
                    value={confirmacao}
                    onChange={(e) => setConfirmacao(e.target.value.toUpperCase())}
                  />
                </Field>
              </div>
              <Button
                variant="danger"
                type="button"
                disabled={confirmacao !== "RESTAURAR"}
                onClick={onRestaurar}
              >
                Restaurar backup
              </Button>
              <Button variant="ghost" type="button" onClick={() => setBackup(null)}>
                Cancelar
              </Button>
            </div>
          </div>
        ) : null}
      </Card>

      <Card>
        <h2 className="text-lg font-semibold">
          {paraNuvem ? "Alterar para Supabase (nuvem)" : "Trocar o banco do Supabase"}
        </h2>
        <p className="mt-1 text-sm text-muted">
          Cole o endereço do Supabase (Connect › Session pooler, porta 5432, já com a senha). O sistema testa
          a conexão, prepara as tabelas, copia os dados atuais e reinicia usando o banco novo. A senha fica só
          no arquivo de configuração do servidor.
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div className="min-w-72 flex-1">
            <Field label="Endereço do banco">
              <TextInput
                value={url}
                autoComplete="off"
                placeholder="postgresql://postgres.xxxx:SENHA@aws-0-sa-east-1.pooler.supabase.com:5432/postgres"
                onChange={(e) => {
                  setUrl(e.target.value.trim());
                  setTeste(null);
                }}
              />
            </Field>
          </div>
          <Button variant="quiet" type="button" disabled={!url} onClick={onTestar}>
            Testar conexão
          </Button>
        </div>
        {teste ? (
          <div className="mt-4 grid gap-3 rounded-lg border border-line p-4 text-sm">
            <p className="text-[#00a8ff]">
              Conexão OK · PostgreSQL {teste.versao} · {MODOS[teste.modo]?.texto || "banco externo"} ·{" "}
              {teste.registros ? `${num(teste.registros)} registros já existentes` : "banco vazio"}
            </p>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={copiar} onChange={(e) => setCopiar(e.target.checked)} />
              Copiar os dados atuais para o banco novo (recomendado)
            </label>
            {copiar && teste.registros ? (
              <label className="flex items-center gap-2 text-danger">
                <input
                  type="checkbox"
                  checked={substituir}
                  onChange={(e) => setSubstituir(e.target.checked)}
                />
                Substituir os {num(teste.registros)} registros que já estão no banco novo
              </label>
            ) : null}
            {!copiar ? (
              <p className="text-[#f5a524]">
                Sem copiar, o sistema passa a usar o banco novo como ele está; os dados atuais ficam no banco
                antigo.
              </p>
            ) : null}
            <div>
              <Button
                type="button"
                disabled={copiar && Boolean(teste.registros) && !substituir}
                onClick={onTrocar}
              >
                {copiar ? "Copiar dados e alterar o banco" : "Alterar o banco"}
              </Button>
            </div>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
