export interface WelcomeQuickField {
  key: string;
  label: string;
  placeholder: string;
}

export interface WelcomeQuickMessage {
  id: string;
  label: string;
  text: string;
  fields?: WelcomeQuickField[];
}

/** Mensagens do fluxo de boas-vindas NEXUS (crédito / documentos). */
export const WELCOME_QUICK_MESSAGES: WelcomeQuickMessage[] = [
  {
    id: 'welcome',
    label: 'Boas-vindas',
    text: `Olá! 👋

Seja bem-vindo(a)

Será um prazer atendê-lo(a).

Nosso atendimento é *automatizado*. Siga as opções para uma melhor experiência.

😊 Para darmos início, por favor, informe seu *nome completo*.`,
  },
  {
    id: 'ask_city',
    label: 'Pedir cidade',
    text: `Obrigado, {nome}! 😊

Agora informe a *cidade* onde você mora.`,
  },
  {
    id: 'ask_cpf',
    label: 'Pedir CPF',
    text: `Perfeito! Cidade registrada: *{cidade}* ✅

Agora informe seu *CPF* (somente números).`,
  },
  {
    id: 'ask_regime',
    label: 'CLT, CNPJ, público ou autônomo',
    text: `Perfeito!

Você trabalha em regime *CLT*, ou possui *CNPJ ativo*?

Digite *1* — *CLT*
Digite *2* — *CNPJ*
Digite *3* — *Funcionário Público*
Digite *4* — *Autônomo sem CNPJ*`,
  },
  {
    id: 'ask_cnpj',
    label: 'Pedir CNPJ',
    text: `Perfeito!

Agora informe o *CNPJ* da empresa (somente números).`,
  },
  {
    id: 'ask_profession',
    label: 'Pedir profissão',
    text: `Perfeito!

Qual é a sua *profissão*?`,
  },
  {
    id: 'ask_carteira',
    label: 'Registro CLT',
    text: `Perfeito!

Há quanto tempo você possui *registro vigente*?

Digite *1* — *Menos de 6 meses de registro vigente*
Digite *2* — *6 meses ou mais de registro vigente*
Digite *3* — *Não possui registro no momento*`,
  },
  {
    id: 'ask_cnpj_continuidade',
    label: 'CNPJ (continuidade)',
    text: `Perfeito! Vamos seguir com *CNPJ ativo*. 🏢

Informe o *CNPJ* da empresa (somente números).`,
  },
  {
    id: 'ask_cnpj_obrigatorio',
    label: 'CNPJ (sem carteira)',
    text: `Sem *carteira assinada*, para continuar precisamos do *CNPJ*. 🏢

Informe o *CNPJ* da empresa (somente números).
Digite *0* se você *não possui CNPJ*.`,
  },
  {
    id: 'reject_city',
    label: 'Reprovação — cidade',
    text: `Agradecemos o seu interesse! 🙏

No momento *não atendemos* a cidade informada.

Quando estivermos disponíveis na sua região, será um prazer reavaliar a sua solicitação.

Obrigado pela compreensão!`,
  },
  {
    id: 'reject_no_income',
    label: 'Reprovação — sem carteira/CNPJ',
    text: `Agradecemos o seu interesse! 🙏

Neste momento *não foi possível seguir* com a sua solicitação, pois é necessário ter *carteira assinada* ou *CNPJ*.

Pedimos que tente novamente quando atender a um desses requisitos.

Obrigado pela compreensão!`,
  },
  {
    id: 'greeting_menu',
    label: 'Solicitar Crédito',
    text: `Prazer em falar com você, {nome}!

Digite *1* para *Solicitar Crédito* 💰`,
  },
  {
    id: 'option_loan',
    label: 'Opções de crédito',
    text: `Ótimo! 💰

Escolha a opção de crédito desejada:

*Opção 1*
Crédito de *R$ 1.000* (*apenas com avalista*)

*Opção 2*
Crédito de *R$ 500* (*sem avalista*)

Digite *1* ou *2*.`,
  },
  {
    id: 'loan_explain_1000',
    label: 'Explicação crédito R$ 1.000',
    text: `### Exemplo para um crédito de *$1.000*

⚠️ *Importante:* o crédito de *R$ 1.000* é *apenas com avalista*.

Na data de vencimento, você poderá escolher uma das *3 opções de pagamento*:

*1. Quitar a dívida*
• Pagamento do valor total: *$1.300* (*$1.000 de crédito + $300 de aluguel*).
• Após esse pagamento, a dívida é encerrada.

*2. Pagar o aluguel e amortizar parte do crédito*
• Pague os *$300 de aluguel* e acrescente qualquer valor para reduzir o saldo do crédito.
• Quanto maior o valor amortizado, menor será o saldo devedor.
• No próximo vencimento, o aluguel será calculado sobre o saldo restante, reduzindo o valor do aluguel a pagar.

*3. Pagar somente o aluguel*
• Pague apenas os *$300 de aluguel*.
• O crédito de *$1.000* permanece em aberto.
• O vencimento é prorrogado por mais *30 dias* e, na próxima data de vencimento, a quitação total continuará sendo de *$1.300* (caso não tenha havido amortização do crédito).

---

👤 *O que é avalista?*

Avalista é a pessoa que garante o pagamento de uma dívida de empréstimo e assume a obrigação de pagar caso quem pegou o dinheiro não pague.

*Responsabilidade direta:* o avalista responde pelo débito da *mesma forma* que o devedor principal.`,
  },
  {
    id: 'loan_explain_500',
    label: 'Explicação crédito R$ 500',
    text: `### Exemplo para um crédito de *$500*

Na data de vencimento, você poderá escolher uma das *3 opções de pagamento*:

*1. Quitar a dívida*
• Pagamento do valor total: *$700* (*$500 de crédito + $200 de aluguel*).
• Após esse pagamento, a dívida é encerrada.

*2. Pagar o aluguel e amortizar parte do crédito*
• Pague os *$200 de aluguel* e acrescente qualquer valor para reduzir o saldo do crédito.
• Quanto maior o valor amortizado, menor será o saldo devedor.
• No próximo vencimento, o aluguel será calculado sobre esse novo saldo, resultando em um valor menor.

*3. Pagar somente o aluguel*
• Pague apenas os *$200 de aluguel*.
• O crédito de *$500* permanece em aberto.
• O vencimento é prorrogado por mais *30 dias* e, na próxima data de vencimento, a quitação total continuará sendo de *$700* (caso não tenha havido amortização do crédito).`,
  },
  {
    id: 'ask_docs_confirm_1000',
    label: 'Confirmar docs R$ 1.000',
    text: `Para darmos continuidade à sua solicitação de *R$ 1.000*, precisamos dos documentos do *solicitante* e do *avalista*.

Você confirma que pode enviá-los agora?

Digite *1* para *sim* e seguir com a lista de documentos.
Digite *2* para falar com um atendente.`,
  },
  {
    id: 'ask_documents_1000',
    label: 'Docs solicitante + avalista',
    text: `Para analisar sua solicitação de *R$ 1.000* (com avalista), envie os documentos abaixo *nesta conversa*:

*📋 Documentos do solicitante*
📄 *RG ou CNH*
🏠 *Comprovante de endereço*
🏢 *Endereço e telefone do local de trabalho*
💰 *Comprovante de renda* (ou extrato bancário dos últimos 3 meses)
📸 *Fotos do local de trabalho*
🧾 *CNPJ* (se empresário ou autônomo)
📘 *Carteira de trabalho (PDF)*

*👤 Documentos do avalista* (obrigatório)
📄 *RG ou CNH*
🏠 *Comprovante de endereço*
🏢 *Endereço e telefone do local de trabalho*
💰 *Comprovante de renda* (ou extrato bancário dos últimos 3 meses)
📸 *Fotos do local de trabalho*
🧾 *CNPJ* (se empresário ou autônomo)
📘 *Carteira de trabalho (PDF)*
📱 *Nome completo e telefone do avalista*

Quando terminar de enviar *tudo* (solicitante + avalista), digite *1* para confirmar.`,
  },
  {
    id: 'ask_docs_confirm',
    label: 'Confirmar documentos (R$ 500)',
    text: `Para darmos continuidade à sua solicitação, precisamos dos seus *documentos*.

Você confirma que pode enviá-los agora?

Digite *1* para *sim* e seguir com a lista de documentos.
Digite *2* para falar com um atendente.`,
  },
  {
    id: 'ask_documents',
    label: 'Lista de documentos (R$ 500)',
    text: `Para analisar sua solicitação, envie os documentos abaixo *nesta conversa*:

📄 *RG ou CNH*
🏠 *Comprovante de endereço*
🏢 *Endereço e telefone do local de trabalho*
💰 *Comprovante de renda* (ou extrato bancário dos últimos 3 meses)
📸 *Fotos do local de trabalho*
🧾 *CNPJ* (se empresário ou autônomo)
📘 *Carteira de trabalho (PDF)*
📱 *Nome completo e telefone do contato de emergência* (obrigatório — opção sem avalista)

Quando terminar de enviar tudo, digite *1* para confirmar.`,
  },
  {
    id: 'docs_under_review',
    label: 'Em análise financeira',
    text: `✅ Recebemos sua solicitação!

Seus dados e documentos estão em *análise pelo setor financeiro*.

Em breve você receberá o *resultado da análise*.

Obrigado pela paciência, {nome}! 😊`,
  },
  {
    id: 'docs_review_handoff',
    label: 'Encaminhar ao financeiro',
    text: `Encaminhamos sua solicitação ao financeiro.

⏳ Assim que a análise for concluída, retornaremos o contato.`,
  },
  {
    id: 'option_handoff',
    label: 'Falar com atendente',
    text: `Sem problemas!

Estamos encaminhando sua solicitação para um de nossos especialistas.

⏳ Aguarde alguns instantes. Você será atendido em breve.`,
  },
  {
    id: 'credit_approval',
    label: 'Crédito aprovado (vídeo)',
    text: `Parabéns! Seu crédito foi *aprovado*! 🎉

Agora, para finalizar seu crédito, precisamos de um *vídeo* seu confirmando a solicitação.

No vídeo deve conter:
• Seu *nome completo*
• Seu *CPF*
• Seu *endereço*
• Que você se responsabiliza pelo pagamento do crédito no valor aprovado

Após isso, teremos a *assinatura do contrato e da promissória*, onde um de nossos representantes irá até você para realizar a assinatura dos documentos.

O pagamento será realizado via *PIX* logo após a assinatura do documento.`,
  },
  {
    id: 'credit_video_received',
    label: 'Vídeo recebido',
    text: `✅ *Vídeo recebido!*

Em breve um de nossos representantes entrará em contato para agendar a visita e a *assinatura do contrato e da promissória*.

Obrigado!`,
  },
  {
    id: 'credit_rejection',
    label: 'Crédito reprovado',
    text: `Agradecemos o seu interesse e o envio da documentação. 🙏

Neste momento, *não foi possível aprovar* o seu crédito.

Pedimos que tente novamente em *alguns meses*. Será um prazer reavaliar a sua solicitação.

Obrigado pela compreensão!`,
  },
];

