# Testes de segurança — Módulo Financeiro e Integrações Bancárias

Relatório das revisões 67 a 72 (27/12/2026). Os testes chamam as server functions **direto pela API**
(fora da tela), reaproveitando a requisição real e trocando só o token de sessão pelo do usuário testado.
Usuários de teste: `vend1` e `vend4` (Vendedor + Almoxarifado), `vend3` (Financeiro), `vend2` (TI), `admin` (superadmin).

## Resumo por item pedido

| # | Requisito | Situação | Onde |
|---|---|---|---|
| 1 | Vendedor e Almoxarifado: **403** em todo endpoint do Financeiro e de Integrações | ✅ validado (matriz abaixo) | rev.72 |
| 1 | Financeiro usa as contas, mas **403** em credenciais/Integrações | ✅ validado | rev.71/72 |
| 1 | Front-end: telas fora do menu e "Sem acesso" pelo endereço | ✅ validado | rev.67–72 |
| 2 | Credenciais e tokens **criptografados** no banco (AES-256-GCM) | ✅ conferido no banco e no backup | rev.71/72 |
| 2 | Nunca em texto puro nas respostas (só `****1234`) | ✅ nenhuma resposta da API contém segredo | rev.71 |
| 2 | Nunca nos logs do servidor | ✅ log varrido: 0 ocorrências | rev.71/72 |
| 3 | Webhook sem token/assinatura válida: **401** | ✅ sem token, token errado e id de outra integração | rev.71 |
| 3 | **Idempotência** (mesmo webhook 2x ou ao mesmo tempo) | ✅ 5 iguais simultâneos = 1 baixa, 1 movimento | rev.71 |
| 4 | OFX: extensão, tamanho (5 MB), sem XXE/injeção | ✅ tela e API | rev.70 |
| 4 | OFX: reimportação bloqueada (FITID) | ✅ | rev.70 |
| 5 | Valores negativos/inválidos bloqueados | ✅ transferência, baixa, juros, duplicatas | rev.67–69 |
| 5 | Baixa duplicada em título pago/cancelado bloqueada | ✅ | rev.68/69 |
| 5 | Transações atômicas e travas (`for update`) ao mexer em saldo | ✅ conferido no código; saldo é sempre calculado | rev.67–71 |
| 5 | Consultas parametrizadas (sem SQL injection) | ✅ teste com `'); drop table ...` + revisão do código | rev.67/72 |

Detalhes de cada revisão abaixo.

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

## rev.69 — Contas a Pagar e duplicatas da Entrada de NF-e

| Teste | Resultado |
|---|---|
| Vendedor (vend1) e Vendedor+Almoxarifado (vend4) chamam `listPagar` e `baixarPagar` | **403** |
| Financeiro (vend3) | 200 (permitido) |
| XML com `<!DOCTYPE>`/`<!ENTITY SYSTEM "file:///etc/passwd">` (XXE) na Entrada de NF-e | recusado antes de ler: "XML com DOCTYPE/ENTITY não é aceito." |
| Duplicatas `<cobr><dup>` | 3 títulos com número, vencimento e valor da nota; soma diferente do total é recusada |
| Pagar com o caixa físico sem saldo | recusado com o saldo atual |
| Reenviar a baixa de título já pago | recusado: "Este título já está quitado." |
| Estornar a NF-e com duplicata paga | recusado: "Estorne os pagamentos antes." |
| Estornar o pagamento e depois a NF-e | títulos da nota ficam "cancelado" com o motivo do estorno |
| Título da NF-e | só é cancelado pelo estorno da nota; valor e fornecedor não mudam no Financeiro |
| Despesa fixa 12 meses; cancelar o mês 3 "e os próximos" | 10 cancelados, 2 ficam em aberto |

## rev.70 — Fluxo de Caixa e conciliação OFX

