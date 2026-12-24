// rev.50: corrige o namespace SOAP da NF-e na biblioteca @adatechnology/fiscal-provider.
// Para a SVRS (que atende o Tocantins) e outras UFs ela usava ".../wsdl/NfeAutorizacao4" (com "e"
// minúsculo), e a SEFAZ respondia HTTP 500: "The action ... was not recognized". O nome oficial
// do serviço é NFeAutorizacao4. Roda sozinho depois do npm install (postinstall) e antes do build.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const arquivo = "node_modules/@adatechnology/fiscal-provider/dist/index.js";
if (!existsSync(arquivo)) {
  console.log("[corrigir-fiscal] biblioteca fiscal não encontrada; nada a corrigir.");
  process.exit(0);
}
let antes = readFileSync(arquivo, "utf8");
let mudou = false;

// rev.51: a NF-e não levava o grupo infRespTec (responsável técnico), que a SEFAZ exige
// ("Rejeição: Obrigatória as informações do responsável técnico"). Entra depois do infAdic, como manda o leiaute.
const fimNfe = "</pag>${infAdicXml}</infNFe></NFe>`;";
const fimNfeCorrigido =
  '</pag>${infAdicXml}${config.responsavelTecnico ? `<infRespTec><CNPJ>${String(config.responsavelTecnico.cnpj).replace(/\\D/g, "")}</CNPJ><xContato>${String(config.responsavelTecnico.xContato).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</xContato><email>${String(config.responsavelTecnico.email).replace(/&/g, "&amp;").replace(/</g, "&lt;")}</email><fone>${String(config.responsavelTecnico.fone).replace(/\\D/g, "")}</fone></infRespTec>` : ""}</infNFe></NFe>`;';
if (antes.includes(fimNfe)) {
  antes = antes.split(fimNfe).join(fimNfeCorrigido);
  mudou = true;
  console.log("[corrigir-fiscal] responsável técnico incluído na NF-e.");
} else if (antes.includes("<infRespTec><CNPJ>${String(config.responsavelTecnico")) {
  console.log("[corrigir-fiscal] responsável técnico já incluído.");
} else {
  console.log("[corrigir-fiscal] AVISO: não achei o fim da NF-e para incluir o responsável técnico.");
}
const errado = 'wsdlNamespace: "http://www.portalfiscal.inf.br/nfe/wsdl/NfeAutorizacao4"';
const certo = 'wsdlNamespace: "http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4"';
const total = antes.split(errado).length - 1;
if (total === 0) {
  console.log("[corrigir-fiscal] namespace da NF-e já está correto.");
} else {
  antes = antes.split(errado).join(certo);
  mudou = true;
  console.log(`[corrigir-fiscal] namespace da NF-e corrigido em ${total} lugar(es).`);
}
// rev.52: o cancelamento da NF-e não devolvia o XML do evento; passa a devolver o evento assinado
// e a resposta da SEFAZ, para o sistema montar o procEventoNFe (XML do cancelamento).
const retornoCancel =
  "  const responseText = await response.text();\n  return parseSefazEventoResponse(responseText);\n}\n__name(sendNfeCancelamento,";
const retornoCancelCorrigido =
  "  const responseText = await response.text();\n  return { ...parseSefazEventoResponse(responseText), xmlEventoEnviado: eventoXml, respostaXml: responseText };\n}\n__name(sendNfeCancelamento,";
if (antes.includes(retornoCancel)) {
  antes = antes.replace(retornoCancel, retornoCancelCorrigido);
  mudou = true;
  console.log("[corrigir-fiscal] cancelamento da NF-e devolve o XML do evento.");
} else if (!antes.includes("xmlEventoEnviado: eventoXml")) {
  console.log("[corrigir-fiscal] AVISO: não achei o retorno do cancelamento da NF-e.");
}
// rev.52: endereços da SVRS errados na biblioteca (eventos de cancelamento e consulta de protocolo).
// Oficiais: .../ws/recepcaoevento/recepcaoevento4.asmx e .../ws/NfeConsulta/NfeConsulta4.asmx
for (const [velho, novo] of [
  [
    "svrs.rs.gov.br/ws/RecepcaoEvento/Recepcionamento.asmx",
    "svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx",
  ],
  ["svrs.rs.gov.br/ws/NfeConsulta/NfeConsultaNDD.asmx", "svrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx"],
]) {
  const vezes = antes.split(velho).length - 1;
  if (vezes > 0) {
    antes = antes.split(velho).join(novo);
    mudou = true;
    console.log(
      `[corrigir-fiscal] endereço da SVRS corrigido (${novo.split("/").pop()}) em ${vezes} lugar(es).`,
    );
  }
}
if (mudou) writeFileSync(arquivo, antes);
