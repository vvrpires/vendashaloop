import { createServerFn } from "@tanstack/react-start";
import {
  createFiscalProvider,
  inutilizar,
  parseNfseNacionalXmlForDanfse,
  renderNfseNacionalDanfse,
} from "@adatechnology/fiscal-provider";
import { gerarPDF, gerarPDFNFSe } from "@alexssmusica/node-pdf-nfe";
import forge from "node-forge";
import { SignedXml } from "xml-crypto";
import { XMLParser } from "fast-xml-parser";
import nodeHTTPS from "node:https";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { createHmac, timingSafeEqual } from "node:crypto";
import QRCode from "qrcode";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { num } from "@/lib/money";
import { pode } from "@/lib/permissoes";
import { documentoValido } from "@/lib/documento";

function digits$1(value) {
  return value.replace(/\D/g, "");
}
function escapeXml(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function isoDate(value) {
  const match = value.match(/\d{4}-\d{2}-\d{2}/);
  if (match) return match[0];
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return new Date().toISOString().slice(0, 10);
  return date.toISOString().slice(0, 10);
}
function codigoNacional(codigo) {
  const clean = digits$1(codigo);
  if (clean.length === 6) return clean;
  if (clean.length === 4) return `${clean}01`;
  throw new Error(
    "No catálogo, o código do serviço precisa ter 6 dígitos da lista nacional. Exemplo: 010701.",
  );
}
// rev.65: certificado ativo vem do banco (Gestão de TI › Certificados)
async function certificate() {
  const { certificadoAtivo } = await import("@/lib/certificado.server");
  const { key, cert } = await certificadoAtivo();
  return { key, cert };
}
function sign(xmlText, id, key, cert) {
  const sig = new SignedXml({
    privateKey: key,
    publicCert: cert,
  });
  sig.canonicalizationAlgorithm = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
  sig.signatureAlgorithm = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";
  sig.addReference({
    xpath: `//*[@Id='${id}']`,
    digestAlgorithm: "http://www.w3.org/2001/04/xmlenc#sha256",
    transforms: [
      "http://www.w3.org/2000/09/xmldsig#enveloped-signature",
      "http://www.w3.org/TR/2001/REC-xml-c14n-20010315",
    ],
  });
  sig.computeSignature(xmlText, {
    location: {
      reference: `//*[@Id='${id}']`,
      action: "after",
    },
  });
  return sig.getSignedXml();
}
function postJson(url, body, key, cert) {
  return new Promise((resolve, reject) => {
    const req = nodeHTTPS.request(
      url,
      {
        method: "POST",
        key,
        cert,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}
function mensagemErro(payload) {
  try {
    const json = JSON.parse(payload);
    const lista = json.erros ?? (json.erro ? [json.erro] : []);
    if (lista.length)
      return lista
        .map((item) =>
          [
            item.Codigo ?? item.codigo,
            item.Descricao ?? item.descricao ?? item.Mensagem,
            item.Complemento ?? item.complemento,
          ]
            .filter(Boolean)
            .join(" "),
        )
        .join(" | ");
    if (json.message) return json.message;
  } catch {}
  return payload.replace(/\s+/g, " ").slice(0, 500);
}
async function emitirNfseNacional(nota) {
  const { key, cert } = await certificate();
  const cnpj = digits$1(nota.cnpj);
  const doc = digits$1(nota.tomadorDoc);
  const data = isoDate(nota.data);
  const numero = String(Number(nota.numero) || 1);
  const serie = "1";
  const id = `DPS${nota.codigoMunicipio}2${cnpj.padStart(14, "0")}${serie.padStart(5, "0")}${numero.padStart(15, "0")}`;
  if (id.length !== 45) throw new Error("Não foi possível montar o identificador da NFS-e nacional.");
  const dhEmi = new Date(new Date().getTime() - 108e5).toISOString().slice(0, 19) + "-03:00";
  const trib = codigoNacional(nota.codigoServico);
  // rev.49: a produção restrita (homologação) só aceita o leiaute 1.02 desde 08/12/2026 (antes dava E1235);
  // a produção segue no 1.00, que não tem finNFSe nem indDest.
  const homologacao = nota.ambiente !== "producao";
  const versaoDps = homologacao ? "1.02" : "1.00";
  const finNFSe = homologacao ? "<finNFSe>0</finNFSe>" : "";
  const indDest = homologacao ? "<indDest>0</indDest>" : "";
  const docTag = doc.length === 14 ? `<CNPJ>${doc}</CNPJ>` : `<CPF>${doc}</CPF>`;
  const signed = sign(
    `<?xml version="1.0" encoding="UTF-8"?><DPS versao="${versaoDps}" xmlns="http://www.sped.fazenda.gov.br/nfse"><infDPS Id="${id}"><tpAmb>${nota.ambiente === "producao" ? "1" : "2"}</tpAmb><dhEmi>${dhEmi}</dhEmi><verAplic>Vendas1</verAplic><serie>${serie}</serie><nDPS>${numero}</nDPS><dCompet>${data}</dCompet><tpEmit>1</tpEmit>${finNFSe}<cLocEmi>${nota.codigoMunicipio}</cLocEmi><prest><CNPJ>${cnpj}</CNPJ><regTrib><opSimpNac>2</opSimpNac><regEspTrib>0</regEspTrib></regTrib></prest><toma>${docTag}<xNome>${escapeXml(nota.tomadorNome)}</xNome></toma>${indDest}<serv><locPrest><cLocPrestacao>${nota.codigoMunicipio}</cLocPrestacao></locPrest><cServ><cTribNac>${trib}</cTribNac><xDescServ>${escapeXml(nota.discriminacao.slice(0, 2000))}</xDescServ></cServ></serv><valores><vServPrest><vServ>${nota.total.toFixed(2)}</vServ></vServPrest><trib><tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>1</tpRetISSQN></tribMun><totTrib><indTotTrib>0</indTotTrib></totTrib></trib></valores></infDPS></DPS>`,
    id,
    key,
    cert,
  );
  const dpsXmlGZipB64 = gzipSync(Buffer.from(signed, "utf8")).toString("base64");
  const response = await postJson(
    nota.ambiente === "producao"
      ? "https://sefin.nfse.gov.br/SefinNacional/nfse"
      : "https://sefin.producaorestrita.nfse.gov.br/SefinNacional/nfse",
    JSON.stringify({ dpsXmlGZipB64 }),
    key,
    cert,
  );
  if (response.status === 201 || response.status === 200) {
    const json = JSON.parse(response.body);
    let numeroNota = numero;
    let xmlNota = "";
    if (json.nfseXmlGZipB64) {
      xmlNota = new TextDecoder().decode(gunzipSync(Buffer.from(json.nfseXmlGZipB64, "base64")));
      const parsed = new XMLParser({
        ignoreAttributes: false,
        removeNSPrefix: true,
      }).parse(xmlNota);
      const nNfse = parsed?.NFSe?.infNFSe?.nNFSe ?? parsed?.CompNFSe?.NFSe?.infNFSe?.nNFSe;
      if (nNfse) numeroNota = String(nNfse);
    }
    return {
      numero: numeroNota,
      chave: json.chaveAcesso ?? "",
      xml: xmlNota,
    };
  }
  throw new Error(
    mensagemErro(response.body) || `A NFS-e nacional recusou o envio (HTTP ${response.status}).`,
  );
}
function digits(value) {
  return value.replace(/\D/g, "");
}
async function cert() {
  const { certificadoAtivo } = await import("@/lib/certificado.server");
  const atual = await certificadoAtivo();
  return {
    certificadoBase64: atual.pfxBase64,
    certificadoSenha: atual.senha,
  };
}
function payMethod(pagamento) {
  if (pagamento === "Cartão de Crédito") return "card_credit";
  if (pagamento === "Dinheiro") return "cash";
  return "pix";
}
// rev.52: dados fiscais da empresa (reaproveitados na emissão, no cancelamento e na inutilização)
async function baseFiscal(emp) {
  if (!emp || !String(emp.nome ?? "").trim())
    throw new Error("Cadastre a empresa em Gestão de TI › Cadastro da Empresa antes de emitir a nota.");
  const cnpj = digits(String(emp.cnpj ?? ""));
  if (cnpj.length !== 14) throw new Error("CNPJ da empresa inválido.");
  const ambiente = emp.ambiente === "producao" ? "producao" : "homologacao";
  const base = {
    environment: ambiente,
    cnpj,
    inscricaoEstadual: digits(String(emp.ie ?? "")),
    razaoSocial: String(emp.nome),
    uf: String(emp.uf || "TO"),
    municipio: String(emp.municipio || "ARAGUAINA"),
    cep: digits(String(emp.cep ?? "")),
    logradouro: String(emp.logradouro || ""),
    numero: String(emp.numero_end || "S/N"),
    bairro: String(emp.bairro || ""),
    crt: emp.crt === "2" || emp.crt === "3" ? emp.crt : "1",
    ...(await cert()),
  };
  return { ambiente, base, cnpj };
}
function configNfe(emp, base, numeroNf) {
  const config = {
    ...base,
    model: "nfe",
    serie: String(emp.serie_nfe || "1").replace(/^0+/, "") || "1",
    numeroNf,
    codigoMunicipio: String(emp.codigo_municipio || "1702109"),
    telefone: digits(String(emp.telefone ?? "")),
    responsavelTecnico: {
      cnpj: base.cnpj,
      xContato: String(emp.nome).trim().slice(0, 60),
      email: String(emp.email ?? "").trim(),
      fone: digits(String(emp.telefone ?? "")),
    },
  };
  if (!config.responsavelTecnico.email.includes("@") || config.responsavelTecnico.fone.length < 6)
    throw new Error(
      "Preencha e-mail e telefone em Gestão de TI › Cadastro da Empresa. A SEFAZ do Tocantins exige o responsável técnico.",
    );
  return config;
}
async function notaAtiva(sql, orcamentoId, tipo) {
  const rows = await sql`
    select id from cd_notas_fiscais
    where orcamento_id = ${String(orcamentoId)} and tipo = ${tipo} and status = 'autorizada'
    limit 1
  `;
  return Boolean(rows[0]);
}
// rev.52: quem pode emitir/cancelar/baixar nota deste orçamento (mesmas regras da emissão)
async function exigirAcessoNota(sql, userId, orcamentoId) {
  // rev.63: permissões somadas de todos os perfis do usuário
  const who = await sql`
    select p.role,
           (select coalesce(string_agg(pf.permissoes, ','), '') from cd_usuario_perfis up
              join cd_perfis pf on pf.id = up.perfil_id where up.user_id = p.user_id) as permissoes
    from cd_usuarios p where p.user_id = ${userId}
  `;
  if (!who[0]) throw new Error("Sessão sem perfil.");
  if (!pode(who[0].role, who[0].permissoes || "", "orcamentos_nota"))
    throw new Error("Seu usuário não tem acesso a esta ação.");
  const todos = pode(who[0].role, who[0].permissoes || "", "orcamentos_todos");
  if (orcamentoId && !todos) {
    const dono =
      await sql`select created_by::text as created_by from cd_orcamentos where id = ${orcamentoId}`;
    if (dono[0]?.created_by !== String(userId)) throw new Error("Esse orçamento é de outro usuário.");
  }
}
export const emitirNota = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    const id = String(row.id ?? "").trim();
    const tipo = row.tipo === "nfe" ? "nfe" : row.tipo === "nfse" ? "nfse" : "";
    if (!id || !tipo) throw new Error("Informe o orçamento e o tipo da nota.");
    return {
      id,
      tipo,
    };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await exigirAcessoNota(sql, context.userId, data.id);
    const row = (await sql`select * from cd_orcamentos where id = ${data.id}`)[0];
    if (!row) throw new Error("Orçamento não encontrado.");
    if (String(row.status) !== "venda") throw new Error("Confirme a venda antes de emitir a nota.");
    // rev.73: só após o pagamento confirmado (exceção: boleto 10/15/20 dias para CNPJ)
    const { liberacaoNota } = await import("@/lib/liberacao-nota.server");
    const lib = await liberacaoNota(sql, row);
    if (!lib.liberado) throw new Error(`Nota ainda não liberada: ${lib.motivo}`);
    const emp = (await sql`select * from cd_empresa where id = 1`)[0];
    if (!emp || !String(emp.nome ?? "").trim())
      throw new Error("Cadastre a empresa em Gestão de TI › Cadastro da Empresa antes de emitir a nota.");
    const cnpj = digits(String(emp.cnpj ?? ""));
    if (cnpj.length !== 14) throw new Error("CNPJ da empresa inválido.");
    const doc = digits(String(row.cliente_doc ?? ""));
    if (doc.length !== 11 && doc.length !== 14) throw new Error("Informe o CPF ou CNPJ do cliente.");
    if (!documentoValido(doc))
      throw new Error("CPF ou CNPJ do cliente inválido. Confira os números no orçamento.");
    const nomeCliente = String(row.cliente_nome ?? "").trim();
    if (!nomeCliente) throw new Error("Informe o nome do cliente.");
    const cliente = (
      await sql`
      select * from cd_clientes where nome = ${nomeCliente} order by created_at desc limit 1
    `
    )[0];
    const produtos = await sql`select descricao, tipo, ncm, cfop, cst, unidade from cd_produtos`;
    const itens = JSON.parse(String(row.itens ?? "[]"));
    const total = num(row.total);
    // rev.49: separa produtos (NF-e) e serviços (NFS-e) pelo Catálogo; item fora do Catálogo conta como serviço.
    // O desconto do orçamento é dividido entre as partes na proporção do valor de cada uma.
    const tipoDe = new Map(produtos.map((item) => [String(item.descricao).trim().toLowerCase(), item.tipo]));
    const ehProduto = (item) =>
      tipoDe.get(
        String(item.desc ?? "")
          .trim()
          .toLowerCase(),
      ) === "produto";
    const valorItem = (item) => Math.round((num(item.qtd) || 1) * num(item.unit) * 100) / 100;
    const bruto = itens.reduce((soma, item) => soma + valorItem(item), 0);
    const fator = bruto > 0 ? Math.min(1, total / bruto) : 1;
    const itensServico = itens.filter((item) => String(item.desc ?? "").trim() && !ehProduto(item));
    const brutoProdutos = itens.filter(ehProduto).reduce((soma, item) => soma + valorItem(item), 0);
    const totalServicos =
      Math.round(itensServico.reduce((soma, item) => soma + valorItem(item), 0) * fator * 100) / 100;
    const totalProdutos = Math.round(brutoProdutos * fator * 100) / 100;
    const descontoProdutos = Math.round((brutoProdutos - totalProdutos) * 100) / 100;
    // rev.65: trava por tipo de item, também no servidor (a tela já desabilita o botão)
    const temProduto = itens.some(ehProduto);
    if (data.tipo === "nfe" && !temProduto)
      throw new Error("NF-e disponível apenas para vendas com produtos.");
    if (data.tipo === "nfse" && !itensServico.length)
      throw new Error("NFS-e disponível apenas para vendas com serviços.");
    const { ambiente, base } = await baseFiscal(emp);
    if (base.cep.length !== 8 || !base.logradouro || !base.bairro)
      throw new Error("Preencha CEP, logradouro e bairro em Gestão de TI › Cadastro da Empresa.");
    if (data.tipo === "nfse") {
      if (await notaAtiva(sql, data.id, "nfse")) throw new Error("Este orçamento já tem NFS-e.");
      const im = digits(String(emp.im ?? ""));
      if (!im) throw new Error("Informe a inscrição municipal em Gestão de TI › Cadastro da Empresa.");
      if (!itensServico.length || totalServicos <= 0)
        throw new Error(
          "Não há serviço no orçamento. A NFS-e é só para serviços (no Catálogo, tipo Serviço).",
        );
      const seq = await sql`select proximo_nfse::int as n from cd_empresa where id = 1`;
      const discriminacao = itensServico
        .map((item) => String(item.desc ?? "").trim())
        .filter(Boolean)
        .join("; ");
      const nota = await emitirNfseNacional({
        numero: String(seq[0]?.n || 1),
        data: String(row.data ?? ""),
        total: totalServicos,
        cnpj,
        inscricaoMunicipal: im,
        codigoServico: String(emp.codigo_servico || "010701"),
        codigoMunicipio: String(emp.codigo_municipio || "1702109"),
        discriminacao: discriminacao || "Prestação de serviço de tecnologia",
        tomadorDoc: doc,
        tomadorNome: nomeCliente,
        ambiente,
      });
      await sql`update cd_empresa set proximo_nfse = proximo_nfse + 1 where id = 1`;
      await sql`
        update cd_orcamentos set nfse_numero = ${nota.numero}, nfse_protocolo = ${nota.chave}, updated_at = now()
        where id = ${data.id}
      `;
      // rev.52: guarda a nota com o XML autorizado
      await sql`
        insert into cd_notas_fiscais (orcamento_id, tipo, ambiente, numero, serie, chave, protocolo, xml, emitida_por)
        values (${data.id}, 'nfse', ${ambiente}, ${nota.numero}, '1', ${nota.chave}, ${nota.chave}, ${nota.xml}, ${String(context.userId)})
      `;
      return {
        tipo: "nfse",
        numero: nota.numero,
        protocolo: nota.chave,
        chave: nota.chave,
      };
    }
    if (await notaAtiva(sql, data.id, "nfe")) throw new Error("Este orçamento já tem NF-e.");
    const cepCli = digits(String(cliente?.cep ?? ""));
    const logradouro = String(cliente?.endereco ?? "").trim();
    const numero = String(cliente?.numero ?? "").trim();
    const bairro = String(cliente?.bairro ?? "").trim();
    const municipio = String(cliente?.municipio || emp.municipio || "ARAGUAINA");
    const uf = String(cliente?.uf || emp.uf || "TO").toUpperCase();
    if (cepCli.length !== 8 || !logradouro || !numero || !bairro)
      throw new Error("No cliente, preencha endereço, número, bairro e CEP antes da NF-e.");
    const catalog = new Map(produtos.map((item) => [String(item.descricao).trim().toLowerCase(), item]));
    const items = [];
    for (const item of itens) {
      const desc = String(item.desc ?? "").trim();
      if (!desc) continue;
      const found = catalog.get(desc.toLowerCase());
      if (!found || found.tipo === "servico") continue;
      const ncm = digits(String(found.ncm ?? ""));
      const cfop = digits(String(found.cfop ?? ""));
      if (ncm.length !== 8 || cfop.length !== 4)
        throw new Error(`O produto "${desc}" precisa de NCM com 8 dígitos e CFOP com 4.`);
      const quantidade = num(item.qtd) || 1;
      const valorUnitario = num(item.unit);
      items.push({
        codigo: desc.slice(0, 20),
        descricao: desc,
        ncm,
        cfop,
        cst: String(found.cst || "102"),
        unidade: String(found.unidade || "UN")
          .slice(0, 6)
          .toUpperCase(),
        quantidade,
        valorUnitario,
        valorTotal: Math.round(quantidade * valorUnitario * 100) / 100,
      });
    }
    if (!items.length)
      throw new Error("Não há produto no orçamento. Cadastre o item como produto, com NCM e CFOP.");
    // rev.49: o número só avança quando a SEFAZ autoriza (antes, cada recusa pulava um número)
    const seq = await sql`select proximo_nfe::int as n from cd_empresa where id = 1`;
    const config = configNfe(emp, base, num(seq[0]?.n) || 1);
    const result = await createFiscalProvider(config).emit({
      referenceId: data.id,
      items,
      payments: [
        {
          method: payMethod(String(row.pagamento ?? "")),
          amount: totalProdutos,
        },
      ],
      totalAmount: totalProdutos,
      discountAmount: descontoProdutos,
      customerCpf: doc.length === 11 ? doc : undefined,
      config,
      nfeData: {
        destinatario: {
          ...(doc.length === 14 ? { cnpj: doc } : { cpf: doc }),
          xNome: nomeCliente,
          codigoMunicipio: String(emp.codigo_municipio || "1702109"),
          cep: cepCli,
          logradouro,
          numero,
          bairro,
          municipio,
          uf,
          telefone: digits(String(row.cliente_telefone ?? "")),
          email: String(row.cliente_email ?? ""),
          indicadorIe: doc.length === 11 ? "9" : "2",
        },
        naturezaOperacao: "Venda de mercadoria",
        indFinal: doc.length === 11 ? "1" : "0",
        informacoesAdicionais: `Orcamento ${String(row.numero ?? "")}`,
      },
    });
    if (!result.success) {
      // rev.49: mostra o motivo que a SEFAZ devolveu (antes aparecia só "SEFAZ retornou HTTP 500")
      const bruta = typeof result.rawResponse === "string" ? result.rawResponse : "";
      const motivo = bruta
        ? (
            bruta.match(/<(?:\w+:)?(?:Text|faultstring|xMotivo)[^>]*>([\s\S]*?)<\//i)?.[1] ??
            bruta.replace(/<[^>]+>/g, " ")
          )
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 300)
        : "";
      const principal = result.errorHint || result.errorMessage || "A SEFAZ rejeitou a NF-e.";
      console.error("[nfe] recusa", result.errorCode, principal, bruta.slice(0, 2000));
      throw new Error(motivo && !principal.includes(motivo) ? `${principal} — ${motivo}` : principal);
    }
    await sql`update cd_empresa set proximo_nfe = greatest(proximo_nfe, ${config.numeroNf + 1}) where id = 1`;
    const numeroNf = String(result.numeroDocumento ?? config.numeroNf);
    await sql`
      update cd_orcamentos
      set nfe_chave = ${result.chaveAcesso ?? ""}, nfe_protocolo = ${result.protocolo ?? ""}, nfe_numero = ${numeroNf}, updated_at = now()
      where id = ${data.id}
    `;
    // rev.52: guarda a nota com o XML autorizado (nfeProc)
    await sql`
      insert into cd_notas_fiscais (orcamento_id, tipo, ambiente, numero, serie, chave, protocolo, xml, emitida_por)
      values (${data.id}, 'nfe', ${ambiente}, ${numeroNf}, ${config.serie}, ${result.chaveAcesso ?? ""},
              ${result.protocolo ?? ""}, ${result.xmlAutorizado ?? ""}, ${String(context.userId)})
    `;
    return {
      tipo: "nfe",
      numero: numeroNf,
      protocolo: result.protocolo ?? "",
      chave: result.chaveAcesso ?? "",
    };
  });

// ---------------------------------------------------------------------------------------------
// rev.52: notas do orçamento (XML e PDF), cancelamento e inutilização de numeração.

const urlSefin = (ambiente) =>
  ambiente === "producao"
    ? "https://sefin.nfse.gov.br/SefinNacional"
    : "https://sefin.producaorestrita.nfse.gov.br/SefinNacional";

function getJson(url, key, certPem) {
  return new Promise((resolve, reject) => {
    const req = nodeHTTPS.request(
      url,
      { method: "GET", key, cert: certPem, headers: { Accept: "application/json" } },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/** Busca na Sefin o XML de uma NFS-e já autorizada (para notas emitidas antes de o sistema guardar o XML). */
async function buscarXmlNfse(chave, ambiente) {
  const { key, cert: certPem } = await certificate();
  const resposta = await getJson(`${urlSefin(ambiente)}/nfse/${encodeURIComponent(chave)}`, key, certPem);
  if (resposta.status !== 200) throw new Error(mensagemErro(resposta.body) || "A NFS-e não foi encontrada.");
  const json = JSON.parse(resposta.body);
  if (!json.nfseXmlGZipB64) throw new Error("A Sefin não devolveu o XML da NFS-e.");
  return new TextDecoder().decode(gunzipSync(Buffer.from(json.nfseXmlGZipB64, "base64")));
}

function caminhoLogoPadrao() {
  const raiz = process.cwd();
  return [
    `${raiz}/pronto/public/padrao/logo-pdf.png`,
    `${raiz}/.output/public/padrao/logo-pdf.png`,
    `${raiz}/public/padrao/logo-pdf.png`,
  ].find((caminho) => existsSync(caminho));
}

/** Logo do PDF: a do Tema (Configuração › Temas › Logo do PDF) ou a padrão do sistema. */
async function logoDoPdf(sql) {
  const emp = (await sql`select logo from cd_empresa where id = 1`)[0];
  const dataUrl = String(emp?.logo ?? "");
  const achado = dataUrl.match(/^data:image\/(png|jpe?g);base64,(.+)$/);
  if (achado) {
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const pasta = mkdtempSync(`${tmpdir()}/logo-`);
    const arquivo = `${pasta}/logo.${achado[1] === "png" ? "png" : "jpg"}`;
    writeFileSync(arquivo, Buffer.from(achado[2], "base64"));
    return arquivo;
  }
  return caminhoLogoPadrao();
}

function pdfParaBuffer(doc) {
  return new Promise((resolve, reject) => {
    const partes = [];
    doc.on("data", (parte) => partes.push(parte));
    doc.on("end", () => resolve(Buffer.concat(partes)));
    doc.on("error", reject);
  });
}

/** procEventoNFe = evento de cancelamento assinado + retEvento devolvido pela SEFAZ. */
function montarProcEventoNfe(eventoXml, respostaXml) {
  // o que vai à SEFAZ é o envEvento (lote); o procEventoNFe leva só o <evento> assinado
  const evento = String(eventoXml ?? "").match(/<evento[\s>][\s\S]*<\/evento>/)?.[0] ?? "";
  const ret = String(respostaXml ?? "").match(/<retEvento[\s>][\s\S]*?<\/retEvento>/)?.[0] ?? "";
  if (!evento || !ret) return "";
  const eventoComNs = evento.includes("xmlns=")
    ? evento
    : evento.replace("<evento", '<evento xmlns="http://www.portalfiscal.inf.br/nfe"');
  const retComNs = ret.includes("xmlns=")
    ? ret
    : ret.replace("<retEvento", '<retEvento xmlns="http://www.portalfiscal.inf.br/nfe"');
  return `<?xml version="1.0" encoding="UTF-8"?><procEventoNFe versao="1.00" xmlns="http://www.portalfiscal.inf.br/nfe">${eventoComNs}${retComNs}</procEventoNFe>`;
}

/** Consulta a NF-e na SEFAZ (SVRS) e devolve o procEventoNFe do cancelamento (tpEvento 110111). */
async function buscarCancelamentoNfe(chave, ambiente) {
  const { key, cert: certPem } = await certificate();
  const tpAmb = ambiente === "producao" ? "1" : "2";
  const url =
    ambiente === "producao"
      ? "https://nfe.svrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx"
      : "https://nfe-homologacao.svrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx";
  const ns = "http://www.portalfiscal.inf.br/nfe/wsdl/NFeConsultaProtocolo4";
  const corpo = `<?xml version="1.0" encoding="UTF-8"?><soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body><nfeDadosMsg xmlns="${ns}"><consSitNFe versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe"><tpAmb>${tpAmb}</tpAmb><xServ>CONSULTAR</xServ><chNFe>${digits(chave)}</chNFe></consSitNFe></nfeDadosMsg></soap12:Body></soap12:Envelope>`;
  const resposta = await new Promise((resolve, reject) => {
    const req = nodeHTTPS.request(
      url,
      {
        method: "POST",
        key,
        cert: certPem,
        headers: {
          "Content-Type": `application/soap+xml; charset=utf-8; action="${ns}/nfeConsultaNF"`,
          "Content-Length": Buffer.byteLength(corpo),
        },
      },
      (res) => {
        const partes = [];
        res.on("data", (parte) => partes.push(parte));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(partes).toString("utf8") }),
        );
      },
    );
    req.on("error", reject);
    req.write(corpo);
    req.end();
  });
  if (resposta.status !== 200)
    throw new Error(`A consulta da NF-e na SEFAZ falhou (HTTP ${resposta.status}).`);
  const eventos = resposta.body.match(/<procEventoNFe[\s>][\s\S]*?<\/procEventoNFe>/g) ?? [];
  const cancelamento = eventos.find((evento) => evento.includes("<tpEvento>110111</tpEvento>"));
  if (!cancelamento) throw new Error("A SEFAZ não devolveu o evento de cancelamento desta NF-e.");
  return `<?xml version="1.0" encoding="UTF-8"?>${cancelamento}`;
}

async function notaDoUsuario(sql, userId, notaId) {
  const nota = (await sql`select * from cd_notas_fiscais where id = ${notaId}`)[0];
  if (!nota) throw new Error("Nota não encontrada.");
  await exigirAcessoNota(sql, userId, nota.orcamento_id);
  return nota;
}

// rev.65: Financeiro › Emissão de NF-e/NFS-e — vendas confirmadas, com o que cada uma pode emitir
export const listarVendasNota = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input) => {
    const row = input ?? {};
    return {
      busca: String(row.busca ?? "")
        .trim()
        .slice(0, 80),
      situacao: ["pendente", "aguardando", "emitida", "todas"].includes(row.situacao)
        ? row.situacao
        : "todas",
      de: /^\d{4}-\d{2}-\d{2}$/.test(String(row.de ?? "")) ? String(row.de) : "",
      ate: /^\d{4}-\d{2}-\d{2}$/.test(String(row.ate ?? "")) ? String(row.ate) : "",
    };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const who = (
      await sql`
      select p.role,
             (select coalesce(string_agg(pf.permissoes, ','), '') from cd_usuario_perfis up
                join cd_perfis pf on pf.id = up.perfil_id where up.user_id = p.user_id) as permissoes
      from cd_usuarios p where p.user_id = ${context.userId}
    `
    )[0];
    if (!who || !pode(who.role, who.permissoes || "", "emissao_nf"))
      throw new Error("Seu usuário não tem acesso a esta tela.");
    const todos = pode(who.role, who.permissoes || "", "orcamentos_todos");
    const emite = pode(who.role, who.permissoes || "", "orcamentos_nota");
    const busca = `%${data.busca.toLowerCase()}%`;
    const rows = await sql`
      select o.id, o.numero, o.data, o.cliente_nome, o.cliente_doc, o.total, o.itens, o.os_numero,
             o.pagamento, o.prazo_dias, o.pag_status, o.parcelas,
             coalesce(u.name, '') as vendedor,
             (select json_agg(json_build_object('tipo', n.tipo, 'numero', n.numero, 'status', n.status)
                              order by n.created_at)
                from cd_notas_fiscais n where n.orcamento_id = o.id::text) as notas
      from cd_orcamentos o
      left join cd_usuarios u on u.user_id = o.created_by
      where o.status = 'venda'
        and (${todos} or o.created_by = ${context.userId})
        and (${data.busca} = '' or lower(o.numero || ' ' || o.cliente_nome || ' ' || o.cliente_doc) like ${busca})
        and (${data.de} = '' or o.data >= ${data.de || "1900-01-01"}::date)
        and (${data.ate} = '' or o.data <= ${data.ate || "2999-12-31"}::date)
      order by o.data desc, o.seq desc
      limit 300
    `;
    const produtos = await sql`select descricao, tipo from cd_produtos`;
    const tipoDe = new Map(produtos.map((p) => [String(p.descricao).trim().toLowerCase(), p.tipo]));
    const { liberacaoNota } = await import("@/lib/liberacao-nota.server");
    const libs = new Map();
    for (const row of rows) libs.set(String(row.id), await liberacaoNota(sql, row));
    const lista = rows.map((row) => {
      const itens = JSON.parse(String(row.itens ?? "[]")).filter((i) => String(i.desc ?? "").trim());
      const ehProduto = (i) => tipoDe.get(String(i.desc).trim().toLowerCase()) === "produto";
      const notas = (row.notas ?? []).map((n) => ({
        tipo: n.tipo,
        numero: String(n.numero ?? ""),
        status: String(n.status ?? ""),
      }));
      const ativa = (tipo) => notas.some((n) => n.tipo === tipo && n.status !== "cancelada");
      const temProduto = itens.some(ehProduto);
      const temServico = itens.some((i) => !ehProduto(i));
      const pendente = (temProduto && !ativa("nfe")) || (temServico && !ativa("nfse"));
      return {
        id: String(row.id),
        numero: String(row.numero),
        osNumero: String(row.os_numero ?? ""),
        data: row.data instanceof Date ? row.data.toISOString().slice(0, 10) : String(row.data).slice(0, 10),
        cliente: String(row.cliente_nome ?? ""),
        doc: String(row.cliente_doc ?? ""),
        vendedor: String(row.vendedor ?? ""),
        total: num(row.total),
        temProduto,
        temServico,
        qtdProdutos: itens.filter(ehProduto).length,
        qtdServicos: itens.filter((i) => !ehProduto(i)).length,
        notas,
        pendente,
        liberado: libs.get(String(row.id)).liberado,
        motivoLiberacao: libs.get(String(row.id)).motivo,
        pagamento: String(row.pagamento ?? ""),
        prazoDias: Number(row.prazo_dias) || 0,
        parcelas: Number(row.parcelas) || 1,
      };
    });
    return {
      podeEmitir: emite,
      vendas: lista.filter((v) =>
        data.situacao === "pendente"
          ? v.pendente && v.liberado
          : data.situacao === "aguardando"
            ? v.pendente && !v.liberado
            : data.situacao === "emitida"
              ? !v.pendente
              : true,
      ),
    };
  });
export const listarNotas = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input) => ({ id: String(input?.id ?? "").trim() }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await exigirAcessoNota(sql, context.userId, data.id);
    const rows = await sql`
      select n.id, n.tipo, n.ambiente, n.numero, n.serie, n.chave, n.status, (n.xml <> '') as tem_xml, n.created_at,
             n.cancelada_em, n.justificativa_cancelamento, o.cliente_nome, o.cliente_email, o.cliente_telefone
      from cd_notas_fiscais n
      left join cd_orcamentos o on o.id::text = n.orcamento_id
      where n.orcamento_id = ${data.id} order by n.created_at
    `;
    return rows.map((row) => ({
      id: String(row.id),
      tipo: row.tipo,
      ambiente: row.ambiente,
      numero: String(row.numero ?? ""),
      serie: String(row.serie ?? ""),
      chave: String(row.chave ?? ""),
      status: row.status,
      temXml: Boolean(row.tem_xml),
      emitidaEm: row.created_at ? new Date(row.created_at).toISOString() : "",
      canceladaEm: row.cancelada_em ? new Date(row.cancelada_em).toISOString() : "",
      justificativa: String(row.justificativa_cancelamento ?? ""),
      clienteNome: String(row.cliente_nome ?? ""),
      clienteEmail: String(row.cliente_email ?? ""),
      clienteTelefone: String(row.cliente_telefone ?? ""),
    }));
  });

