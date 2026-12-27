import { useEffect, useRef, useState } from "react";
import { Button, Card, Field, TextInput } from "@/components/ui";
import { comCarregando } from "@/lib/carregando";
import {
  analisarBackup,
  gerarBackupBanco,
  getBanco,
  restaurarBackupBanco,
  saveBanco,
  statusBanco,
  testarBanco,
} from "@/lib/banco.functions";

// rev.59: Configuração › Banco de Dados — modo (Local/Nuvem), backup, restauração e troca para o Supabase.

const MODOS = {
  local: { titulo: "Local", texto: "PostgreSQL neste servidor (acesso pelo IP interno)" },
  nuvem: { titulo: "Nuvem / Supabase", texto: "Supabase (acesso pelo domínio)" },
  externo: { titulo: "Externo", texto: "PostgreSQL em outro servidor" },
  "": { titulo: "Não configurado", texto: "" },
};
const NOMES = {
  cd_clientes: "Clientes",
  cd_produtos: "Produtos/serviços",
  cd_orcamentos: "Orçamentos",
  cd_notas_fiscais: "Notas fiscais",
  cd_estoque_movimentos: "Movimentos de estoque",
  cd_certificados: "Certificados digitais",
  cd_fornecedores: "Fornecedores",
  cd_categorias_financeiras: "Categorias financeiras",
  cd_contas_bancarias: "Contas e caixas",
  cd_formas_pagamento: "Formas de pagamento",
  cd_transferencias_bancarias: "Transferências entre contas",
  cd_movimentos_financeiros: "Movimentos financeiros",
  cd_contas_receber: "Contas a receber",
  cd_contas_pagar: "Contas a pagar",
  cd_ofx_importacoes: "Extratos OFX importados",
  cd_ofx_transacoes: "Lançamentos de extrato OFX",
  cd_integracoes_bancarias: "Integrações bancárias",
  cd_cobrancas_bancarias: "Cobranças no banco",
  cd_webhook_eventos: "Eventos de webhook",
  cd_baixas_financeiras: "Baixas financeiras",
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

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
// depois de gravar o banco novo o sistema reinicia: espera ele voltar já conectado
async function esperarReinicio() {
  await espera(3500);
  for (let i = 0; i < 60; i += 1) {
    try {
      if ((await statusBanco()).conectado) return;
    } catch {
      // ainda reiniciando
    }
    await espera(2000);
  }
  throw new Error(
    "O sistema não voltou em 2 minutos. No servidor, veja: sudo systemctl status haloop-vendas (e journalctl -u haloop-vendas -n 50).",
  );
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
  // rev.60: troca de modo (Local <-> Nuvem)
  const [alvo, setAlvo] = useState<"" | "local" | "nuvem">("");
  const [urlNuvem, setUrlNuvem] = useState("");
  const [usarManual, setUsarManual] = useState(false);
  const [manual, setManual] = useState({
    host: "127.0.0.1",
    porta: "5432",
    banco: "haloop_vendas",
    usuario: "haloop",
    senha: "",
  });
  const [teste, setTeste] = useState(null);
  const [confirmar, setConfirmar] = useState(false);
  const [copiar, setCopiar] = useState(true);
  const [substituir, setSubstituir] = useState(false);
  const pedido = () =>
    alvo === "nuvem"
      ? { tipo: "nuvem", url: urlNuvem }
      : usarManual
        ? { tipo: "local", manual: { ...manual, porta: Number(manual.porta) } }
        : { tipo: "local" };
  const chave = JSON.stringify(pedido());
  const testado = Boolean(teste) && teste.chave === chave;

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

  function escolher(modo: "local" | "nuvem") {
    limpar();
    setAlvo(alvo === modo ? "" : modo);
    setTeste(null);
    setConfirmar(false);
    setUsarManual(false);
  }

  async function onTestar() {
    limpar();
    setConfirmar(false);
    try {
      const r = await comCarregando("Testando a conexão...", () => testarBanco({ data: pedido() }));
      setTeste({ ...r, chave });
      setSubstituir(false);
    } catch (err) {
      setTeste(null);
      setErro(err instanceof Error ? err.message : "Não foi possível conectar.");
    }
  }

  async function onTrocar(fazerBackup: boolean) {
    limpar();
    try {
      if (fazerBackup) {
        const b = await comCarregando("Gerando o backup portável...", () => gerarBackupBanco());
        baixarBase64(b.nome, b.base64);
      }
      const r = await comCarregando(
        copiar ? "Copiando os dados para o banco novo..." : "Trocando o banco...",
        () => saveBanco({ data: { ...pedido(), copiarDados: copiar, substituir } }),
      );
      setConfirmar(false);
      if (!r.reiniciando) {
        setAviso("Esse banco já estava em uso. As tabelas foram conferidas.");
        return;
      }
      await comCarregando("Reiniciando o sistema com o banco novo...", esperarReinicio);
      setAviso("Banco trocado. Entre de novo no sistema.");
      setTimeout(() => window.location.assign("/login"), 1500);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível trocar o banco.");
    }
  }

  if (!banco) return erro ? <p className="text-sm text-danger">{erro}</p> : null;
  const modo = MODOS[banco.modo] ?? MODOS[""];

  return (
    <div className="space-y-4">
      {erro ? <p className="text-sm text-danger">{erro}</p> : null}
      {aviso ? <p className="text-sm text-[#00a8ff]">{aviso}</p> : null}

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold tracking-wide text-muted uppercase">Modo de operação atual</p>
            <p
              className={`mt-1 font-display text-3xl font-medium tracking-tight ${
                banco.modo === "nuvem" ? "text-[#00a8ff]" : "text-[#22c55e]"
              }`}
            >
              {modo.titulo}
            </p>
            <p className="mt-1 text-sm text-muted">{modo.texto}</p>
          </div>
          <div className="text-right">
            <p className="inline-flex items-center gap-2 text-sm font-semibold text-[#22c55e]">
              <span className="h-2.5 w-2.5 rounded-full bg-[#22c55e] shadow-[0_0_8px_#22c55e]" />
              Conectado
            </p>
            <p className="mt-1 text-xs text-muted">
              {banco.destino} · resposta em {banco.latenciaMs} ms
            </p>
          </div>
        </div>
        <div className="mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-4">
          <Info rotulo="PostgreSQL" valor={banco.versao} />
          <Info rotulo="Tamanho" valor={banco.tamanho} />
          <Info rotulo="Acesso ao sistema" valor={banco.acesso} />
          <Info rotulo="IP interno do servidor" valor={banco.ipsInternos.join(", ")} />
          <Info rotulo="Clientes" valor={num(banco.totais.clientes)} />
          <Info rotulo="Produtos/serviços" valor={num(banco.totais.produtos)} />
          <Info rotulo="Orçamentos" valor={num(banco.totais.orcamentos)} />
          <Info rotulo="Notas fiscais" valor={num(banco.totais.notas)} />
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-semibold">Alternar modo de operação</h2>
        <p className="mt-1 text-sm text-muted">
          Escolha onde o sistema guarda os dados. A conexão precisa ser testada antes de trocar, e você pode
          gerar um backup portável antes da troca.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {(["local", "nuvem"] as const).map((opcao) => {
            const emUso = banco.modo === opcao;
            const aberto = alvo === opcao;
            return (
              <button
                key={opcao}
                type="button"
                onClick={() => escolher(opcao)}
                className={`rounded-lg border p-4 text-left transition-colors ${
                  aberto ? "border-accent bg-accent/10" : "border-line hover:border-accent"
                }`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{opcao === "local" ? "Local" : "Nuvem (Supabase)"}</span>
                  {emUso ? (
                    <span className="rounded-full bg-[#22c55e]/15 px-2 py-0.5 text-xs font-semibold text-[#22c55e]">
                      Em uso
                    </span>
                  ) : null}
                </span>
                <span className="mt-1 block text-sm text-muted">
                  {opcao === "local"
                    ? "PostgreSQL neste servidor. Acesso pelo IP interno, sem depender da internet."
                    : "Banco no Supabase. Acesso pelo domínio, de qualquer lugar."}
                </span>
                <span className="mt-2 block text-xs font-semibold text-accent">
                  {aberto
                    ? "Fechar"
                    : emUso
                      ? "Trocar de banco neste modo"
                      : `Mudar para ${opcao === "local" ? "Local" : "Nuvem"}`}
                </span>
              </button>
            );
          })}
        </div>

        {alvo === "nuvem" ? (
          <div className="mt-4 grid gap-3 rounded-lg border border-line p-4">
            <p className="font-semibold">Credenciais do Supabase</p>
            <Field label="String de conexão (URI do Session pooler, porta 5432, já com a senha)">
              <TextInput
                value={urlNuvem}
                autoComplete="off"
                placeholder="postgresql://postgres.xxxx:SENHA@aws-0-sa-east-1.pooler.supabase.com:5432/postgres"
                onChange={(e) => setUrlNuvem(e.target.value.trim())}
              />
            </Field>
            <p className="text-xs text-muted">
              No Supabase: Connect › Session pooler › URI, trocando [YOUR-PASSWORD] pela senha do banco. O
              sistema fala direto com o PostgreSQL do Supabase: a URL do projeto e a chave API não são
              necessárias. A string fica só no arquivo de configuração do servidor.
            </p>
          </div>
        ) : null}

        {alvo === "local" ? (
          <div className="mt-4 grid gap-3 rounded-lg border border-line p-4">
            <p className="font-semibold">Banco local</p>
            {banco.bancoLocal.preparado && !usarManual ? (
              <p className="text-sm">
                PostgreSQL local preparado neste servidor: <b>{banco.bancoLocal.destino}</b>
                <button
                  type="button"
                  className="ml-3 text-xs text-accent"
                  onClick={() => setUsarManual(true)}
                >
                  informar outra conexão
                </button>
              </p>
            ) : null}
            {!banco.bancoLocal.preparado && !usarManual ? (
              <div className="grid gap-2 text-sm">
                <p className="text-[#f5a524]">O PostgreSQL local ainda não foi preparado neste servidor.</p>
                <p className="text-muted">
                  1. No servidor (PuTTY), rode uma vez:{" "}
                  <code className="rounded bg-form px-1.5 py-0.5 text-ink">
                    bash /opt/haloop-vendas/banco-local.sh
                  </code>
                  <br />
                  2. Volte aqui e clique em <b>Verificar de novo</b>.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="quiet" type="button" onClick={() => void carregar()}>
                    Verificar de novo
                  </Button>
                  <Button variant="ghost" type="button" onClick={() => setUsarManual(true)}>
                    Informar a conexão manualmente
                  </Button>
                </div>
              </div>
            ) : null}
            {usarManual ? (
              <div className="grid gap-3 sm:grid-cols-6">
                <div className="sm:col-span-2">
                  <Field label="Servidor">
                    <TextInput
                      value={manual.host}
                      onChange={(e) => setManual({ ...manual, host: e.target.value.trim() })}
                    />
                  </Field>
                </div>
                <Field label="Porta">
                  <TextInput
                    inputMode="numeric"
                    value={manual.porta}
                    onChange={(e) =>
                      setManual({ ...manual, porta: e.target.value.replace(/\D/g, "").slice(0, 5) })
                    }
                  />
                </Field>
                <div className="sm:col-span-3">
                  <Field label="Banco">
                    <TextInput
                      value={manual.banco}
                      onChange={(e) => setManual({ ...manual, banco: e.target.value.trim() })}
                    />
                  </Field>
                </div>
                <div className="sm:col-span-3">
                  <Field label="Usuário">
                    <TextInput
                      value={manual.usuario}
                      onChange={(e) => setManual({ ...manual, usuario: e.target.value.trim() })}
                    />
                  </Field>
                </div>
                <div className="sm:col-span-3">
                  <Field label="Senha">
                    <TextInput
                      type="password"
                      autoComplete="new-password"
                      value={manual.senha}
                      onChange={(e) => setManual({ ...manual, senha: e.target.value })}
                    />
                  </Field>
                </div>
                {banco.bancoLocal.preparado ? (
                  <button
                    type="button"
                    className="text-left text-xs text-accent sm:col-span-6"
                    onClick={() => setUsarManual(false)}
                  >
                    usar o banco local preparado
                  </button>
                ) : null}
              </div>
            ) : null}
            <p className="text-xs text-muted">
              Acesso pelo IP interno: <b>http://{banco.ipsInternos[0] ?? "IP-do-servidor"}</b>. Hoje o sistema
              abre em <b>{banco.acesso}</b>; a troca de banco não muda esse endereço. Para passar a usar só o
              IP interno, rode no servidor:{" "}
              <code className="rounded bg-form px-1.5 py-0.5 text-ink">
                cd /opt/haloop-vendas && ACESSO=ip bash instalar.sh
              </code>
            </p>
          </div>
        ) : null}

        {alvo ? (
          <div className="mt-4 grid gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="quiet"
                type="button"
                disabled={
                  alvo === "nuvem" ? !urlNuvem : usarManual ? !manual.senha : !banco.bancoLocal.preparado
                }
                onClick={onTestar}
              >
                Testar conexão
              </Button>
              <Button type="button" disabled={!testado || teste?.emUso} onClick={() => setConfirmar(true)}>
                Salvar e trocar para {alvo === "local" ? "Local" : "Nuvem"}
              </Button>
              {!testado ? <span className="text-xs text-muted">Teste a conexão antes de salvar.</span> : null}
            </div>
            {testado ? (
              <p className={`text-sm ${teste.emUso ? "text-[#f5a524]" : "text-[#00a8ff]"}`}>
                {teste.emUso
                  ? "Esse já é o banco em uso."
                  : `Conexão OK · PostgreSQL ${teste.versao} · ${teste.destino} · resposta em ${teste.latenciaMs} ms · ${
                      teste.registros ? `${num(teste.registros)} registros já existentes` : "banco vazio"
                    }`}
              </p>
            ) : null}
            {confirmar && testado ? (
              <div className="grid gap-3 rounded-lg border border-[#f5a524]/60 bg-[#f5a524]/5 p-4 text-sm">
                <p className="text-base font-semibold">Deseja gerar um Backup Portável antes de trocar?</p>
                <p className="text-muted">
                  O arquivo .json.gz baixa no seu computador e serve para restaurar os dados em qualquer
                  ambiente (Local ou Supabase) se algo der errado. O sistema também guarda uma cópia no
                  servidor antes da troca.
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
                    Sem copiar, o sistema passa a usar o banco novo como ele está; os dados atuais ficam no
                    banco antigo.
                  </p>
                ) : null}
                <p className="text-muted">
                  Depois de salvar, o sistema grava a configuração, reinicia sozinho e pede para entrar de
                  novo.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    disabled={copiar && Boolean(teste.registros) && !substituir}
                    onClick={() => void onTrocar(true)}
                  >
                    Sim, gerar backup e trocar
                  </Button>
                  <Button
                    variant="quiet"
                    type="button"
                    disabled={copiar && Boolean(teste.registros) && !substituir}
                    onClick={() => void onTrocar(false)}
                  >
                    Trocar sem backup
                  </Button>
                  <Button variant="ghost" type="button" onClick={() => setConfirmar(false)}>
                    Cancelar
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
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
    </div>
  );
}
