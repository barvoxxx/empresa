# Gestão empresarial

Aplicação estática em HTML, CSS e JavaScript, preparada para GitHub Pages e Firebase Authentication/Cloud Firestore.

## Estado

- Base: identidade visual, configuração, cadastro/login e aprovação de empresas.
- Painel inicial para empresas aprovadas, sem indicadores fictícios.
- Produtos, categorias, movimentações e alertas de estoque.
- Fornecedores e compras com confirmação transacional.
- Clientes, vendas pendentes, parcelas e recebimentos com baixa de estoque no primeiro pagamento.
- Financeiro com contas, pagamentos parciais, fluxo de caixa e saldos vencidos.
- Funcionários com situação ativa/desligada e histórico append-only. Funcionários não recebem login.
- Controle de ponto manual, correções auditadas e estimativas baseadas em parâmetros informativos por dia.
- Próximas etapas: salários e fechamento, tarefas e calendário, dashboard com indicadores reais, relatórios e histórico geral de atividades.

## Firebase

O arquivo `firebase-config.js` contém a configuração web pública do projeto. A API key web identifica o projeto e não substitui as regras de segurança. Não coloque senhas, chaves privadas ou credenciais de administrador neste repositório.

Para ativar cadastro e aprovação:

1. No Firebase Console, habilite o provedor de e-mail/senha no Authentication.
2. Crie o banco Cloud Firestore.
3. Cadastre o domínio de publicação do GitHub Pages nos domínios autorizados do Authentication.
4. Em Authentication, confirme que a conta de administrador existe e que o UID dela é `S6J5eugtrAgXTqeTVycwsSAGhH03`.
5. Publique o conteúdo de `firestore.rules` na aba **Regras** do Cloud Firestore antes de aceitar cadastros.
6. Hospede os arquivos em HTTPS, por exemplo, pelo GitHub Pages. Abertura direta por `file://` não funciona com módulos ES.

As empresas solicitam cadastro em `cadastro.html`; a solicitação é gravada como `pending`. O responsável pode entrar em `login.html` para consultar o status. O painel `admin.html` lista solicitações pendentes e permite aprovar (`active`) ou recusar (`rejected`). Após a aprovação, o login encaminha a empresa para `app.html`, que valida o status e exibe o painel inicial.

O painel `products.html` permite cadastrar/editar/excluir produtos e categorias, pesquisar e filtrar itens, consultar estoque mínimo e registrar entradas/saídas. As movimentações usam transações Firestore e ficam em histórico append-only. Produtos só podem ser excluídos com estoque zerado.

O painel `purchases.html` permite cadastrar fornecedores, montar compras pendentes e confirmá-las. A confirmação atualiza os produtos, registra movimentos e cria uma conta a pagar no módulo Financeiro na mesma transação idempotente; cada compra aceita até cinco produtos para respeitar os limites de acesso das regras do Firestore. Compras confirmadas antes desta integração aparecem para revisão, sem assumir automaticamente que continuam em aberto.

O painel `sales.html` cadastra clientes e vendas de até cinco produtos, com desconto, até doze parcelas, recebimentos parciais e histórico de pagamentos. A venda começa pendente; o primeiro recebimento verifica o estoque e, na mesma transação, registra a baixa e o pagamento. As regras exigem os movimentos de saída vinculados ao primeiro recebimento; recebimentos seguintes atualizam somente o saldo. Se faltar estoque, o recebimento não é confirmado. Os valores monetários são armazenados em centavos inteiros.

O painel `finance.html` registra contas a pagar e receber, classifica despesas fixas ou variáveis, suporta pagamentos parciais com histórico imutável, apresenta saldos vencidos e calcula o fluxo de caixa por período a partir de movimentos realizados. Vendas abertas aparecem como contas a receber e recebimentos confirmados são lidos do histórico da venda. A confirmação da compra cria uma conta a pagar uma única vez. Para despesas parceladas, registre uma conta por vencimento. O fluxo é de caixa, não uma apuração contábil ou tributária.

O painel `employees.html` cadastra, edita, pesquisa, desliga e reativa funcionários. Nome é obrigatório; salário é armazenado em centavos e carga horária em minutos, sem presumir regras trabalhistas. Cada alteração grava um evento imutável em `employeeHistory`; funcionários são registros internos e não têm autenticação ou conta de usuário.

O painel `attendance.html` permite registrar manualmente entrada, saída e intervalo, marcar uma falta com justificativa e corrigir registros mantendo snapshots imutáveis em `attendanceHistory`. Horas previstas e início esperado são configurados por registro; diferenças, atrasos e saldo mensal são estimativas informativas, sem regras trabalhistas presumidas. Horários devem pertencer ao mesmo dia, e dias sem lançamento não são presumidos como falta ou presença.

O acesso administrativo é autorizado pelas regras do Firestore para o UID definido acima. A checagem adicional em JavaScript serve somente à interface; não é a barreira de segurança. Proteja essa conta e a conta Google que pode publicar regras. O administrador poderá ver e alterar solicitações diretamente no Firestore também.

Não foram adicionadas Cloud Functions. Assim, não é necessário ativar o plano Blaze para a administração do painel, mas o uso do Firestore e do Authentication continua sujeito aos limites e preços vigentes do Firebase.

As regras liberam o cadastro, a leitura do próprio status da empresa, a administração das solicitações e o acesso isolado por empresa a produtos, categorias, estoque, fornecedores, compras, clientes, vendas, pagamentos, contas financeiras, funcionários, registros de ponto e respectivos históricos. Coleções dos demais módulos permanecem bloqueadas até serem implementadas e protegidas nas etapas correspondentes. O dashboard não apresenta indicadores fictícios.
