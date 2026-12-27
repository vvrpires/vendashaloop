import { useEffect, useState } from "react";
import { pode } from "@/lib/permissoes";
import { ensureProfile } from "@/lib/vendas.functions";

// rev.63: permissões do usuário logado para mostrar/esconder botões (o servidor confere de novo)
export function usePermissoes() {
  const [perfil, setPerfil] = useState<{ role: string; permissoes: string; userId: string } | null>(null);
  useEffect(() => {
    ensureProfile()
      .then((p) => setPerfil(p as never))
      .catch(() => setPerfil(null));
  }, []);
  return {
    perfil,
    pronto: Boolean(perfil),
    superadmin: perfil?.role === "superadmin",
    pode: (chave: string) => (perfil ? pode(perfil.role, perfil.permissoes, chave) : false),
  };
}