// rev.58: arquivo da nota (PDF ou XML) reaproveitado no download, no e-mail e no link do WhatsApp.
async function xmlDaNota(sql, nota) {
  let xml = String(nota.xml ?? "");
  if (!xml && nota.tipo === "nfse" && nota.chave) {
    xml = await buscarXmlNfse(nota.chave, nota.ambiente);
    await sql`update cd_notas_fiscais set xml = ${xml} where id = ${nota.id}`;
  }
  if (!xml)
    throw new Error(
      "O XML desta NF-e não foi guardado (ela foi emitida antes desta versão). Consulte pela chave no portal da NF-e.",
    );
  return xml;
}

async function arquivoDaNota(sql, nota, formato) {
  const nomeBase = `${nota.tipo === "nfe" ? "NF-e" : "NFS-e"}-${nota.numero}`;
  if (formato === "xml-cancelamento") {
    if (nota.status !== "cancelada") throw new Error("Esta nota não está cancelada.");
    if (!nota.xml_cancelamento && nota.tipo === "nfe" && nota.chave) {
      // notas canceladas antes de o sistema guardar o evento: busca na SEFAZ
      const xml = await buscarCancelamentoNfe(nota.chave, nota.ambiente);
      await sql`update cd_notas_fiscais set xml_cancelamento = ${xml} where id = ${nota.id}`;
      nota.xml_cancelamento = xml;
    }
    if (!nota.xml_cancelamento) throw new Error("Esta nota não tem XML de cancelamento.");
    return {
      nome: `${nomeBase}-cancelamento.xml`,
      tipo: "application/xml",
      buffer: Buffer.from(nota.xml_cancelamento, "utf8"),
    };
  }
  const xml = await xmlDaNota(sql, nota);
  if (formato === "xml")
    return { nome: `${nomeBase}.xml`, tipo: "application/xml", buffer: Buffer.from(xml, "utf8") };
  const cancelada = nota.status === "cancelada";
  let pdf;
  if (nota.tipo === "nfe") {
    pdf = await pdfParaBuffer(await gerarPDF(xml, { pathLogo: await logoDoPdf(sql), cancelada }));
  } else if (cancelada) {
    // DANFSe com o carimbo CANCELADA (o XML autorizado não traz o cancelamento)
    const caminho = await logoDoPdf(sql);
    const resultado = await renderNfseNacionalDanfse({
      xml,
      cancelled: true,
      logo: caminho ? readFileSync(caminho) : null,
      notice: "Gerado pelo sistema a partir do XML autorizado da NFS-e.",
    });
    pdf = resultado.bytes;
  } else {
    pdf = await pdfParaBuffer(await gerarPDFNFSe(xml, {}));
  }
  return { nome: `${nomeBase}.pdf`, tipo: "application/pdf", buffer: Buffer.from(pdf) };
}

