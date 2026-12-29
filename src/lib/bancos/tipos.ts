// rev.71: interface padrão dos adaptadores bancários (padrão Adapter).

export type Ambiente = "homologacao" | "producao";
export type Credenciais = Record<string, string>;

export type Pagador = {
  nome: string;
  documento: string;
  endereco: string;
  numero: string;
  bairro: string;
  cidade: string;
  uf: string;
  cep: string;
  email: string;
  telefone: string;
};

export type CobrancaGerada = {
  externoId: string;
  linhaDigitavel?: string;
  pixCopiaECola?: string;
  linkUrl?: string; // rev.78: link de pagamento (InfinitePay)
  situacao: string;
};

export type EventoWebhook = {
  eventoId: string; // único por evento no banco (idempotência)
  externoId: string; // id da cobrança no banco (codigoSolicitacao, txid)
  situacao: "pago" | "cancelado" | "outro";
  valor: number;
  data: string; // AAAA-MM-DD
  extra?: Record<string, string>; // rev.78: dados do aviso que a conferência precisa (InfinitePay)
};

export type LancamentoExtrato = { id: string; data: string; valor: number; descricao: string };

export interface AdaptadorBancario {
  testarConexao(c: Credenciais, ambiente: Ambiente): Promise<{ ok: boolean; mensagem: string }>;
  gerarBoleto?(
    c: Credenciais,
    ambiente: Ambiente,
    dados: {
      seuNumero: string;
      valor: number;
      vencimento: string;
      pagador: Pagador;
      descricao?: string;
      encargos?: { multaPct: number; jurosMesPct: number }; // rev.81
    },
  ): Promise<CobrancaGerada>;
  gerarPix?(
    c: Credenciais,
    ambiente: Ambiente,
    dados: { valor: number; descricao: string; pagador: Pagador; seuNumero?: string },
  ): Promise<CobrancaGerada>;
  // rev.78: link de pagamento em que o cliente escolhe Pix ou cartão (InfinitePay)
  gerarLink?(
    c: Credenciais,
    ambiente: Ambiente,
    dados: { valor: number; descricao: string; pagador: Pagador; seuNumero: string; webhookUrl?: string },
  ): Promise<CobrancaGerada>;
  consultarExtrato?(
    c: Credenciais,
    ambiente: Ambiente,
    de: string,
    ate: string,
  ): Promise<LancamentoExtrato[]>;
  registrarWebhook?(
    c: Credenciais,
    ambiente: Ambiente,
    url: string,
  ): Promise<{ ok: boolean; mensagem: string }>;
  processarWebhook?(corpo: unknown, cabecalhos?: Record<string, string>): EventoWebhook[];
  // rev.75: provedor que avisa só "algo mudou" (Cora): o status é confirmado na API antes da baixa
  confirmarCobranca?(
    c: Credenciais,
    ambiente: Ambiente,
    externoId: string,
    evento?: EventoWebhook,
    esperado?: number,
  ): Promise<{
    situacao: "pago" | "cancelado" | "outro";
    valor: number;
    data: string;
    status: string;
  } | null>;
}
