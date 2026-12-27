import type { AdaptadorBancario } from "@/lib/bancos/tipos";

// rev.71: sem conexão com o banco. Baixas manuais e extrato OFX no Fluxo de Caixa.
export const manualOfx: AdaptadorBancario = {
  async testarConexao() {
    return {
      ok: true,
      mensagem: "Modo manual: não há conexão a testar. Use a conciliação OFX no Fluxo de Caixa.",
    };
  },
};