export const baixarNota = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const formato = ["xml", "pdf", "xml-cancelamento"].includes(input?.formato) ? input.formato : "";
    if (!formato) throw new Error("Escolha XML ou PDF.");
    return { notaId: String(input?.notaId ?? "").trim(), formato };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const nota = await notaDoUsuario(sql, context.userId, data.notaId);
    const arquivo = await arquivoDaNota(sql, nota, data.formato);
    return { nome: arquivo.nome, tipo: arquivo.tipo, base64: arquivo.buffer.toString("base64") };
  });

export const cancelarNota = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const justificativa = String(input?.justificativa ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 255);
    if (justificativa.length < 15) throw new Error("A justificativa precisa ter pelo menos 15 letras.");
    const motivo = ["1", "2", "9"].includes(String(input?.motivo)) ? String(input.motivo) : "1";
    return { notaId: String(input?.notaId ?? "").trim(), justificativa, motivo };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const nota = await notaDoUsuario(sql, context.userId, data.notaId);
    if (nota.status === "cancelada") throw new Error("Esta nota já está cancelada.");
    if (!nota.chave) throw new Error("A nota não tem chave de acesso guardada; cancele pelo portal.");
    const emp = (await sql`select * from cd_empresa where id = 1`)[0];
    const { base } = await baseFiscal(emp);
    const ambiente = nota.ambiente === "producao" ? "producao" : "homologacao";
    let resultado;
    if (nota.tipo === "nfe") {
      if (!nota.protocolo) throw new Error("A NF-e não tem o protocolo de autorização guardado.");
      const config = { ...configNfe(emp, { ...base, environment: ambiente }, Number(nota.numero) || 1) };
      resultado = await createFiscalProvider(config).cancel({
        chaveAcesso: nota.chave,
        protocolo: nota.protocolo,
        justificativa: data.justificativa,
        config,
      });
    } else {
      const config = {
        model: "nfse-nacional",
        environment: ambiente,
        cnpj: base.cnpj,
        certificadoBase64: base.certificadoBase64,
        certificadoSenha: base.certificadoSenha,
        codigoMunicipioEmissor: String(emp.codigo_municipio || "1702109"),
        opcaoSimplesNacional: "2",
      };
      resultado = await createFiscalProvider(config).cancel({
        chaveAcesso: nota.chave,
        justificativa: data.justificativa,
        codigoCancelamento: data.motivo,
        config,
      });
    }
    if (!resultado.success) {
      const bruta = typeof resultado.rawResponse === "string" ? resultado.rawResponse : "";
      console.error(
        "[nota] cancelamento recusado",
        resultado.errorCode,
        resultado.errorMessage,
        bruta.slice(0, 2000),
      );
      throw new Error(
        [resultado.errorCode, resultado.errorHint || resultado.errorMessage || "O cancelamento foi recusado."]
          .filter(Boolean)
          .join(" "),
      );
    }
    // XML do cancelamento: NFS-e = evento registrado devolvido pela Sefin;
    // NF-e = procEventoNFe (evento assinado + resposta da SEFAZ); se faltar, consulta a nota na SEFAZ.
    let xmlCancelamento = String(resultado.xmlEvento ?? "");
    if (nota.tipo === "nfe") {
      xmlCancelamento = montarProcEventoNfe(resultado.xmlEventoEnviado, resultado.respostaXml);
      if (!xmlCancelamento)
        xmlCancelamento = await buscarCancelamentoNfe(nota.chave, ambiente).catch(() => "");
    }
    await sql`
      update cd_notas_fiscais
      set status = 'cancelada', cancelada_em = now(), cancelada_por = ${String(context.userId)},
          justificativa_cancelamento = ${data.justificativa}, xml_cancelamento = ${xmlCancelamento}
      where id = ${nota.id}
    `;
    return { ok: true };
  });

