# Testes de segurança — Módulo Financeiro e Integrações Bancárias

Cada revisão do módulo registra aqui o que foi testado. Os testes chamam as server functions direto pela API
(fora da tela), com o token de sessão de cada usuário.

## rev.67 — Contas e Caixas, transferências, formas de pagamento, categorias

| Teste | Resultado |
|---|---|
| Vendedor (vend1) chama `listContas` e `transferir` pela API | **403** "Seu usuário não tem acesso a esta ação." |
| Vendedor + Almoxarifado (vend4) chama `listContas` e `transferir` | **403** |
| Financeiro (vend3) chama `listContas` e `transferir` | 200 (permitido) |
| Menu: Vendedor/Almoxarifado não veem "Contas e Caixas" | ok |
| Valor negativo, zero, texto e `1e400` na transferência | recusados ("precisa ser maior que zero" / "Valor inválido") |
| Origem = destino, conta inexistente, data `2026-13-45` | recusados |
| Caixa físico sem saldo suficiente | recusado com o saldo atual |
| `X'); drop table cd_contas_bancarias; --` na descrição | gravado como texto; tabela intacta (consulta parametrizada) |
| Cancelar transferência | os dois movimentos saem do saldo; cancelar de novo é recusado |
| Saldo | sempre calculado (inicial + movimentos não cancelados); nenhum saldo gravado que possa duplicar |
| Transferência trava as duas contas (`for update`, em ordem de id) dentro de uma transação | conferido no código |

## rev.68 — Contas a Receber

| Teste | Resultado |
|---|---|
| Vendedor (vend1) chama `listReceber` e `baixarReceber` pela API | **403** |
| Financeiro (vend3) chama `listReceber` | 200 (permitido) |
| Reenviar a mesma baixa de um título já quitado | recusado: "Este título já está quitado." |
| Baixa que abate mais que o saldo do título | recusado com o saldo atual |
| Juros negativos, valor zero/negativo | recusados |
| Baixa trava o título e a conta (`for update`) e grava movimento + baixa + título na mesma transação | conferido no código; estorno faz o caminho inverso |
| Cancelar venda com recebimento lançado | recusado: "Estorne as baixas antes de cancelar a venda." (antes o erro sumia sem aviso — corrigido) |
| Cancelar venda sem recebimento | títulos em aberto ficam "cancelado" com motivo |
| Mudar total/parcelas/forma de venda com recebimento | recusado; sem recebimento, as parcelas são refeitas |
| Título de venda | só é cancelado pela venda; valor e cliente não podem ser editados no Financeiro |
| Venda nova marcada como "Pago" | baixa automática na conta da forma de pagamento (Dinheiro → Caixa físico) |
