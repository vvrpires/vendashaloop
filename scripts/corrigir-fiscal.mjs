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
const antes = readFileSync(arquivo, "utf8");
const errado = 'wsdlNamespace: "http://www.portalfiscal.inf.br/nfe/wsdl/NfeAutorizacao4"';
const certo = 'wsdlNamespace: "http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4"';
const total = antes.split(errado).length - 1;
if (total === 0) {
  console.log("[corrigir-fiscal] já está correto.");
} else {
  writeFileSync(arquivo, antes.split(errado).join(certo));
  console.log(`[corrigir-fiscal] namespace da NF-e corrigido em ${total} lugar(es).`);
}