export const listarInutilizacoes = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    await exigirAcessoNota(sql, context.userId, "");
    const emp = (await sql`select proximo_nfe, serie_nfe, ambiente from cd_empresa where id = 1`)[0];
    const rows = await sql`
      select id, ambiente, serie, numero_inicial, numero_final, justificativa, protocolo, created_at
      from cd_inutilizacoes order by created_at desc limit 50
    `;
    return {
      proximoNfe: Number(emp?.proximo_nfe ?? 1),
      serie: String(emp?.serie_nfe || "1").replace(/^0+/, "") || "1",
      ambiente: emp?.ambiente === "producao" ? "producao" : "homologacao",
      lista: rows.map((row) => ({
        id: String(row.id),
        ambiente: row.ambiente,
        serie: String(row.serie),
        inicio: Number(row.numero_inicial),
        fim: Number(row.numero_final),
        justificativa: String(row.justificativa),
        protocolo: String(row.protocolo ?? ""),
        feitaEm: row.created_at ? new Date(row.created_at).toISOString() : "",
      })),
    };
  });

export const inutilizarNfe = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const inicio = Math.trunc(Number(input?.inicio));
    const fim = Math.trunc(Number(input?.fim || input?.inicio));
    if (!(inicio >= 1) || !(fim >= inicio))
      throw new Error("Informe o número inicial e o final (igual ou maior).");
    if (fim - inicio > 999) throw new Error("Inutilize no máximo 1.000 números por vez.");
    const justificativa = String(input?.justificativa ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 255);
    if (justificativa.length < 15) throw new Error("A justificativa precisa ter pelo menos 15 letras.");
    return { inicio, fim, justificativa };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await exigirAcessoNota(sql, context.userId, "");
    const emp = (await sql`select * from cd_empresa where id = 1`)[0];
    const { ambiente, base } = await baseFiscal(emp);
    const config = configNfe(emp, base, data.inicio);
    const usados = await sql`
      select numero from cd_notas_fiscais
      where tipo = 'nfe' and ambiente = ${ambiente} and serie = ${config.serie}
        and numero ~ '^[0-9]+$' and numero::int between ${data.inicio} and ${data.fim}
    `;
    if (usados[0]) throw new Error(`O número ${usados[0].numero} já foi usado por uma NF-e emitida.`);
    const resultado = await inutilizar({
      serie: config.serie,
      numeroInicial: data.inicio,
      numeroFinal: data.fim,
      justificativa: data.justificativa,
      config,
    });
    if (!resultado.success) {
      const bruta = typeof resultado.rawResponse === "string" ? resultado.rawResponse : "";
      console.error(
        "[nfe] inutilização recusada",
        resultado.errorCode,
        resultado.errorMessage,
        bruta.slice(0, 2000),
      );
      throw new Error(
        [resultado.errorCode, resultado.errorHint || resultado.errorMessage || "A inutilização foi recusada."]
          .filter(Boolean)
          .join(" "),
      );
    }
    await sql`
      insert into cd_inutilizacoes (ambiente, serie, numero_inicial, numero_final, justificativa, protocolo, xml, feita_por)
      values (${ambiente}, ${config.serie}, ${data.inicio}, ${data.fim}, ${data.justificativa},
              ${resultado.protocolo ?? ""}, ${resultado.xmlEvento ?? resultado.xmlAutorizado ?? ""}, ${String(context.userId)})
    `;
    // se a faixa inutilizada é a próxima numeração, o sistema pula para depois dela
    await sql`update cd_empresa set proximo_nfe = ${data.fim + 1} where id = 1 and proximo_nfe between ${data.inicio} and ${data.fim}`;
    return { ok: true, protocolo: resultado.protocolo ?? "" };
  });

