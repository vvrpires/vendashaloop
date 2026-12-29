import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { LoginPage } from "@/components/login-screen";
import { Button, Card, Field, TextInput } from "@/components/ui";
import { authClient } from "@/lib/auth/client";
import { UserButton } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { MODULOS, TELAS, buscarTelas, podeVerTela, telaDaRota } from "@/lib/telas";
import { BrandLogo, fundoStyle, imagemDe, useMarca } from "@/lib/use-marca";
import { definirSenha, ensureProfile, sinalAtividade, verificarSessao } from "@/lib/vendas.functions";
import { getBearerToken } from "@/lib/auth/client";
import { SILENCIOSO } from "@/lib/carregando";
import { precisaConfigurar } from "@/lib/instalacao.functions";

function Icone({ nome }) {
  const comum = {
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.6,
    strokeLinecap: "round",
    strokeLinejoin: "round",
  };
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" aria-hidden>
      {nome === "estoque" ? (
        <>
          <path d="M3 8l9-5 9 5v8l-9 5-9-5z" {...comum} />
          <path d="M3 8l9 5 9-5M12 13v8M7.5 5.5l9 5" {...comum} />
        </>
      ) : null}
      {nome === "fluxo" ? (
        <>
          <path d="M4 19h16" {...comum} />
          <path d="M4 15l5-5 4 3 7-7" {...comum} />
          <path d="M16 6h4v4" {...comum} />
        </>
      ) : null}
      {nome === "pagar" ? (
        <>
          <rect x="3" y="6" width="18" height="12" rx="2" {...comum} />
          <path d="M12 15V9M9.5 11.5 12 9l2.5 2.5" {...comum} />
        </>
      ) : null}
      {nome === "receber" ? (
        <>
          <rect x="3" y="6" width="18" height="12" rx="2" {...comum} />
          <path d="M12 9v6M9.5 12.5 12 15l2.5-2.5" {...comum} />
        </>
      ) : null}
      {nome === "nota" ? (
        <>
          <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" {...comum} />
          <path d="M9 8h6M9 12h6M9 16h3" {...comum} />
        </>
      ) : null}
      {nome === "banco" ? (
        <>
          <ellipse cx="12" cy="6" rx="7" ry="3" {...comum} />
          <path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6" {...comum} />
        </>
      ) : null}
      {nome === "checklist" ? (
        <>
          <rect x="5" y="3" width="14" height="18" rx="2" {...comum} />
          <path d="M8.5 8.5l1.2 1.2 2.3-2.4M8.5 14l1.2 1.2 2.3-2.4M14 8.5h2M14 14h2" {...comum} />
        </>
      ) : null}
      {nome === "certificado" ? (
        <>
          <rect x="4" y="4" width="16" height="12" rx="2" {...comum} />
          <circle cx="12" cy="10" r="2.5" {...comum} />
          <path d="M10 15.5V21l2-1.2 2 1.2v-5.5" {...comum} />
        </>
      ) : null}
      {nome === "email" ? (
        <>
          <rect x="3" y="5" width="18" height="14" rx="2" {...comum} />
          <path d="M3 7l9 6 9-6" {...comum} />
        </>
      ) : null}
      {nome === "locais" ? (
        <>
          <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" {...comum} />
          <circle cx="12" cy="9.5" r="2.5" {...comum} />
        </>
      ) : null}
      {nome === "copia" ? (
        <>
          <rect x="8" y="8" width="12" height="12" rx="2" {...comum} />
          <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" {...comum} />
        </>
      ) : null}
      {nome === "grupos" ? (
        <>
          <circle cx="12" cy="8" r="3" {...comum} />
          <circle cx="5" cy="10" r="2" {...comum} />
          <circle cx="19" cy="10" r="2" {...comum} />
          <path d="M7 19a5 5 0 0 1 10 0M2 18a3 3 0 0 1 4-2.8M22 18a3 3 0 0 0-4-2.8" {...comum} />
        </>
      ) : null}
      {nome === "perfis" ? (
        <>
          <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" {...comum} />
          <path d="M9 12l2 2 4-4" {...comum} />
        </>
      ) : null}
      {nome === "catalogo" ? (
        <>
          <path
            d="M3 5.5C5.5 4 8.5 4 12 6c3.5-2 6.5-2 9-.5V19c-2.5-1.5-5.5-1.5-9 .5-3.5-2-6.5-2-9-.5z"
            {...comum}
          />
          <path d="M12 6v13.5" {...comum} />
        </>
      ) : null}
      {nome === "entrada" ? (
        <>
          <path d="M7 3h7l5 5v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" {...comum} />
          <path d="M12 10v7M9 14l3 3 3-3" {...comum} />
        </>
      ) : null}
      {nome === "painel" ? (
        <>
          <rect x="3" y="3" width="7" height="7" rx="1" {...comum} />
          <rect x="14" y="3" width="7" height="7" rx="1" {...comum} />
          <rect x="3" y="14" width="7" height="7" rx="1" {...comum} />
          <rect x="14" y="14" width="7" height="7" rx="1" {...comum} />
        </>
      ) : null}
      {nome === "orcamentos" ? (
        <>
          <path d="M7 3h7l5 5v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" {...comum} />
          <path d="M14 3v5h5M8 13h8M8 17h5" {...comum} />
        </>
      ) : null}
      {nome === "clientes" ? (
        <>
          <circle cx="12" cy="8" r="3" {...comum} />
          <path d="M5 19c1.5-3 3.8-4.5 7-4.5S17.5 16 19 19" {...comum} />
        </>
      ) : null}
      {nome === "produtos" ? (
        <>
          <path d="M3 7l9-4 9 4-9 4-9-4z" {...comum} />
          <path d="M3 7v10l9 4 9-4V7" {...comum} />
          <path d="M12 11v10" {...comum} />
        </>
      ) : null}
      {nome === "relatorios" ? (
        <>
          <path d="M4 20h16" {...comum} />
          <path d="M7 16v-5M12 16V7M17 16v-8" {...comum} />
        </>
      ) : null}
      {nome === "conta" ? (
        <>
          <circle cx="12" cy="12" r="8" {...comum} />
          <circle cx="12" cy="10" r="2.5" {...comum} />
          <path d="M8 17c.8-1.6 2.2-2.4 4-2.4s3.2.8 4 2.4" {...comum} />
        </>
      ) : null}
      {nome === "empresa" ? (
        <>
          <path d="M4 20V6l8-3 8 3v14" {...comum} />
          <path d="M9 20v-5h6v5M4 20h16" {...comum} />
        </>
      ) : null}
      {nome === "usuarios" ? (
        <>
          <circle cx="9" cy="9" r="2.5" {...comum} />
          <circle cx="16" cy="10" r="2" {...comum} />
          <path
            d="M4 18c.8-2.2 2.6-3.3 5-3.3s4.2 1.1 5 3.3M14 14.8c1.2-.4 2.4-.2 3.5.6 1 .7 1.6 1.7 1.8 2.6"
            {...comum}
          />
        </>
      ) : null}
      {nome === "tema" ? (
        <>
          <circle cx="12" cy="12" r="3" {...comum} />
          <path
            d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"
            {...comum}
          />
        </>
      ) : null}
    </svg>
  );
}
function MenuLinhas() {
  return (
    <span className="flex w-4 flex-col gap-1" aria-hidden>
      <span className="h-0.5 w-full rounded bg-current" />
      <span className="h-0.5 w-full rounded bg-current" />
      <span className="h-0.5 w-full rounded bg-current" />
    </span>
  );
}
// rev.61: busca rápida de telas (Ctrl+K) — por código tl_, nome ou módulo
function BuscaRapida({ aberta, onFechar, perfil }) {
  const navigate = useNavigate();
  const [termo, setTermo] = useState("");
  const [sel, setSel] = useState(0);
  const campo = useRef<HTMLInputElement>(null);
  const achadas = buscarTelas(termo, perfil);
  useEffect(() => {
    if (!aberta) return;
    setTermo("");
    setSel(0);
    setTimeout(() => campo.current?.focus(), 0);
  }, [aberta]);
  useEffect(() => setSel(0), [termo]);
  if (!aberta) return null;
  const ir = (tela) => {
    onFechar();
    if (tela) void navigate({ to: tela.route });
  };
  const nomeModulo = (t) =>
    [MODULOS.find((m) => m.id === t.modulo)?.nome, t.submodulo].filter(Boolean).join(" › ");
  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-4 pt-[12vh]"
      onMouseDown={onFechar}
    >
      <div
        role="dialog"
        aria-label="Busca rápida de telas"
        className="w-full max-w-xl overflow-hidden rounded-lg border border-line bg-surface shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <input
          ref={campo}
          value={termo}
          placeholder="Buscar tela pelo nome ou código (ex.: tl_estoque)"
          className="w-full border-b border-line bg-transparent px-4 py-3.5 text-ink outline-none"
          onChange={(e) => setTermo(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSel((i) => Math.min(i + 1, achadas.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSel((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              ir(achadas[sel]);
            } else if (e.key === "Escape") onFechar();
          }}
        />
        <ul className="max-h-80 overflow-y-auto py-1">
          {achadas.length === 0 ? (
            <li className="px-4 py-3 text-sm text-muted">Nenhuma tela encontrada.</li>
          ) : null}
          {achadas.map((t, i) => (
            <li key={t.code}>
              <button
                type="button"
                className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left ${i === sel ? "bg-accent/15" : "hover:bg-white/5"}`}
                onMouseEnter={() => setSel(i)}
                onClick={() => ir(t)}
              >
                <span className="flex items-center gap-3">
                  <Icone nome={t.icone} />
                  <span>
                    <span className="block text-sm font-semibold">{t.name}</span>
                    <span className="block text-xs text-muted">{nomeModulo(t)}</span>
                  </span>
                </span>
                <code className="rounded bg-form px-1.5 py-0.5 text-xs text-muted">{t.code}</code>
              </button>
            </li>
          ))}
        </ul>
        <p className="border-t border-line px-4 py-2 text-xs text-muted">
          ↑ ↓ para escolher · Enter para abrir · Esc para fechar
        </p>
      </div>
    </div>
  );
}

const FECHADOS = "haloop-menu-fechados";
function lerFechados(): string[] {
  try {
    return JSON.parse(localStorage.getItem(FECHADOS) ?? "[]");
  } catch {
    return [];
  }
}

export function AppShell({ children }) {
  const { user, isPending } = useCurrentUserState();
  const [profile, setProfile] = useState(null);
  const [error, setError] = useState("");
  const path = useRouterState({ select: (s) => s.location.pathname });
  const marca = useMarca();
  const fundoSistema = fundoStyle(marca.fundoModoSistema, marca.corFundoSistema, marca.fundoSistema);
  const [novaSenha, setNovaSenha] = useState("");
  const [senhaErro, setSenhaErro] = useState("");
  const [senhaBusy, setSenhaBusy] = useState(false);
  const [menuAberto, setMenuAberto] = useState(false);
  const [recolhido, setRecolhido] = useState(false);
  const [busca, setBusca] = useState(false);
  const [fechados, setFechados] = useState<string[]>([]);
  useEffect(() => setFechados(lerFechados()), []);
  useEffect(() => {
    const atalho = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setBusca((b) => !b);
      }
    };
    window.addEventListener("keydown", atalho);
    return () => window.removeEventListener("keydown", atalho);
  }, []);
  function alternarModulo(chave: string) {
    const novo = fechados.includes(chave) ? fechados.filter((c) => c !== chave) : [...fechados, chave];
    setFechados(novo);
    try {
      localStorage.setItem(FECHADOS, JSON.stringify(novo));
    } catch {
      // sem armazenamento: vale só nesta aba
    }
  }
  // rev.48: tempo de sessão por inatividade. Clique ou tecla conta como atividade (no máximo 1 aviso por minuto);
  // a cada minuto confere se a sessão ainda vale e, se expirou, sai e volta para o login.
  useEffect(() => {
    if (!user) return;
    let ultimoSinal = Date.now();
    let saindo = false;
    const sair = () => {
      if (saindo) return;
      saindo = true;
      authClient
        .signOut()
        .catch(() => undefined)
        .finally(() => {
          try {
            window.sessionStorage.removeItem("grok-auth.bearer-token");
          } catch {}
          window.location.href = "/?expirou=1";
        });
    };
    const checar = () =>
      verificarSessao({ data: { bearer: getBearerToken() ?? "" }, headers: SILENCIOSO })
        .then((r) => {
          if (!r.ativa) sair();
        })
        .catch(() => undefined);
    const atividade = () => {
      if (Date.now() - ultimoSinal < 60e3) return;
      ultimoSinal = Date.now();
      sinalAtividade({ headers: SILENCIOSO }).catch(() => checar());
    };
    checar();
    const timer = window.setInterval(checar, 60e3);
    window.addEventListener("click", atividade);
    window.addEventListener("keydown", atividade);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("click", atividade);
      window.removeEventListener("keydown", atividade);
    };
  }, [user?.id]);
  useEffect(() => {
    setMenuAberto(false);
  }, [path]);
  useEffect(() => {
    setRecolhido(
      localStorage.getItem("menu-lateral") === "recolhido" ||
        localStorage.getItem("haloop-menu") === "recolhido",
    );
  }, []);
  function alternarMenu() {
    setRecolhido((atual) => {
      localStorage.setItem("menu-lateral", atual ? "aberto" : "recolhido");
      return !atual;
    });
  }
  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    ensureProfile()
      .then((row) => {
        if (!cancelled) setProfile(row);
      })
      .catch(async (err) => {
        const message = err instanceof Error ? err.message : "Não foi possível abrir a sessão.";
        if (message === "Usuário inativo.") await authClient.signOut();
        if (!cancelled) setError(message);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);
  // rev.79: instalação nova: o superadmin vai para o assistente de primeira configuração
  // ("Fazer depois" adia até fechar o navegador)
  const irPara = useNavigate();
  useEffect(() => {
    if (profile?.role !== "superadmin" || profile?.trocarSenha) return;
    try {
      if (window.sessionStorage.getItem("haloop-config-adiada")) return;
    } catch {
      // sem armazenamento: segue
    }
    if (path.startsWith("/primeira-configuracao")) return;
    let vivo = true;
    precisaConfigurar({ headers: SILENCIOSO })
      .then((r) => {
        if (vivo && r.abrir) void irPara({ to: "/primeira-configuracao", search: { passo: 1 } });
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.role, profile?.trocarSenha]);
  if (isPending)
    return (
      <div className="min-h-screen bg-bg p-6">
        <div className="mx-auto h-10 max-w-5xl animate-pulse rounded-lg bg-line" />
      </div>
    );
  if (!user) return <LoginPage />;
  async function onNovaSenha(event) {
    event.preventDefault();
    setSenhaBusy(true);
    setSenhaErro("");
    try {
      await definirSenha({ data: { nova: novaSenha } });
      setNovaSenha("");
      setProfile(await ensureProfile());
    } catch (err) {
      setSenhaErro(err instanceof Error ? err.message : "Não foi possível salvar a senha.");
    } finally {
      setSenhaBusy(false);
    }
  }
  const visiveis = TELAS.filter((t) => t.menuLateral && podeVerTela(t, profile));
  const telaAtual = telaDaRota(path);
  // módulos (e submódulos) com as telas que o usuário vê; módulo sem tela não aparece
  const secoes = MODULOS.map((m) => {
    const telas = visiveis.filter((t) => t.modulo === m.id);
    const subs = [...new Set(telas.map((t) => t.submodulo ?? ""))];
    return {
      ...m,
      partes: subs.map((sub) => ({ sub, telas: telas.filter((t) => (t.submodulo ?? "") === sub) })),
    };
  }).filter((m) => m.partes.length);
  const largo = menuAberto || !recolhido;
  return (
    <div className="min-h-screen bg-bg text-ink lg:flex" style={fundoSistema}>
      {menuAberto ? (
        <button
          type="button"
          className="no-print fixed inset-0 z-20 bg-black/50 lg:hidden"
          aria-label="Fechar menu"
          onClick={() => setMenuAberto(false)}
        />
      ) : null}
      <aside
        className={`no-print fixed inset-y-0 left-0 z-30 flex flex-col border-r border-line ${menuAberto ? "w-64" : "hidden"} lg:static lg:flex lg:shrink-0 ${recolhido ? "lg:w-16" : "lg:w-64"}`}
        style={{ backgroundColor: marca.corMenu || "#0d1520" }}
      >
        {largo ? (
          <>
            <div className="flex items-center justify-between border-b border-line px-4 py-4">
              <BrandLogo marca={marca} />
              <button
                type="button"
                className="hidden h-9 w-9 shrink-0 items-center justify-center rounded border border-line lg:inline-flex"
                aria-label="Recolher menu"
                onClick={alternarMenu}
              >
                <MenuLinhas />
              </button>
            </div>
            <nav className="flex flex-1 flex-col overflow-y-auto p-3">
              <button
                type="button"
                className="mb-2 flex items-center justify-between rounded border border-line px-3 py-2 text-sm text-muted hover:border-accent hover:text-ink"
                onClick={() => setBusca(true)}
              >
                <span className="flex items-center gap-2">
                  <svg
                    viewBox="0 0 24 24"
                    className="h-4 w-4"
                    aria-hidden
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.8}
                  >
                    <circle cx="11" cy="11" r="7" />
                    <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
                  </svg>
                  Buscar tela
                </span>
                <kbd className="rounded border border-line px-1.5 text-[10px]">Ctrl K</kbd>
              </button>
              {secoes.map((m) => {
                const fechado = fechados.includes(m.id) && !m.partes.some((p) => p.telas.includes(telaAtual));
                return (
                  <div key={m.id} className="mt-2">
                    {m.id !== "principal" ? (
                      <button
                        type="button"
                        className="flex w-full items-center justify-between px-3 py-1.5 text-[11px] font-semibold tracking-wider text-muted uppercase hover:text-ink"
                        aria-expanded={!fechado}
                        onClick={() => alternarModulo(m.id)}
                      >
                        {m.nome}
                        <span className={`transition-transform ${fechado ? "-rotate-90" : ""}`}>▾</span>
                      </button>
                    ) : null}
                    {fechado
                      ? null
                      : m.partes.map((parte) => (
                          <div key={parte.sub || "geral"} className="flex flex-col gap-1">
                            {parte.sub ? (
                              <p className="px-3 pt-1 pb-0.5 text-[11px] font-semibold text-muted/80">
                                {parte.sub}
                              </p>
                            ) : null}
                            {parte.telas.map((link) => {
                              const active = telaAtual?.code === link.code;
                              return (
                                <Link
                                  key={link.code}
                                  to={link.route}
                                  className={`flex items-center gap-2 rounded px-3 py-2 text-sm font-semibold ${parte.sub ? "pl-5" : ""} ${active ? "bg-accent text-accent-fg" : "text-muted hover:bg-white/5 hover:text-ink"}`}
                                >
                                  <Icone nome={link.icone} />
                                  {link.menu}
                                </Link>
                              );
                            })}
                          </div>
                        ))}
                  </div>
                );
              })}
            </nav>
            {profile?.role === "admin" || profile?.role === "superadmin" ? (
              <div className="space-y-2 px-3 pb-3">
                <Link
                  to="/tema"
                  className={`flex w-full items-center gap-2 rounded border border-line px-3 py-2.5 text-left text-sm font-semibold hover:border-accent ${path.startsWith("/tema") ? "bg-accent text-accent-fg" : ""}`}
                >
                  <Icone nome="tema" />
                  Tema
                </Link>
              </div>
            ) : null}
            <div className="border-t border-line px-4 py-3">
              <p className="truncate text-sm font-semibold">
                {profile?.name ?? user.displayName ?? user.primaryEmail}
              </p>
              <p className="mb-2 text-xs text-muted">
                {profile?.role === "superadmin"
                  ? "Superadmin"
                  : profile?.role === "admin"
                    ? "Administrador"
                    : profile?.grupoNome || "Usuário"}
              </p>
              <UserButton />
            </div>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center gap-2 px-2 py-4">
            <button
              type="button"
              className="inline-flex h-10 w-10 items-center justify-center rounded border border-line"
              aria-label="Expandir menu"
              onClick={alternarMenu}
            >
              <MenuLinhas />
            </button>
            {imagemDe(marca, "logoMenu") ? (
              <img src={imagemDe(marca, "logoMenu")} alt="" className="h-8 w-8 object-contain" />
            ) : null}
            <nav className="mt-2 flex w-full flex-col items-center gap-1">
              <button
                type="button"
                title="Buscar tela (Ctrl+K)"
                aria-label="Buscar tela"
                className="inline-flex h-10 w-10 items-center justify-center rounded text-muted hover:bg-white/5 hover:text-ink"
                onClick={() => setBusca(true)}
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-5 w-5"
                  aria-hidden
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.8}
                >
                  <circle cx="11" cy="11" r="7" />
                  <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
                </svg>
              </button>
              {secoes.map((m) => (
                <div
                  key={m.id}
                  className="flex w-full flex-col items-center gap-1 border-t border-line/60 pt-1"
                >
                  {m.partes
                    .flatMap((p) => p.telas)
                    .map((link) => {
                      const active = telaAtual?.code === link.code;
                      return (
                        <Link
                          key={link.code}
                          to={link.route}
                          title={`${link.name} (${link.code})`}
                          aria-label={link.name}
                          className={`inline-flex h-10 w-10 items-center justify-center rounded ${active ? "bg-accent text-accent-fg" : "text-muted hover:bg-white/5 hover:text-ink"}`}
                        >
                          <Icone nome={link.icone} />
                        </Link>
                      );
                    })}
                </div>
              ))}
              {profile?.role === "admin" || profile?.role === "superadmin" ? (
                <Link
                  to="/tema"
                  title="Tema"
                  aria-label="Tema"
                  className={`inline-flex h-10 w-10 items-center justify-center rounded ${path.startsWith("/tema") ? "bg-accent text-accent-fg" : "text-muted hover:bg-white/5 hover:text-ink"}`}
                >
                  <Icone nome="tema" />
                </Link>
              ) : null}
            </nav>
          </div>
        )}
      </aside>
      <div className="min-w-0 flex-1">
        <header className="no-print sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-bg/95 px-4 py-3 backdrop-blur lg:hidden">
          <button
            type="button"
            className="rounded border border-line px-3 py-2 text-sm font-semibold"
            onClick={() => setMenuAberto(true)}
          >
            Menu
          </button>
          <BrandLogo marca={marca} className="h-7 w-auto" />
        </header>
        <main className="mx-auto w-full max-w-6xl px-4 py-6">
          {error ? <p className="mb-4 text-sm text-danger">{error}</p> : null}
          {profile?.trocarSenha ? (
            <Card>
              <h1 className="font-display text-3xl font-medium tracking-tight">Defina uma nova senha</h1>
              <p className="mt-2 text-sm text-muted">
                Esta senha foi criada pelo administrador ou já passou de 30 dias. Escolha outra para
                continuar.
              </p>
              <form className="mt-4 max-w-sm space-y-3" onSubmit={onNovaSenha}>
                <Field label="Nova senha">
                  <TextInput
                    type="password"
                    minLength={8}
                    autoComplete="new-password"
                    value={novaSenha}
                    onChange={(e) => setNovaSenha(e.target.value)}
                    required
                  />
                </Field>
                {senhaErro ? <p className="text-sm text-danger">{senhaErro}</p> : null}
                <Button type="submit" disabled={senhaBusy}>
                  {senhaBusy ? "Salvando…" : "Salvar senha"}
                </Button>
              </form>
            </Card>
          ) : profile && telaAtual && !podeVerTela(telaAtual, profile) ? (
            <Card>
              <h1 className="font-display text-2xl font-medium tracking-tight">Sem acesso a esta tela</h1>
              <p className="mt-2 text-sm text-muted">
                Seu perfil não libera <b>{telaAtual.name}</b> ({telaAtual.code}). Peça ao administrador do
                sistema, ou use a busca (Ctrl+K) para abrir as telas liberadas para você.
              </p>
            </Card>
          ) : (
            children
          )}
          {telaAtual ? (
            <p
              className="no-print mt-10 text-right font-mono text-[11px] text-muted/70"
              title="Código da tela"
            >
              {telaAtual.code}
            </p>
          ) : null}
        </main>
        <BuscaRapida aberta={busca} onFechar={() => setBusca(false)} perfil={profile} />
      </div>
    </div>
  );
}