| Teste | Resultado |
|---|---|
| Vendedor (vend1) e Vendedor+Almoxarifado (vend4) chamam `fluxoCaixa` e `lerExtratoOfx` | **403** |
| Financeiro (vend3) | 200 (permitido) |
| OFX com `<!DOCTYPE>`/`<!ENTITY SYSTEM "file:///etc/passwd">` (tela e API) | recusado: "Extrato com DOCTYPE/ENTITY não é aceito." O leitor não usa parser XML (lê só as etiquetas conhecidas, sem entidades) |
| Arquivo `.txt` (tela e API) | recusado: "Envie um arquivo com extensão .ofx." |
| Arquivo maior que 5 MB (tela e API) | recusado: "O arquivo passa de 5 MB." |
| Lançamento sem FITID/data/valor; FITID repetido no mesmo arquivo | ignorados (contados como "sem dados válidos") |
| Reimportar o mesmo extrato | todos aparecem como "Já importado"; botão Conciliar fica desabilitado |
| Reenviar a conciliação pela API | recusado: "O lançamento ... já foi importado antes." (FITID único por conta em `cd_ofx_transacoes` e no livro-caixa) |
| Valores e datas da conciliação | lidos de novo do arquivo no servidor; a tela só manda a decisão (baixar/lançar/ignorar) |
| Conciliação | tudo numa transação: se um lançamento falha, nada é gravado |
| Sugestão de título | mesmo valor do saldo, vencimento até 5 dias; dois créditos iguais recebem títulos diferentes |

## rev.71 — Integrações Bancárias (Gestão de TI) e webhook

Testado contra um servidor que imita a API do Banco Inter (sandbox) com mTLS: sem certificado de cliente válido,
a conexão é recusada.

| Teste | Resultado |
|---|---|
| Financeiro (vend3), Vendedor (vend1), Vendedor+Almoxarifado (vend4) chamam `listIntegracoes` | **403**; a tela não aparece no menu |
| Financeiro usa a integração na conta | só vê nome, provedor e recursos (`opcoesIntegracao`), nunca credenciais |
| Respostas da API depois de criar, editar, testar e ativar | nenhuma contém Client ID/Secret, certificado ou chave; só `****1234` e "arquivo enviado" |
| Editar integração | segredos em branco mantêm o salvo; o campo mostra só `****0000 (deixe em branco para manter)` |
| Banco de dados | credenciais em JSON criptografado (AES-256-GCM, `v1:...`); token do webhook criptografado + hash SHA-256 |
| Log do servidor | nenhuma ocorrência do Client Secret, da chave privada, do token OAuth ou do token do webhook |
| Ativar sem teste, ou com teste anterior à última alteração | botão desabilitado e servidor recusa ("Teste a conexão antes de ativar") |
| Teste com segredo errado | "O Inter recusou as credenciais" (sem ecoar o segredo) |
| Webhook sem token / token errado / id de outra integração | **401** (mesma resposta, não revela quais ids existem; comparação em tempo constante) |
| Webhook GET, JSON inválido, corpo > 256 KB | 405 / 400 / 413 |
| Webhook válido (pago R$ 252,50 para saldo R$ 250,00) | título pago, R$ 2,50 como juros, cobrança "paga", 1 movimento |
| Mesmo webhook de novo; 5 webhooks iguais ao mesmo tempo | só 1 baixa e 1 movimento; os outros respondem "repetidos" (evento único por integração + índice único do evento no livro-caixa) |
| Pix de cobrança desconhecida | 200, ignorado, nada baixado |
| Segunda cobrança para o mesmo título | recusado: "Este título já tem cobrança emitida no banco." |
| Registrar webhook com o sistema em IP interno/HTTP | botão desabilitado e servidor recusa, com o motivo |

## rev.72 — Relatórios Financeiros e bateria final

### Matriz de acesso pela API (status HTTP)