// ---------------------------------------------------------------------------
// rev.58: opções da nota — compartilhar (e-mail/WhatsApp), impressão térmica e link público do PDF
// ---------------------------------------------------------------------------

const FORMAS_PAGAMENTO = {
  "01": "Dinheiro",
  "02": "Cheque",
  "03": "Cartão de crédito",
  "04": "Cartão de débito",
  "05": "Crédito loja",
  "10": "Vale alimentação",
  "11": "Vale refeição",
  "12": "Vale presente",
  "13": "Vale combustível",
  "15": "Boleto",
  "16": "Depósito",
  "17": "PIX",
  "18": "Transferência",
  "19": "Fidelidade",
  "90": "Sem pagamento",
  "99": "Outros",
};
const txt = (valor) =>
  valor === undefined || valor === null
    ? ""
    : typeof valor === "object"
      ? String(valor["#text"] ?? "")
      : String(valor);
const lista = (valor) => (Array.isArray(valor) ? valor : valor ? [valor] : []);
const enderecoNfe = (e) =>
  [
    [txt(e?.xLgr), txt(e?.nro)].filter(Boolean).join(", "),
    txt(e?.xBairro),
    [txt(e?.xMun), txt(e?.UF)].filter(Boolean).join("/"),
  ]
    .filter(Boolean)
    .join(" - ");
