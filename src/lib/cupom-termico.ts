// rev.58: cupom da NF-e/NFS-e para impressora térmica (bobina de 80 mm ou 58 mm).
// Resumo da nota: emitente, número, cliente, itens, totais, pagamento, chave de acesso e
// QR Code da consulta (NFS-e). Gerado como HTML e impresso pelo navegador.

const esc = (valor) =>
  String(valor ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const brl = (n) =>
  Number(n || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtd = (n) => Number(n || 0).toLocaleString("pt-BR", { maximumFractionDigits: 4 });
function doc(valor) {
  const d = String(valor ?? "").replace(/[^0-9A-Za-z]/g, "");
  if (d.length === 14)
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  return d;
}
function dataHora(iso) {
  const data = new Date(iso);
  if (!iso || Number.isNaN(data.getTime())) return "";
  return data.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}
function fone(valor) {
  const d = String(valor ?? "");
  if (/^\d{10}$/.test(d)) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  if (/^\d{11}$/.test(d)) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  return d;
}
const blocos = (chave) => (String(chave ?? "").match(/.{1,4}/g) ?? []).join(" ");

export function htmlTermico(d, largura: 80 | 58 = 80): string {
  if (!d) return "";
  const estreita = largura === 58;
  const nome = d.tipo === "nfe" ? "NF-e" : "NFS-e";
  const titulo = d.tipo === "nfe" ? "DANFE SIMPLIFICADO" : "DANFSE SIMPLIFICADO";
  const linhaItens = (d.itens ?? [])
    .map(
      (item, i) => `
      <div class="item">
        <div>${i + 1}. ${esc(item.descricao)}</div>
        <div class="lin"><span>${qtd(item.qtd)} ${esc(item.unidade)} x ${brl(item.unitario)}</span><span>${brl(item.total)}</span></div>
      </div>`,
    )
    .join("");
  const tot = d.totais ?? {};
  const totais = [
    d.tipo === "nfe" ? ["Total dos produtos", tot.produtos] : ["Valor do serviço", tot.produtos],
    tot.desconto ? ["Desconto", -tot.desconto] : null,
    tot.frete ? ["Frete", tot.frete] : null,
  ]
    .filter(Boolean)
    .map(([rotulo, valor]) => `<div class="lin"><span>${rotulo}</span><span>${brl(valor)}</span></div>`)
    .join("");
  const pagamentos = (d.pagamentos ?? [])
    .map((p) => `<div class="lin"><span>${esc(p.forma)}</span><span>${brl(p.valor)}</span></div>`)
    .join("");
  const emitente = d.emitente ?? {};
  const dest = d.destinatario ?? {};
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${nome} ${esc(d.numero)}</title>
<style>
  @page { size: ${largura}mm auto; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: #fff; color: #000; }
  body { width: ${largura}mm; padding: 3mm ${estreita ? 2 : 3}mm 6mm;
    font: ${estreita ? 10 : 11.5}px/1.35 "Courier New", Courier, monospace; }
  .c { text-align: center; } .b { font-weight: bold; } .g { font-size: ${estreita ? 12 : 14}px; }
  .hr { border-top: 1px dashed #000; margin: 5px 0; }
  .lin { display: flex; justify-content: space-between; gap: 6px; }
  .lin span:last-child { white-space: nowrap; }
  .item { margin-bottom: 3px; }
  .aviso { border: 1px solid #000; padding: 2px; margin: 4px 0; }
  .chave { word-break: break-all; letter-spacing: .3px; }
  .qr { display: flex; justify-content: center; margin: 6px 0 2px; }
  .qr svg { width: ${estreita ? 30 : 36}mm; height: auto; }
  .p { font-size: ${estreita ? 9 : 10}px; }
</style></head><body>
  <div class="c b g">${esc(emitente.nome)}</div>
  <div class="c">CNPJ/CPF ${doc(emitente.doc)}${emitente.ie ? ` IE ${esc(emitente.ie)}` : ""}${emitente.im ? ` IM ${esc(emitente.im)}` : ""}</div>
  ${emitente.endereco ? `<div class="c">${esc(emitente.endereco)}</div>` : ""}
  ${emitente.contato ? `<div class="c">${esc(fone(emitente.contato))}</div>` : ""}
  <div class="hr"></div>
  <div class="c b">${titulo} - ${nome}</div>
  <div class="c">Nº ${esc(d.numero)}${d.serie ? ` Série ${esc(d.serie)}` : ""} · ${dataHora(d.emissao)}</div>
  ${d.homologacao ? `<div class="c b aviso">EMITIDA EM HOMOLOGAÇÃO - SEM VALOR FISCAL</div>` : ""}
  ${d.status === "cancelada" ? `<div class="c b aviso g">*** NOTA CANCELADA ***</div>` : ""}
  <div class="hr"></div>
  <div><span class="b">${d.tipo === "nfe" ? "DESTINATÁRIO" : "TOMADOR"}:</span> ${esc(dest.nome) || "CONSUMIDOR"}</div>
  ${dest.doc ? `<div>CPF/CNPJ ${doc(dest.doc)}</div>` : ""}
  <div class="hr"></div>
  <div class="b">${d.tipo === "nfe" ? "ITENS" : "SERVIÇO"}</div>
  ${linhaItens}
  <div class="hr"></div>
  ${totais}
  <div class="lin b g"><span>TOTAL</span><span>R$ ${brl(tot.total)}</span></div>
  ${pagamentos ? `<div class="hr"></div><div class="b">PAGAMENTO</div>${pagamentos}` : ""}
  <div class="hr"></div>
  <div class="c b">CHAVE DE ACESSO</div>
  <div class="c chave">${blocos(d.chave)}</div>
  ${d.protocolo ? `<div class="c">Protocolo ${esc(d.protocolo)}</div>` : ""}
  ${d.qrSvg ? `<div class="qr">${d.qrSvg}</div>` : ""}
  <div class="c p">${
    d.tipo === "nfe"
      ? "Consulte pela chave de acesso em www.nfe.fazenda.gov.br/portal"
      : "Consulte a autenticidade em www.nfse.gov.br (aponte a câmera para o QR Code)"
  }</div>
  <div class="hr"></div>
  <div class="c p">Documento auxiliar. Vale o XML autorizado.</div>
</body></html>`;
}