| Endpoint | admin | vend1 (Vendedor+Almox.) | vend4 (Vendedor+Almox.) | vend3 (Financeiro) | vend2 (TI) |
|---|---|---|---|---|---|
| listContas | 200 | **403** | **403** | 200 | **403** |
| listTransferencias | 200 | **403** | **403** | 200 | **403** |
| listCategorias | 200 | **403** | **403** | 200 | **403** |
| listReceber | 200 | **403** | **403** | 200 | **403** |
| listPagar | 200 | **403** | **403** | 200 | **403** |
| baixarPagar | 200 | **403** | **403** | 200 | **403** |
| fluxoCaixa | 200 | **403** | **403** | 200 | **403** |
| lerExtratoOfx | 200 | **403** | **403** | 200 | **403** |
| relatorioFinanceiro | 200 | **403** | **403** | 200 | **403** |
| listIntegracoes | 200 | **403** | **403** | **403** | 200 |
| testarIntegracao | 200 | **403** | **403** | **403** | 200 |

(`baixarReceber`, `transferir` e as demais ações foram testadas nas revisões 67–71 com o mesmo resultado.)

### Outros itens

| Teste | Resultado |
|---|---|
| Backup portável com as tabelas novas | gerado e restaurado; contagens idênticas em 12 tabelas do Financeiro; registro criado depois do backup sumiu |
| Backup contém segredo em texto? | não (credenciais seguem criptografadas dentro do backup) |
| Revisão de SQL | todas as consultas usam parâmetros (`$1`, tagged template). Os únicos nomes montados no texto (`cd_contas_receber`/`cd_contas_pagar`) vêm de uma lista fixa, com checagem explícita |
| `console.*` no código novo | nenhum; erros do webhook não gravam o corpo recebido |
| Log do servidor após todos os testes | 0 ocorrências de Client Secret, chave privada, token OAuth ou token do webhook |
| Relatório financeiro | receitas, despesas e resultado pelas baixas; por categoria, por forma, por conta (transferências à parte) e inadimplência; imprimir e CSV |

### Pendente fora do ambiente de teste
- Teste com o **sandbox real do Banco Inter** (precisa das credenciais da aplicação no Internet Banking PJ).
- Webhook em produção exige endereço **HTTPS público** (domínio apontando para o IP fixo, porta 443).

## rev.75 — Banco Cora (Integração Direta)

Testado contra um servidor que imita a API da Cora (stage) com mTLS: sem o certificado de cliente, a conexão é recusada.

| Teste | Resultado |
|---|---|
| Testar Conexão (token só com Client ID + mTLS, depois `GET /endpoints/`) | ok; ativar só depois do teste |
| Boleto com Pix de R$ 120,00 | emitido com `Idempotency-Key` (UUID derivado da cobrança: reenviar não duplica na Cora); linha digitável e Pix copia e cola na tela |
| Segunda cobrança para o mesmo título | recusado |
| Cobrança de R$ 3,00 | recusado antes de chamar a Cora (mínimo R$ 5,00) |
| Webhook com token errado | **401** |
| Aviso com o id de uma cobrança que não é nossa | ignorado, sem nenhuma consulta à Cora |
| Aviso antes do pagamento | o sistema consulta a Cora, vê OPEN e não baixa nada |
| Aviso depois do pagamento | consulta a Cora, vê PAID e R$ 120,00: 1 baixa na conta ligada à integração |
| Mesmo aviso repetido (sem corpo ou com JSON) | "repetido": nenhuma baixa nem movimento a mais |
| O aviso da Cora pode vir sem corpo | o id vem do cabeçalho `webhook-resource-id`; status, valor e data sempre vêm da consulta na API, nunca do aviso |
| Log do servidor | 0 ocorrências do Client ID e do token da Cora |

## rev.76 — Quem confirma o recebimento

Regra: o vendedor só salva a venda como paga em forma **recebida no balcão** (Dinheiro, Cartão de Crédito/Débito na maquininha; configurável em Contas e Caixas › Formas de pagamento). Essa baixa fica **a conferir** até o Financeiro conferir. Pix, boleto e transferência só ficam pagos pelo aviso do banco ou pela baixa do Financeiro.