const CONSULTA_NFSE = "https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=";
const CONSULTA_NFE = "https://www.nfe.fazenda.gov.br/portal/consultaRecaptcha.aspx?tipoConsulta=resumo";

// Resumo da nota lido do XML autorizado (para o cupom térmico, o e-mail e o WhatsApp).
function resumoDaNota(nota, xml) {
  const base = {
    tipo: nota.tipo,
    status: nota.status,
    numero: String(nota.numero ?? ""),
    serie: String(nota.serie ?? ""),
    chave: String(nota.chave ?? ""),
    protocolo: String(nota.protocolo ?? ""),
    homologacao: nota.ambiente !== "producao",
  };
  if (nota.tipo === "nfse") {
    const d = parseNfseNacionalXmlForDanfse(xml);
    const valor = num(d.amounts.net) || num(d.amounts.service);
    return {
      ...base,
      numero: d.number || base.numero,
      chave: d.accessKey || base.chave,
      homologacao: d.environment === "homologation",
      emissao: d.issuedAt,
      emitente: {
        nome: d.emitter.name,
        doc: d.emitter.taxId,
        ie: "",
        im: d.emitter.municipalRegistration,
        endereco: d.emitter.address,
        contato: d.emitter.contact,
      },
      destinatario: { nome: d.taker.name, doc: d.taker.taxId },
      itens: [{ descricao: d.service.description, qtd: 1, unidade: "SV", unitario: valor, total: valor }],
      totais: { produtos: num(d.amounts.service), desconto: 0, frete: 0, total: valor },
      pagamentos: [],
      municipio: d.service.municipality,
      consulta: `${CONSULTA_NFSE}${d.accessKey}`,
    };
  }
  const doc = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    removeNSPrefix: true,
    parseTagValue: false,
  }).parse(xml);
  const inf = (doc?.nfeProc?.NFe ?? doc?.NFe)?.infNFe;
  if (!inf) throw new Error("Não consegui ler o XML desta NF-e.");
  const prot = doc?.nfeProc?.protNFe?.infProt ?? {};
  const emit = inf.emit ?? {};
  const dest = inf.dest ?? {};
  const tot = inf.total?.ICMSTot ?? {};
  return {
    ...base,
    numero: txt(inf.ide?.nNF) || base.numero,
    serie: txt(inf.ide?.serie) || base.serie,
    chave: digits$1(txt(inf["@_Id"])) || base.chave,
    protocolo: txt(prot.nProt) || base.protocolo,
    homologacao: txt(inf.ide?.tpAmb) === "2",
    emissao: txt(inf.ide?.dhEmi),
    emitente: {
      nome: txt(emit.xNome),
      doc: txt(emit.CNPJ || emit.CPF),
      ie: txt(emit.IE),
      im: "",
      endereco: enderecoNfe(emit.enderEmit),
      contato: txt(emit.enderEmit?.fone),
    },
    destinatario: { nome: txt(dest.xNome), doc: txt(dest.CNPJ || dest.CPF) },
    itens: lista(inf.det).map((det) => ({
      descricao: txt(det?.prod?.xProd),
      qtd: num(txt(det?.prod?.qCom)),
      unidade: txt(det?.prod?.uCom),
      unitario: num(txt(det?.prod?.vUnCom)),
      total: num(txt(det?.prod?.vProd)),
    })),
    totais: {
      produtos: num(txt(tot.vProd)),
      desconto: num(txt(tot.vDesc)),
      frete: num(txt(tot.vFrete)),
      total: num(txt(tot.vNF)),
    },
    pagamentos: lista(inf.pag?.detPag).map((p) => ({
      forma: FORMAS_PAGAMENTO[txt(p?.tPag)] ?? "Outros",
      valor: num(txt(p?.vPag)),
    })),
    municipio: txt(emit.enderEmit?.xMun),
    consulta: CONSULTA_NFE,
  };
}