/** Mensagens do fluxo PJ (conexão Atendimento Nexus Oficial / Nexus Atendimento). */
export const WELCOME_PJ_QUICK_MESSAGES: WelcomeQuickMessage[] = [
  {
    id: 'welcome',
    label: 'Boas-vindas PJ',
    text: `Olá! 👋

Seja bem-vindo(a)

Será um prazer atendê-lo(a). 😊

Este canal é exclusivo para *pessoa jurídica (CNPJ)*.

Para começarmos, por favor, informe seu *nome completo*.`,
  },
  {
    id: 'ask_city',
    label: 'Pedir cidade (Franca e região)',
    text: `Obrigado, {nome}! 😊

Agora informe a *cidade* da empresa.

Atendemos *Franca e região*:
Franca, Batatais, Cristais Paulista, Patrocínio Paulista, Restinga, Ribeirão Corrente, São José da Bela Vista, Claraval e Ibiraci.`,
  },
  {
    id: 'reject_city',
    label: 'Reprovação — cidade',
    text: `Agradecemos o seu interesse! 🙏

No momento este canal atende *Franca e cidades vizinhas*:
Franca, Batatais, Cristais Paulista, Patrocínio Paulista, Restinga, Ribeirão Corrente, São José da Bela Vista, Claraval e Ibiraci.

Quando estivermos disponíveis na sua região, será um prazer reavaliar a sua solicitação.

Obrigado pela compreensão!`,
  },
  {
    id: 'ask_cnpj',
    label: 'Pedir CNPJ',
    text: `Perfeito! Cidade registrada: *{cidade}* ✅

Agora informe o *CNPJ* da empresa (somente números).`,
  },
  {
    id: 'ask_atividade',
    label: 'Atividade da empresa',
    text: `Perfeito!

Qual é a *atividade da sua empresa*?`,
  },
  {
    id: 'ask_tempo_cnpj',
    label: 'Tempo de CNPJ',
    text: `Há quanto tempo o *CNPJ* está ativo?

Digite *1* — *Menos de 6 meses*
Digite *2* — *6 meses ou mais*`,
  },
  {
    id: 'invalid_tempo_cnpj',
    label: 'Inválido — tempo CNPJ',
    text: `❌ Opção inválida.

Digite *1* — Menos de 6 meses
Digite *2* — 6 meses ou mais`,
  },
  {
    id: 'ask_fatura',
    label: 'Faturamento mensal',
    text: `Qual a *média de faturamento* mensal da empresa?

Digite *1* — *R$ 0 a R$ 10 mil*
Digite *2* — *R$ 10 mil a R$ 60 mil*
Digite *3* — *Acima de R$ 60 mil*`,
  },
  {
    id: 'invalid_fatura',
    label: 'Inválido — faturamento',
    text: `❌ Opção inválida.

Digite *1* — R$ 0 a R$ 10 mil
Digite *2* — R$ 10 mil a R$ 60 mil
Digite *3* — Acima de R$ 60 mil`,
  },
  {
    id: 'ask_email',
    label: 'Pedir e-mail',
    text: `Informe um *e-mail para contato* (obrigatório).`,
  },
  {
    id: 'ask_company_address',
    label: 'Endereço da empresa',
    text: `Agora informe o *endereço completo da empresa*.`,
  },
  {
    id: 'ask_company_phone',
    label: 'Telefone da empresa',
    text: `Informe o *telefone da empresa* (com DDD).`,
  },
  {
    id: 'greeting_menu',
    label: 'Solicitar Crédito',
    text: `Prazer em falar com você, {nome}!

Digite *1* para *Solicitar Crédito* 💰`,
  },
  {
    id: 'invalid_option',
    label: 'Inválido — solicitar crédito',
    text: `❌ Opção inválida.

Digite *1* para *Solicitar Crédito* 💰`,
  },
  {
    id: 'option_loan',
    label: 'Opções de crédito PJ',
    text: `Ótimo! 💰

Escolha a opção de crédito desejada:

*Opção 1*
Crédito de *R$ 500* (*sem avalista*)

*Opção 2*
Crédito de *R$ 1.000* (*sem avalista*)

*Opção 3*
Crédito de *R$ 2.000* (*com avalista* — PF ou PJ)

Digite *1*, *2* ou *3*.`,
  },
  {
    id: 'invalid_loan_option',
    label: 'Inválido — opção de crédito',
    text: `❌ Opção inválida.

Digite apenas:

1️⃣ - Crédito de R$ 500 (*sem avalista*)
2️⃣ - Crédito de R$ 1.000 (*sem avalista*)
3️⃣ - Crédito de R$ 2.000 (*com avalista*)`,
  },
  {
    id: 'loan_explain_500',
    label: 'Explicação crédito R$ 500',
    text: `### Exemplo para um crédito de *$500*

Na data de vencimento, você poderá escolher uma das *3 opções de pagamento*:

*1. Quitar a dívida*
• Pagamento do valor total: *$700* (*$500 de crédito + $200 de aluguel*).
• Após esse pagamento, a dívida é encerrada.

*2. Pagar o aluguel e amortizar parte do crédito*
• Pague os *$200 de aluguel* e acrescente qualquer valor para reduzir o saldo do crédito.
• Quanto maior o valor amortizado, menor será o saldo devedor.
• No próximo vencimento, o aluguel será calculado sobre esse novo saldo, resultando em um valor menor.

*3. Pagar somente o aluguel*
• Pague apenas os *$200 de aluguel*.
• O crédito de *$500* permanece em aberto.
• O vencimento é prorrogado por mais *30 dias* e, na próxima data de vencimento, a quitação total continuará sendo de *$700* (caso não tenha havido amortização do crédito).`,
  },
  {
    id: 'loan_explain_1000',
    label: 'Explicação crédito R$ 1.000',
    text: `### Exemplo para um crédito de *$1.000*

Na data de vencimento, você poderá escolher uma das *3 opções de pagamento*:

*1. Quitar a dívida*
• Pagamento do valor total: *$1.300* (*$1.000 de crédito + $300 de aluguel*).
• Após esse pagamento, a dívida é encerrada.

*2. Pagar o aluguel e amortizar parte do crédito*
• Pague os *$300 de aluguel* e acrescente qualquer valor para reduzir o saldo do crédito.
• Quanto maior o valor amortizado, menor será o saldo devedor.
• No próximo vencimento, o aluguel será calculado sobre o saldo restante, reduzindo o valor do aluguel a pagar.

*3. Pagar somente o aluguel*
• Pague apenas os *$300 de aluguel*.
• O crédito de *$1.000* permanece em aberto.
• O vencimento é prorrogado por mais *30 dias* e, na próxima data de vencimento, a quitação total continuará sendo de *$1.300* (caso não tenha havido amortização do crédito).`,
  },
  {
    id: 'loan_explain_2000',
    label: 'Explicação crédito R$ 2.000',
    text: `### Exemplo para um crédito de *$2.000*

⚠️ *Importante:* o crédito de *R$ 2.000* é *apenas com avalista* (pessoa física *ou* jurídica).

Na data de vencimento, você poderá escolher uma das *3 opções de pagamento*:

*1. Quitar a dívida*
• Pagamento do valor total: *$2.500* (*$2.000 de crédito + $500 de aluguel*).
• Após esse pagamento, a dívida é encerrada.

*2. Pagar o aluguel e amortizar parte do crédito*
• Pague os *$500 de aluguel* e acrescente qualquer valor para reduzir o saldo do crédito.
• Quanto maior o valor amortizado, menor será o saldo devedor.
• No próximo vencimento, o aluguel será calculado sobre o saldo restante, reduzindo o valor do aluguel a pagar.

*3. Pagar somente o aluguel*
• Pague apenas os *$500 de aluguel*.
• O crédito de *$2.000* permanece em aberto.
• O vencimento é prorrogado por mais *30 dias* e, na próxima data de vencimento, a quitação total continuará sendo de *$2.500* (caso não tenha havido amortização do crédito).

---

👤 *O que é avalista?*

Avalista é a pessoa (física ou jurídica) que garante o pagamento de uma dívida de empréstimo e assume a obrigação de pagar caso quem pegou o dinheiro não pague.

*Responsabilidade direta:* o avalista responde pelo débito da *mesma forma* que o devedor principal.`,
  },
  {
    id: 'ask_avalista_type',
    label: 'Avalista PF ou PJ',
    text: `Para o crédito de *R$ 2.000*, precisamos de um *avalista*.

O avalista é *pessoa física* ou *pessoa jurídica*?

Digite *1* para *PF*
Digite *2* para *PJ*`,
  },
  {
    id: 'invalid_avalista_type',
    label: 'Inválido — tipo avalista',
    text: `❌ Opção inválida.

Digite *1* para avalista *PF* ou *2* para avalista *PJ*.`,
  },
  {
    id: 'ask_avalista_name',
    label: 'Nome do avalista',
    text: `Informe o *nome completo* do avalista (ou a *razão social*, se for PJ).`,
  },
  {
    id: 'ask_avalista_doc_pf',
    label: 'CPF do avalista',
    text: `Informe o *CPF* do avalista (somente números).`,
  },
  {
    id: 'ask_avalista_doc_pj',
    label: 'CNPJ do avalista',
    text: `Informe o *CNPJ* do avalista (somente números).`,
  },
  {
    id: 'ask_avalista_phone',
    label: 'Telefone do avalista',
    text: `Informe o *telefone do avalista* (com DDD).`,
  },
  {
    id: 'ask_docs_confirm_500',
    label: 'Confirmar docs R$ 500',
    text: `Para darmos continuidade à sua solicitação de *R$ 500*, precisamos dos *documentos da empresa*.

Você confirma que pode enviá-los agora?

Digite *1* para *sim* e seguir com a lista de documentos.
Digite *2* para falar com um atendente.`,
  },
  {
    id: 'invalid_docs_confirm_500',
    label: 'Inválido — docs R$ 500',
    text: `❌ Opção inválida.

Digite *1* para confirmar o envio dos documentos
ou *2* para falar com um atendente.`,
  },
  {
    id: 'ask_documents_500',
    label: 'Docs empresa (R$ 500)',
    text: `Para analisar sua solicitação, envie os documentos abaixo *nesta conversa*:

📄 *RG ou CNH*
🏠 *Comprovante de endereço*
🏢 *Endereço da empresa*
📱 *Telefone da empresa*
💰 *Extrato bancário dos últimos 3 meses da empresa*
📸 *Fotos do local de trabalho*
🧾 *Cartão CNPJ*

Quando terminar de enviar tudo, digite *1* para confirmar.`,
  },
  {
    id: 'ask_docs_confirm_1000',
    label: 'Confirmar docs R$ 1.000',
    text: `Para darmos continuidade à sua solicitação de *R$ 1.000*, precisamos dos *documentos da empresa*.

Você confirma que pode enviá-los agora?

Digite *1* para *sim* e seguir com a lista de documentos.
Digite *2* para falar com um atendente.`,
  },
  {
    id: 'invalid_docs_confirm_1000',
    label: 'Inválido — docs R$ 1.000',
    text: `❌ Opção inválida.

Digite *1* para confirmar o envio dos documentos
ou *2* para falar com um atendente.`,
  },
  {
    id: 'ask_documents_1000',
    label: 'Docs empresa (R$ 1.000)',
    text: `Para analisar sua solicitação, envie os documentos abaixo *nesta conversa*:

📄 *RG ou CNH*
🏠 *Comprovante de endereço*
🏢 *Endereço da empresa*
📱 *Telefone da empresa*
💰 *Extrato bancário dos últimos 3 meses da empresa*
📸 *Fotos do local de trabalho*
🧾 *Cartão CNPJ*

Quando terminar de enviar tudo, digite *1* para confirmar.`,
  },
  {
    id: 'ask_docs_confirm_2000',
    label: 'Confirmar docs R$ 2.000',
    text: `Para darmos continuidade à sua solicitação de *R$ 2.000*, precisamos dos documentos da *empresa* e do *avalista*.

Você confirma que pode enviá-los agora?

Digite *1* para *sim* e seguir com a lista de documentos.
Digite *2* para falar com um atendente.`,
  },
  {
    id: 'invalid_docs_confirm_2000',
    label: 'Inválido — docs R$ 2.000',
    text: `❌ Opção inválida.

Digite *1* para confirmar o envio dos documentos (empresa + avalista)
ou *2* para falar com um atendente.`,
  },
  {
    id: 'ask_documents_2000',
    label: 'Docs empresa + avalista',
    text: `Para analisar sua solicitação de *R$ 2.000* (com avalista), envie os documentos abaixo *nesta conversa*:

*📋 Documentos da empresa*
📄 *RG ou CNH*
🏠 *Comprovante de endereço*
🏢 *Endereço da empresa*
📱 *Telefone da empresa*
💰 *Extrato bancário dos últimos 3 meses da empresa*
📸 *Fotos do local de trabalho*
🧾 *Cartão CNPJ*

*👤 Documentos do avalista* (obrigatório — PF ou PJ)
📄 *RG ou CNH* (se pessoa física)
🧾 *Cartão CNPJ* (se pessoa jurídica)
🏠 *Comprovante de endereço do avalista*

Quando terminar de enviar *tudo* (empresa + avalista), digite *1* para confirmar.`,
  },
  {
    id: 'invalid_docs_done',
    label: 'Aguardando confirmação docs',
    text: `Quando terminar de enviar os documentos, digite *1* para confirmar.

Enquanto isso, você pode continuar enviando os arquivos nesta conversa.`,
  },
  {
    id: 'docs_under_review',
    label: 'Em análise financeira',
    text: `✅ Recebemos sua solicitação!

Seus dados e documentos estão em *análise pelo setor financeiro*.

Em breve você receberá o *resultado da análise*.

Obrigado pela paciência, {nome}! 😊`,
  },
  {
    id: 'docs_review_handoff',
    label: 'Encaminhar ao financeiro',
    text: `Encaminhamos sua solicitação ao financeiro.

⏳ Assim que a análise for concluída, retornaremos o contato.`,
  },
  {
    id: 'option_handoff',
    label: 'Falar com atendente',
    text: `Sem problemas!

Estamos encaminhando sua solicitação para um de nossos especialistas.

⏳ Aguarde alguns instantes. Você será atendido em breve.`,
  },
  {
    id: 'credit_video_received',
    label: 'Vídeo recebido',
    text: `✅ *Vídeo recebido!*

Em breve um de nossos representantes entrará em contato para a *assinatura do contrato e da promissória*.

Obrigado!`,
  },
];