| Teste | Resultado |
|---|---|
| Vendedor (vend4), venda em PIX: opção "Pago" na tela | desabilitada, com o aviso "Pix, boleto e transferência ficam pagos pelo aviso do banco ou pelo Financeiro" |
| Forçar "Pago" em PIX pela tela e pela API | recusado no servidor: "Venda em PIX não pode ser salva como paga pelo vendedor…" |
| Editar venda PIX já salva e reenviar com "pago" pela API | status de pagamento continua "aberto" (antes da rev.76 o campo podia ficar "pago" sem baixa; agora vem sempre dos títulos) |
| Vendedor, venda em Dinheiro como paga | salva; baixa no Caixa físico marcada "a conferir" |
| Conferência de caixa (admin/Financeiro) | lista por data, forma, conta e vendedor, com totais; "Marcar como conferido" grava data e quem conferiu |
| Reenviar a mesma conferência | nada muda (só confere o que ainda está a conferir) |
| Vendedor chama `listConferencia` e `conferirBaixas` pela API | **403** |

## rev.77 — Pedido de pagamento ao confirmar a venda

Cada forma de pagamento diz se parcela (Só à vista / Parcela / Parcela só p/ empresa) e o que o sistema faz ao confirmar a venda (Gerar Pix, Gerar boleto(s), Mostrar dados da conta, Nada a gerar). Padrão: PIX, Cartão de Débito e Dinheiro só à vista; Cartão de Crédito e Boleto parcelam; Transferência parcela só para CNPJ.

| Teste | Resultado |
|---|---|
| Vendedor confirma venda em PIX | Pix gerado no banco da conta da forma; QR Code e copia e cola na tela da venda |
| Integração Inter sem chave Pix | aviso na tela: "Cadastre a chave Pix na integração para gerar Pix imediato." (venda fica salva; botão "Gerar Pix" depois) |
| Aviso de pagamento do banco (Pix) | venda paga, cobrança "paga", nota **Liberada: Venda paga** na Emissão |
| Boleto 3x para CNPJ | 3 boletos (com Pix) emitidos na confirmação, um por vencimento |
| Transferência | mostra banco, agência e conta da conta da forma; CPF: parcelas bloqueadas ("parcelada só para cliente com CNPJ"); CNPJ: 2x aceito |
| Dinheiro | só à vista; nada a gerar (recebido no balcão) |
| PIX 3x forçado pela API | recusado: "PIX não pode ser parcelado…" |
| Mudar o total de venda com Pix/boleto emitido (API) | recusado: "Esta venda já tem Pix ou boleto emitido no banco…" |
| Cancelar venda | cobranças em aberto ficam "cancelada" no sistema (aviso de pagamento posterior não dá baixa) |
| Outro vendedor chama `pagamentoVenda`/`solicitarPagamento` da venda | recusado: "Esse orçamento é de outro usuário." |
| Valor, cliente e parcelas da cobrança | sempre lidos dos títulos no servidor; a tela só manda o número da venda |

## rev.78 — InfinitePay (Link de Pagamento: Pix ou cartão em até 12x)

Testado contra um servidor que imita a API do Checkout Integrado (`POST /links`, `POST /payment_check`). A InfinitePay não tem ambiente de teste: o teste real é um link de R$ 1,00.

| Teste | Resultado |
|---|---|
| Testar Conexão com o checkout desligado na conta | mensagem: "O Checkout Integrado está desligado na InfinitePay. Ligue \"Habilitar checkout integrado\"…" |
| Testar Conexão com a InfiniteTag certa (`$` é removido) | ok; ativar só depois do teste |
| Chave de API (opcional) | vai no header `X-Api-Key`; aparece mascarada (`****este`); 0 ocorrências no log do servidor |
| Venda em "Link de Pagamento" (vendedor) | link criado na confirmação; quadro mostra o link, QR Code do link, Copiar e Abrir |
| Cartão de Crédito configurado como "Gerar link" | parcelas da venda bloqueadas ("o cliente parcela no cartão no link"); 1 título só |
| Valor e descrição do link | lidos do título no servidor (`price` em centavos); `order_nsu` único por link |
| Aviso com pedido que não é nosso | ignorado sem consultar a InfinitePay |
| Aviso falso (transação/slug que não pagou) | `payment_check` devolve não pago: nenhuma baixa |
| Aviso real (após pagamento) | conferido no `payment_check`: baixa de R$ 50,00 na conta ligada; venda paga; nota **Liberada** |
| Aviso repetido | "repetido", sem baixa a mais |
| Aviso quando nenhuma conta está ligada à integração | **503** e nada gravado (o banco reenvia); depois de ligar a conta, o reenvio dá baixa |
| Webhook com token errado | **401** |
| Regressão Inter (Pix) e Cora (boleto) | aviso, baixa e repetido como antes |