// Link público do PDF (para o WhatsApp): assinado com o BETTER_AUTH_SECRET e válido por 30 dias.
function assinatura(corpo) {
  const segredo = process.env.BETTER_AUTH_SECRET;
  if (!segredo) throw new Error("BETTER_AUTH_SECRET não está no .env do servidor.");
  return createHmac("sha256", `haloop-nota:${segredo}`).update(corpo).digest("base64url").slice(0, 32);
}
function tokenDaNota(id) {
  const corpo = Buffer.from(`${id}.${Math.floor(Date.now() / 1000) + 30 * 86400}`).toString("base64url");
  return `${corpo}.${assinatura(corpo)}`;
}
// chamada pela rota /api/nota/<token>.pdf (no servidor); o token assinado é a autorização
export const pdfNotaPublica = createServerFn({ method: "POST" })
  .validator((input) => ({ token: String(input?.token ?? "").slice(0, 200) }))
  .handler(async ({ data }) => {
    const [corpo, sig] = data.token.replace(/\.pdf$/i, "").split(".");
    if (!corpo || !sig) return null;
    const esperado = assinatura(corpo);
    if (sig.length !== esperado.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(esperado)))
      return null;
    const [id, exp] = Buffer.from(corpo, "base64url").toString("utf8").split(".");
    if (!id || Number(exp) < Date.now() / 1000) return null;
    const sql = await getSql();
    const nota = (await sql`select * from cd_notas_fiscais where id = ${id}`)[0];
    if (!nota) return null;
    const arquivo = await arquivoDaNota(sql, nota, "pdf");
    return { nome: arquivo.nome, base64: arquivo.buffer.toString("base64") };
  });
