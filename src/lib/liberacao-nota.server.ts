// rev.73: quando a nota (NF-e/NFS-e) de uma venda pode ser emitida.
// Regra: só depois do pagamento confirmado (1ª parcela recebida, ou a venda toda).
// Exceção: cliente com CNPJ + forma Boleto com prazo de 10, 15 ou 20 dias ou parcelado (rev.74) — a empresa precisa
// da nota para pagar.

export const PRAZOS_BOLETO = [10, 15, 20];
export const ehBoleto = (forma) =>
  String(forma ?? "")
    .trim()
    .toLowerCase() === "boleto";

export async function liberacaoNota(sql, orc) {
  const doc = String(orc.cliente_doc ?? "").replace(/\D/g, "");
  const prazo = Number(orc.prazo_dias) || 0;
  if (doc.length === 14 && ehBoleto(orc.pagamento) && PRAZOS_BOLETO.includes(prazo))
    return { liberado: true, motivo: `Boleto ${prazo} dias para empresa` };
  // rev.74: boleto parcelado para empresa também libera (a empresa precisa da nota para pagar as parcelas)
  if (doc.length === 14 && ehBoleto(orc.pagamento) && Number(orc.parcelas) > 1)
    return { liberado: true, motivo: `Boleto parcelado em ${Number(orc.parcelas)}x para empresa` };
  const titulos = await sql`
    select parcela, valor, valor_recebido, status from cd_contas_receber
    where orcamento_id = ${orc.id} and status <> 'cancelado' order by parcela`;
  if (!titulos.length) {
    // venda sem títulos (total zero ou anterior ao Financeiro): vale o pagamento marcado na venda
    return orc.pag_status === "pago"
      ? { liberado: true, motivo: "Venda paga" }
      : { liberado: false, motivo: "Aguardando confirmação do pagamento." };
  }
  if (titulos.every((t) => t.status === "pago")) return { liberado: true, motivo: "Venda paga" };
  const primeira = titulos.find((t) => Number(t.parcela) === 1);
  if (primeira?.status === "pago" && titulos.length > 1)
    return { liberado: true, motivo: "1ª parcela recebida" };
  return {
    liberado: false,
    motivo:
      titulos.length > 1
        ? "Aguardando o recebimento da 1ª parcela no Contas a Receber."
        : "Aguardando a confirmação do pagamento no Contas a Receber.",
  };
}