## rev.79 — Assistente de primeira configuração e Situação da instalação

| Teste | Resultado |
|---|---|
| Superadmin entra numa instalação nova (sem conclusão registrada) | vai direto para **Primeira configuração** (passo 1) |
| Passos | 1. Empresa · 2. Certificado A1 · 3. Contas e caixas · 4. Formas de pagamento · 5. **Bancos** · 6. E-mail · 7. Teste final; cada passo é a tela de sempre (mesmas regras e permissões) |
| Passos 3 e 4 | mostram só a aba do passo (sem Transferências/Categorias) |
| Teste final com empresa sem endereço e certificado de outro CNPJ | "Pendente" nos dois, com **Corrigir** que abre o passo; **Concluir** recusado com a lista das pendências |
| Certificado da mesma raiz de CNPJ (matriz/filial) | aviso, não bloqueia |
| Concluir com os obrigatórios em ordem | gravado; novo login vai para o Painel |
| **Fazer depois** | vai para o Painel e não volta a abrir sozinho até fechar o navegador |
| Instalação já em uso (empresa com CNPJ) ao atualizar | marcada como configurada pela migration 0043: não abre o assistente sozinha |
| Gestão de TI › **Situação da instalação** | mesmas checagens (empresa, certificado, contas, formas, bancos, e-mail, HTTPS público, equipe) e botão Abrir assistente |
| Vendedor | não é redirecionado; tela sem acesso; API `situacaoInstalacao` recusada: "Apenas o administrador do sistema vê a situação da instalação." |

## rev.80 — Cora: "Bank slip not registered in CIP"

A Cora registra o boleto na CIP (câmara dos bancos), que recusa CPF/CNPJ inválido e endereço incompleto, inclusive no ambiente de teste. A mesma recusa também acontece por instabilidade passageira da Cora.

| Teste (boleto Cora) | Resultado |
|---|---|
| Cliente com CPF inválido | recusado antes de chamar a Cora: "O CPF do cliente (…) é inválido. Corrija no cadastro." |
| Cliente sem rua, número e bairro | recusado antes de chamar a Cora: "…Falta no cadastro: rua, número, bairro." (antes o boleto ia sem endereço e a CIP recusava) |
| Cora recusa 2 vezes por CIP e aceita na 3ª | boleto emitido (3 tentativas, chave de idempotência nova em cada uma; nenhum boleto em dobro) |
| Cora recusa sempre por CIP | mensagem explicando que os dados passaram na conferência e que é instabilidade da Cora |
| Cliente completo e válido | boleto emitido na 1ª tentativa, com o endereço completo |
| Pix na Cora | continua sem exigir endereço (só CPF/CNPJ válido e nome) |

## rev.81 — Multa e juros por atraso conforme a lei

Regras: cliente CPF (consumo) multa até 2% (CDC, art. 52, § 1º) e juros combinados até o dobro da taxa legal; cliente CNPJ, o combinado (multa até o valor da dívida, CC art. 412). Sem taxa combinada: taxa legal (CC art. 406, Lei 14.905/2024), juros simples pro rata die. Taxa legal = max[(Fator Selic do mês anterior, 8 casas / (1 + IPCA-15 do mês anterior)) − 1; 0] (Resolução CMN 5.171/2024), buscada no SGS do Banco Central (séries 11 e 7478).