function enderecoPublico() {
  const base = String(process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "");
  let host = "";
  try {
    host = new URL(base).hostname;
  } catch {
    host = "";
  }
  const privado =
    !host ||
    host === "localhost" ||
    /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) ||
    !host.includes(".");
  return { base, privado };
}

const valorBr = (n) => num(n).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const chaveEmBlocos = (chave) => (String(chave).match(/.{1,4}/g) ?? []).join(" ");

export const compartilharNota = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => {
    const canal = input?.canal === "whatsapp" ? "whatsapp" : "email";
    const para = String(input?.para ?? "")
      .trim()
      .toLowerCase();
    if (canal === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(para))
      throw new Error("Informe um e-mail válido.");
    let fone = digits$1(para);
    if (canal === "whatsapp") {
      if (fone.length === 10 || fone.length === 11) fone = `55${fone}`;
      if (fone.length < 12 || fone.length > 13)
        throw new Error("Informe o telefone com DDD (ex.: 63 99999-9999).");
    }
    return { notaId: String(input?.notaId ?? "").trim(), canal, para: canal === "email" ? para : fone };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const nota = await notaDoUsuario(sql, context.userId, data.notaId);
    const xml = await xmlDaNota(sql, nota);
    const r = resumoDaNota(nota, xml);
    const nome = r.tipo === "nfe" ? "NF-e" : "NFS-e";
    const empresa = (await sql`select nome, email from cd_empresa where id = 1`)[0] ?? {};
    const emitente = r.emitente.nome || String(empresa.nome ?? "");
    // na homologação o destinatário vem como "NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO..."; usa o nome do orçamento
    const orc = (await sql`select cliente_nome from cd_orcamentos where id::text = ${nota.orcamento_id}`)[0];
    const nomeCliente = String(orc?.cliente_nome ?? "") || (r.homologacao ? "" : r.destinatario.nome);
    const cliente = nomeCliente ? `, ${nomeCliente}` : "";
    const situacao = r.status === "cancelada" ? " (CANCELADA)" : "";
    const linhas = [
      `Olá${cliente}!`,
      "",
      `Segue a ${nome} nº ${r.numero}${situacao} emitida por ${emitente}.`,
      `Valor: ${valorBr(r.totais.total)}`,
      `Chave de acesso: ${chaveEmBlocos(r.chave)}`,
    ];
    if (data.canal === "email") {
      const pdf = await arquivoDaNota(sql, nota, "pdf");
      const anexoXml = await arquivoDaNota(sql, nota, "xml");
      const { enviarEmail } = await import("@/lib/email.server");
      const texto = [...linhas, "", "O PDF e o XML da nota estão em anexo.", "", emitente].join("\n");
      const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      await enviarEmail({
        para: data.para,
        assunto: `${nome} nº ${r.numero}${situacao} - ${emitente}`,
        texto,
        html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222">${texto
          .split("\n")
          .map((l) => (l ? `<p style="margin:0 0 6px">${esc(l)}</p>` : "<br>"))
          .join("")}</div>`,
        anexos: [
          { nome: pdf.nome, conteudo: pdf.buffer, tipo: pdf.tipo },
          { nome: anexoXml.nome, conteudo: anexoXml.buffer, tipo: anexoXml.tipo },
        ],
        responderPara: String(empresa.email ?? ""),
      });
      return { ok: true, url: "", aviso: "" };
    }
    const { base, privado } = enderecoPublico();
    const link = base ? `${base}/api/nota/${tokenDaNota(nota.id)}.pdf` : "";
    const texto = [...linhas, "", link ? `PDF da nota: ${link}` : "", "", emitente].filter((l, i, a) =>
      l === "" ? a[i - 1] !== "" : true,
    );
    return {
      ok: true,
      url: `https://wa.me/${data.para}?text=${encodeURIComponent(texto.join("\n").trim())}`,
      aviso: privado
        ? "O link do PDF usa o endereço interno do sistema e só abre dentro da rede da empresa."
        : "",
    };
  });

export const dadosImpressao = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input) => ({ notaId: String(input?.notaId ?? "").trim() }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const nota = await notaDoUsuario(sql, context.userId, data.notaId);
    const r = resumoDaNota(nota, await xmlDaNota(sql, nota));
    // NFS-e: QR Code da consulta pública oficial; NF-e: a consulta é pela chave de acesso
    const qrSvg =
      r.tipo === "nfse"
        ? await QRCode.toString(r.consulta, { type: "svg", margin: 0, errorCorrectionLevel: "M" })
        : "";
    return { ...r, qrSvg };
  });
