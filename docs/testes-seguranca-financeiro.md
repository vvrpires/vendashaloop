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