export const SIGNATURE_LINKS_QUICK_MESSAGE: WelcomeQuickMessage = {
  id: 'signature_links',
  label: 'Links de assinatura',
  fields: [
    {
      key: 'link_pj',
      label: 'Link assinatura PJ',
      placeholder: '[LINK PARA ASSINATURA PJ]',
    },
    {
      key: 'link_pf',
      label: 'Link assinatura PF',
      placeholder: '[LINK PARA ASSINATURA PF]',
    },
  ],
  text: `Seguem abaixo os links para assinatura dos contratos:

🏢 *Pessoa Jurídica (PJ):*
🔗 {link_pj}

👤 *Pessoa Física (PF):*
🔗 {link_pf}

Por favor, realize as assinaturas para darmos continuidade ao processo.

Em caso de dúvidas, estamos à disposição.`,
};

export const NEXUS_WELCOME_RULES_QUICK_MESSAGE: WelcomeQuickMessage = {
  id: 'nexus_welcome_rules',
  label: 'Boas-vindas e regras',
  text: `🎉 *Parabéns e seja bem-vindo(a) à Nexus!*

Agradecemos pelo seu contato e pela confiança em nossos serviços. Prezamos por uma relação transparente, responsável e profissional.

Para mantermos uma boa parceria, algumas regras são fundamentais:

📅 *Vencimentos:* não toleramos atrasos. Os pagamentos devem ser realizados rigorosamente nas datas acordadas.

⚠️ *Imprevistos:* caso tenha qualquer dificuldade, entre em contato *antes do vencimento*. A falta de comunicação poderá impactar futuras negociações.

📄 *Contrato:* confira atentamente valores, datas e condições antes da assinatura.

🤝 *Compromisso:* transparência, respeito e responsabilidade são essenciais de ambas as partes.

Agradecemos por escolher a *Nexus*. Seja bem-vindo(a)! 💙`,
};

