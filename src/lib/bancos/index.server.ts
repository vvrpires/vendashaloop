import { cora } from "@/lib/bancos/cora.server";
import { infinitepay } from "@/lib/bancos/infinitepay.server";
import { inter } from "@/lib/bancos/inter.server";
import { manualOfx } from "@/lib/bancos/manual_ofx.server";
import type { AdaptadorBancario } from "@/lib/bancos/tipos";

// rev.71: registro dos adaptadores. Provedor novo: importar aqui e incluir em PROVEDORES (provedores.ts).
const ADAPTADORES: Record<string, AdaptadorBancario> = {
  manual_ofx: manualOfx,
  inter,
  cora,
  infinitepay,
};

export function adaptador(provedor: string) {
  const a = ADAPTADORES[provedor];
  if (!a) throw new Error("Provedor bancário não disponível.");
  return a;
}