| Teste | Resultado |
|---|---|
| Fórmula da taxa legal contra os comunicados do BC | dez/2025: 0,851001% (igual); mai/2026: 0,198293% (igual) |
| Atualizar pelo Banco Central | dez/2026: 0,747751% ao mês, referência 12/2026 |
| Taxa digitada (BC fora do ar) | gravada como "digitada" |
| Multa CPF 3% | recusado: "não pode passar de 2% (CDC, art. 52, § 1º)" |
| Juros CPF fixo 1,5% com taxa legal 0,612345% | recusado: "não podem passar do dobro da taxa legal (… = 1,22469% ao mês)" |
| Juros CPF fixo 1,2% | aceito |
| Vendedor salva multa/juros pela API | **403** |
| Baixa de título CPF R$ 100 com 30 dias de atraso (taxa legal 0,612345%) | sugere multa 2,00 e juros 0,61, com o cálculo na tela |
| Baixa de título CNPJ R$ 100 com 30 dias (juros 1% a.m.) | sugere multa 2,00 e juros 1,00 |
| Desconto sem motivo | recusado: "Informe o motivo do desconto." |
| Desconto com motivo | gravado: valor 102,00 = 100 + multa 2,00 + juros 0,61 − desconto 0,61 (motivo no histórico) |
| Boleto Inter (CPF) | `multa {PERCENTUAL, 2}` e `mora {TAXAMENSAL, 0.61}` no corpo |
| Boleto Cora (CNPJ) | `fine {rate: 2}` e `interest {rate: 1}` (a Cora aceita até 1% a.m.) |
| Aviso de pagamento da Cora com R$ 52,50 num boleto de R$ 50 | baixa separada: multa 1,00 (2%) e juros 1,50; título pago |
| Erro na geração da cobrança | a mensagem diz o que foi tentado (Pix, boleto ou link), o banco e a forma da venda |

## rev.82 — Passo Bancos do assistente com a Cora testada

Causa: a forma "Link de Pagamento" (criada ativa na rev.78) gera link pela InfinitePay; sem InfinitePay, a checagem de Bancos ficava em "Atenção" mesmo com a Cora conectada.

| Teste | Resultado |
|---|---|
| Só a Cora ativa, Link de Pagamento ativa | passo 5 mostra no topo: "Atenção: Formas que geram cobrança sem banco ligado à conta: Link de Pagamento. Ligue … ou desative a forma …" |
| Migration 0045 sem InfinitePay e sem venda em Link de Pagamento | forma desativada |
| Com venda já feita em Link de Pagamento | forma mantida (não mexe em quem já usa) |
| Link de Pagamento desativada | passo 5 "Em ordem: CORA PJ" e ✓ na lista |
| Cada passo do assistente | mostra no topo o resultado da checagem daquele passo, com o motivo e "Conferir de novo" |

## rev.83 — Trocar o banco do Pix

Causa: quando a conta da forma PIX tinha uma integração **inativa** (ou que não gera Pix), o sistema usava calado a única outra integração ativa que gerasse Pix, e continuava mostrando o banco antigo.

| Teste | Resultado |
|---|---|
| Venda PIX gerada na Cora; forma PIX passa para a conta do Inter com o Inter **inativo** | painel não mostra mais "banco: CORA"; mostra "A integração INTER PJ, ligada à conta CONTA PJ INTER, está inativa. Teste e ative…" |
| Nova venda PIX nessa situação | não gera na Cora; mostra o mesmo motivo |
| Inter ativado; reabre a venda com o Pix da Cora em aberto | "Este Pix foi gerado na CORA PJ, mas o banco da forma PIX agora é a INTER PJ." + botão **Gerar novo Pix na INTER PJ** |
| Clicar no botão | Pix novo do Inter com QR; o da Cora fica "cancelada" no sistema (vence sozinho no banco) |
| Banco novo recusa o Pix | o Pix antigo volta a valer no sistema |
| Boleto emitido em outro banco | só o aviso: cancelar no banco de origem antes de emitir outro (não troca sozinho) |
| Cada parcela | mostra "Gerado na <banco>" |
| Situação da instalação › Bancos com a integração da conta inativa | "Formas sem banco para gerar a cobrança: PIX (A integração INTER PJ … está inativa…)" |