export const NEXUS_BANK_INFO_QUICK_MESSAGE: WelcomeQuickMessage = {
  id: 'nexus_bank_info',
  label: 'Informações bancárias',
  text: `🏦 *Informações Bancárias*

Para darmos continuidade ao processo, por favor, envie os seguintes dados:

• *Banco:*
• *Agência:*
• *Conta:*
• *Chave PIX:*
• *CNPJ:*

⚠️ *Importante:* a conta bancária e a chave PIX devem estar obrigatoriamente vinculadas ao *CNPJ da empresa contratante*.

*Nexus* 💙`,
};

export const NEXUS_REQUIRED_DATA_QUICK_MESSAGE: WelcomeQuickMessage = {
  id: 'nexus_required_data',
  label: 'Dados necessários',
  text: `📋 *DADOS NECESSÁRIOS*

🏦 *Dados Bancários*
• Banco
• Agência
• Conta
• Chave PIX

📧 *E-mail*
• Apenas 1 (um) e-mail`,
};

export const NEXUS_SPOUSE_DOCS_QUICK_MESSAGE: WelcomeQuickMessage = {
  id: 'nexus_spouse_docs',
  label: 'Documento do cônjuge',
  text: `💍 *Dados do Cônjuge*
• Documento com foto
⚠️ Somente se for casado oficialmente em cartório.`,
};

