// rev.71: catálogo dos provedores bancários prontos (só metadados; nada de segredo aqui).
// Provedor novo = um adaptador em src/lib/bancos/<id>.server.ts + uma entrada nesta lista.

export type CampoCredencial = {
  id: string;
  label: string;
  tipo: "texto" | "segredo" | "arquivo";
  obrigatorio: boolean;
  ajuda?: string;
  aceita?: string;
};

export type Provedor = {
  id: string;
  nome: string;
  descricao: string;
  recursos: ("testar" | "pix" | "boleto" | "extrato" | "webhook" | "link")[];
  campos: CampoCredencial[];
};

export const PROVEDORES: Provedor[] = [
  {
    id: "manual_ofx",
    nome: "Manual / OFX",
    descricao: "Sem conexão com o banco: baixas manuais e importação do extrato OFX no Fluxo de Caixa.",
    recursos: ["testar"],
    campos: [],
  },
  {
    id: "inter",
    nome: "Banco Inter (PJ)",
    descricao:
      "API do Inter Empresas: boleto com Pix (Cobrança v3), Pix imediato, extrato e webhook de recebimento. Usa certificado .crt/.key (mTLS) e OAuth.",
    recursos: ["testar", "pix", "boleto", "extrato", "webhook"],
    campos: [
      { id: "clientId", label: "Client ID", tipo: "segredo", obrigatorio: true },
      { id: "clientSecret", label: "Client Secret", tipo: "segredo", obrigatorio: true },
      {
        id: "certificado",
        label: "Certificado (.crt)",
        tipo: "arquivo",
        obrigatorio: true,
        aceita: ".crt,.pem",
        ajuda: "Baixado no Internet Banking junto com a aplicação.",
      },
      { id: "chavePrivada", label: "Chave (.key)", tipo: "arquivo", obrigatorio: true, aceita: ".key,.pem" },
      {
        id: "contaCorrente",
        label: "Conta corrente",
        tipo: "texto",
        obrigatorio: false,
        ajuda: "Só se a aplicação tiver acesso a mais de uma conta.",
      },
      {
        id: "chavePix",
        label: "Chave Pix",
        tipo: "texto",
        obrigatorio: false,
        ajuda: "Para Pix imediato (cobrança).",
      },
    ],
  },
  {
    id: "cora",
    nome: "Banco Cora (Integração Direta)",
    descricao:
      "Conta PJ Cora com Integração Direta (plano Cora Pro): boleto com QR Code Pix, Pix e aviso automático de pagamento. Usa o Client ID e o par certificado/chave gerados pela Cora (um par para teste e outro para produção). Cartão de crédito não é oferecido pela API da Cora.",
    recursos: ["testar", "pix", "boleto", "webhook"],
    campos: [
      {
        id: "clientId",
        label: "Client ID",
        tipo: "segredo",
        obrigatorio: true,
        ajuda: "Conta › Integrações › Integração Direta.",
      },
      {
        id: "certificado",
        label: "Certificado (.pem)",
        tipo: "arquivo",
        obrigatorio: true,
        aceita: ".pem,.crt",
        ajuda: "certificate.pem do mesmo ambiente escolhido acima.",
      },
      {
        id: "chavePrivada",
        label: "Chave privada (.key)",
        tipo: "arquivo",
        obrigatorio: true,
        aceita: ".key,.pem",
      },
    ],
  },
  {
    id: "infinitepay",
    nome: "InfinitePay (Link de Pagamento)",
    descricao:
      'Checkout Integrado da InfinitePay: o sistema cria um link de pagamento por cobrança e o cliente escolhe Pix ou cartão de crédito em até 12x. O aviso de pagamento é conferido na InfinitePay antes da baixa. Ligue "Habilitar checkout integrado" nas Configurações do Checkout. Não há ambiente de teste (teste com um link real a partir de R$ 1,00). Vendas na maquininha não passam por aqui.',
    recursos: ["testar", "link", "webhook"],
    campos: [
      {
        id: "handle",
        label: "InfiniteTag",
        tipo: "texto",
        obrigatorio: true,
        ajuda: "Seu nome de usuário na InfinitePay, sem o $ (ex.: minhaloja).",
      },
      {
        id: "apiKey",
        label: "Chave de API",
        tipo: "segredo",
        obrigatorio: false,
        ajuda: "Começa com inchk_. Opcional: o link funciona só com a InfiniteTag.",
      },
    ],
  },
];

export const provedorPorId = (id: string) => PROVEDORES.find((p) => p.id === id) ?? null;