export function getWelcomeQuickMessages(isPj: boolean): WelcomeQuickMessage[] {
  return [
    ...(isPj ? WELCOME_PJ_QUICK_MESSAGES : WELCOME_QUICK_MESSAGES),
    SIGNATURE_LINKS_QUICK_MESSAGE,
    NEXUS_WELCOME_RULES_QUICK_MESSAGE,
    NEXUS_BANK_INFO_QUICK_MESSAGE,
    NEXUS_REQUIRED_DATA_QUICK_MESSAGE,
    NEXUS_SPOUSE_DOCS_QUICK_MESSAGE,
  ];
}

export function fillWelcomeMessage(
  text: string,
  nome?: string,
  cidade?: string,
  extra?: Record<string, string>
): string {
  let out = text
    .replace(/\{nome\}/g, nome?.trim() || 'cliente')
    .replace(/\{cidade\}/g, cidade?.trim() || 'sua cidade');
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      const trimmed = value.trim();
      if (!trimmed) continue;
      out = out.replace(new RegExp(`\\{${key}\\}`, 'g'), trimmed);
    }
  }
  return out
    .replace(/\{link_pj\}/g, '[LINK PARA ASSINATURA PJ]')
    .replace(/\{link_pf\}/g, '[LINK PARA ASSINATURA PF]');
}
