import type { AutomationFlow } from '../../shared/types/automation.types.js';
import { NEXUS_ATENDIMENTO_DISPLAY_NAME, NEXUS_ATENDIMENTO_PHONE_DIGITS } from '../../shared/constants/nexus-atendimento.js';
import { NEXUS_PJ_CITIES_LABEL } from '../../shared/constants/welcome-cities.js';

export const WELCOME_PJ_KIND = 'welcome_pj';

const LOAN_EXPLAIN_500 = `### Exemplo para um crédito de *$500*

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
• O vencimento é prorrogado por mais *30 dias* e, na próxima data de vencimento, a quitação total continuará sendo de *$700* (caso não tenha havido amortização do crédito).`;

const LOAN_EXPLAIN_1000 = `### Exemplo para um crédito de *$1.000*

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
• O vencimento é prorrogado por mais *30 dias* e, na próxima data de vencimento, a quitação total continuará sendo de *$1.300* (caso não tenha havido amortização do crédito).`;

const LOAN_EXPLAIN_2000 = `### Exemplo para um crédito de *$2.000*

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

*Responsabilidade direta:* o avalista responde pelo débito da *mesma forma* que o devedor principal.`;

const DOCS_ITEMS_PJ = `📄 *RG ou CNH*
🏠 *Comprovante de endereço*
🏢 *Endereço da empresa*
📱 *Telefone da empresa*
💰 *Extrato bancário dos últimos 3 meses da empresa*
📸 *Fotos do local de trabalho*
🧾 *Cartão CNPJ*`;

const DOCS_LIST_NO_AVALISTA = `Para analisar sua solicitação, envie os documentos abaixo *nesta conversa*:

${DOCS_ITEMS_PJ}

Quando terminar de enviar tudo, digite *1* para confirmar.`;

const DOCS_LIST_2000 = `Para analisar sua solicitação de *R$ 2.000* (com avalista), envie os documentos abaixo *nesta conversa*:

*📋 Documentos da empresa*
${DOCS_ITEMS_PJ}

*👤 Documentos do avalista* (obrigatório — PF ou PJ)
📄 *RG ou CNH* (se pessoa física)
🧾 *Cartão CNPJ* (se pessoa jurídica)
🏠 *Comprovante de endereço do avalista*

Quando terminar de enviar *tudo* (empresa + avalista), digite *1* para confirmar.`;

export const NEXUS_WELCOME_PJ_FLOW: AutomationFlow = {
  startNode: 'welcome',
  nodes: {
    welcome: {
      type: 'message',
      text: `Olá! 👋

Seja bem-vindo(a)

Será um prazer atendê-lo(a). 😊

Este canal é exclusivo para *pessoa jurídica (CNPJ)*.

Para começarmos, por favor, informe seu *nome completo*.`,
      next: 'await_name',
    },
    await_name: {
      type: 'input',
      variable: 'nome',
      next: 'ask_city',
    },
    ask_city: {
      type: 'message',
      text: `Obrigado, {nome}! 😊

Agora informe a *cidade* da empresa.

Atendemos *Franca e região*:
${NEXUS_PJ_CITIES_LABEL}.`,
      next: 'await_city',
    },
    await_city: {
      type: 'input',
      variable: 'cidade',
      next: 'ask_cnpj',
    },
    reject_city: {
      type: 'message',
      text: `Agradecemos o seu interesse! 🙏

No momento este canal atende *Franca e cidades vizinhas*:
${NEXUS_PJ_CITIES_LABEL}.

Quando estivermos disponíveis na sua região, será um prazer reavaliar a sua solicitação.

Obrigado pela compreensão!`,
      next: 'reject_end',
    },
    reject_end: {
      type: 'end',
    },
    ask_cnpj: {
      type: 'message',
      text: `Perfeito! Cidade registrada: *{cidade}* ✅

Agora informe o *CNPJ* da empresa (somente números).`,
      next: 'await_cnpj',
    },
    await_cnpj: {
      type: 'input',
      variable: 'cnpj',
      next: 'ask_atividade',
    },
    ask_atividade: {
      type: 'message',
      text: `Perfeito!

Qual é a *atividade da sua empresa*?`,
      next: 'await_atividade',
    },
    await_atividade: {
      type: 'input',
      variable: 'atividade',
      next: 'ask_tempo_cnpj',
    },
    ask_tempo_cnpj: {
      type: 'message',
      text: `Há quanto tempo o *CNPJ* está ativo?

Digite *1* — *Menos de 6 meses*
Digite *2* — *6 meses ou mais*`,
      next: 'await_tempo_cnpj',
    },
    await_tempo_cnpj: {
      type: 'menu',
      variable: 'tempo_cnpj',
      options: {
        '1': 'ask_fatura',
        '2': 'ask_fatura',
      },
      invalidNode: 'invalid_tempo_cnpj',
    },
    invalid_tempo_cnpj: {
      type: 'message',
      text: `❌ Opção inválida.

Digite *1* — Menos de 6 meses
Digite *2* — 6 meses ou mais`,
      next: 'await_tempo_cnpj',
    },
    ask_fatura: {
      type: 'message',
      text: `Qual a *média de faturamento* mensal da empresa?

Digite *1* — *R$ 0 a R$ 10 mil*
Digite *2* — *R$ 10 mil a R$ 60 mil*
Digite *3* — *Acima de R$ 60 mil*`,
      next: 'await_fatura',
    },
    await_fatura: {
      type: 'menu',
      variable: 'media_fatura',
      options: {
        '1': 'ask_email',
        '2': 'ask_email',
        '3': 'ask_email',
      },
      invalidNode: 'invalid_fatura',
    },
    invalid_fatura: {
      type: 'message',
      text: `❌ Opção inválida.

Digite *1* — R$ 0 a R$ 10 mil
Digite *2* — R$ 10 mil a R$ 60 mil
Digite *3* — Acima de R$ 60 mil`,
      next: 'await_fatura',
    },
    ask_email: {
      type: 'message',
      text: `Informe um *e-mail para contato* (obrigatório).`,
      next: 'await_email',
    },
    await_email: {
      type: 'input',
      variable: 'email',
      next: 'ask_company_address',
    },
    ask_company_address: {
      type: 'message',
      text: `Agora informe o *endereço completo da empresa*.`,
      next: 'await_company_address',
    },
    await_company_address: {
      type: 'input',
      variable: 'endereco_empresa',
      next: 'ask_company_phone',
    },
    ask_company_phone: {
      type: 'message',
      text: `Informe o *telefone da empresa* (com DDD).`,
      next: 'await_company_phone',
    },
    await_company_phone: {
      type: 'input',
      variable: 'telefone_empresa',
      next: 'greeting_menu',
    },
    greeting_menu: {
      type: 'message',
      text: `Prazer em falar com você, {nome}!

Digite *1* para *Solicitar Crédito* 💰`,
      next: 'await_option',
    },
    await_option: {
      type: 'menu',
      variable: 'opcao',
      options: {
        '1': 'option_loan',
      },
      invalidNode: 'invalid_option',
    },
    invalid_option: {
      type: 'message',
      text: `❌ Opção inválida.

Digite *1* para *Solicitar Crédito* 💰`,
      next: 'await_option',
    },
    option_loan: {
      type: 'message',
      text: `Ótimo! 💰

Escolha a opção de crédito desejada:

*Opção 1*
Crédito de *R$ 500* (*sem avalista*)

*Opção 2*
Crédito de *R$ 1.000* (*sem avalista*)

*Opção 3*
Crédito de *R$ 2.000* (*com avalista* — PF ou PJ)

Digite *1*, *2* ou *3*.`,
      next: 'await_loan_option',
    },
    await_loan_option: {
      type: 'menu',
      variable: 'opcao_credito',
      options: {
        '1': 'loan_explain_500',
        '2': 'loan_explain_1000',
        '3': 'loan_explain_2000',
      },
      invalidNode: 'invalid_loan_option',
    },
    invalid_loan_option: {
      type: 'message',
      text: `❌ Opção inválida.

Digite apenas:

1️⃣ - Crédito de R$ 500 (*sem avalista*)
2️⃣ - Crédito de R$ 1.000 (*sem avalista*)
3️⃣ - Crédito de R$ 2.000 (*com avalista*)`,
      next: 'await_loan_option',
    },
    loan_explain_500: {
      type: 'message',
      text: LOAN_EXPLAIN_500,
      next: 'ask_docs_confirm_500',
    },
    loan_explain_1000: {
      type: 'message',
      text: LOAN_EXPLAIN_1000,
      next: 'ask_docs_confirm_1000',
    },
    loan_explain_2000: {
      type: 'message',
      text: LOAN_EXPLAIN_2000,
      next: 'ask_avalista_type',
    },
    ask_avalista_type: {
      type: 'message',
      text: `Para o crédito de *R$ 2.000*, precisamos de um *avalista*.

O avalista é *pessoa física* ou *pessoa jurídica*?

Digite *1* para *PF*
Digite *2* para *PJ*`,
      next: 'await_avalista_type',
    },
    await_avalista_type: {
      type: 'menu',
      variable: 'avalista_tipo',
      options: {
        '1': 'ask_avalista_name',
        '2': 'ask_avalista_name',
      },
      invalidNode: 'invalid_avalista_type',
    },
    invalid_avalista_type: {
      type: 'message',
      text: `❌ Opção inválida.

Digite *1* para avalista *PF* ou *2* para avalista *PJ*.`,
      next: 'await_avalista_type',
    },
    ask_avalista_name: {
      type: 'message',
      text: `Informe o *nome completo* do avalista (ou a *razão social*, se for PJ).`,
      next: 'await_avalista_name',
    },
    await_avalista_name: {
      type: 'input',
      variable: 'avalista_name',
      next: 'ask_avalista_doc',
    },
    ask_avalista_doc: {
      type: 'message',
      text: `{avalista_doc_prompt}`,
      next: 'await_avalista_doc',
    },
    await_avalista_doc: {
      type: 'input',
      variable: 'avalista_documento',
      next: 'ask_avalista_phone',
    },
    ask_avalista_phone: {
      type: 'message',
      text: `Informe o *telefone do avalista* (com DDD).`,
      next: 'await_avalista_phone',
    },
    await_avalista_phone: {
      type: 'input',
      variable: 'avalista_phone',
      next: 'ask_docs_confirm_2000',
    },
    ask_docs_confirm_500: {
      type: 'message',
      text: `Para darmos continuidade à sua solicitação de *R$ 500*, precisamos dos *documentos da empresa*.

Você confirma que pode enviá-los agora?

Digite *1* para *sim* e seguir com a lista de documentos.
Digite *2* para falar com um atendente.`,
      next: 'await_docs_confirm_500',
    },
    await_docs_confirm_500: {
      type: 'menu',
      variable: 'confirma_docs',
      options: {
        '1': 'ask_documents_500',
        '2': 'option_handoff',
      },
      invalidNode: 'invalid_docs_confirm_500',
    },
    invalid_docs_confirm_500: {
      type: 'message',
      text: `❌ Opção inválida.

Digite *1* para confirmar o envio dos documentos
ou *2* para falar com um atendente.`,
      next: 'await_docs_confirm_500',
    },
    ask_documents_500: {
      type: 'message',
      text: DOCS_LIST_NO_AVALISTA,
      next: 'await_docs_done',
    },
    ask_docs_confirm_1000: {
      type: 'message',
      text: `Para darmos continuidade à sua solicitação de *R$ 1.000*, precisamos dos *documentos da empresa*.

Você confirma que pode enviá-los agora?

Digite *1* para *sim* e seguir com a lista de documentos.
Digite *2* para falar com um atendente.`,
      next: 'await_docs_confirm_1000',
    },
    await_docs_confirm_1000: {
      type: 'menu',
      variable: 'confirma_docs',
      options: {
        '1': 'ask_documents_1000',
        '2': 'option_handoff',
      },
      invalidNode: 'invalid_docs_confirm_1000',
    },
    invalid_docs_confirm_1000: {
      type: 'message',
      text: `❌ Opção inválida.

Digite *1* para confirmar o envio dos documentos
ou *2* para falar com um atendente.`,
      next: 'await_docs_confirm_1000',
    },
    ask_documents_1000: {
      type: 'message',
      text: DOCS_LIST_NO_AVALISTA,
      next: 'await_docs_done',
    },
    ask_docs_confirm_2000: {
      type: 'message',
      text: `Para darmos continuidade à sua solicitação de *R$ 2.000*, precisamos dos documentos da *empresa* e do *avalista*.

Você confirma que pode enviá-los agora?

Digite *1* para *sim* e seguir com a lista de documentos.
Digite *2* para falar com um atendente.`,
      next: 'await_docs_confirm_2000',
    },
    await_docs_confirm_2000: {
      type: 'menu',
      variable: 'confirma_docs',
      options: {
        '1': 'ask_documents_2000',
        '2': 'option_handoff',
      },
      invalidNode: 'invalid_docs_confirm_2000',
    },
    invalid_docs_confirm_2000: {
      type: 'message',
      text: `❌ Opção inválida.

Digite *1* para confirmar o envio dos documentos (empresa + avalista)
ou *2* para falar com um atendente.`,
      next: 'await_docs_confirm_2000',
    },
    ask_documents_2000: {
      type: 'message',
      text: DOCS_LIST_2000,
      next: 'await_docs_done',
    },
    await_docs_done: {
      type: 'menu',
      variable: 'docs_enviados',
      options: {
        '1': 'docs_under_review',
      },
      invalidNode: 'invalid_docs_done',
    },
    invalid_docs_done: {
      type: 'message',
      text: `Quando terminar de enviar os documentos, digite *1* para confirmar.

Enquanto isso, você pode continuar enviando os arquivos nesta conversa.`,
      next: 'await_docs_done',
    },
    docs_under_review: {
      type: 'message',
      text: `✅ Recebemos sua solicitação!

Seus dados e documentos estão em *análise pelo setor financeiro*.

Em breve você receberá o *resultado da análise*.

Obrigado pela paciência, {nome}! 😊`,
      next: 'docs_review_handoff',
    },
    docs_review_handoff: {
      type: 'handoff',
      text: `Encaminhamos sua solicitação ao financeiro.

⏳ Assim que a análise for concluída, retornaremos o contato.`,
    },
    option_handoff: {
      type: 'handoff',
      text: `Sem problemas!

Estamos encaminhando sua solicitação para um de nossos especialistas.

⏳ Aguarde alguns instantes. Você será atendido em breve.`,
    },
    end: {
      type: 'end',
    },
  },
};

export const NEXUS_WELCOME_PJ_AUTOMATION = {
  name: `Boas-vindas PJ — ${NEXUS_ATENDIMENTO_DISPLAY_NAME}`,
  description:
    'Fluxo exclusivo da conexão Nexus Atendimento. Somente PJ (CNPJ), Franca e cidades vizinhas, atividade da empresa, tempo de CNPJ, faturamento, e-mail e crédito R$500/R$1.000 sem avalista ou R$2.000 com avalista PF/PJ.',
  trigger_type: 'message_received' as const,
  trigger_config: {
    scope: 'new_conversation' as const,
    kind: WELCOME_PJ_KIND,
    instance_match: {
      name: NEXUS_ATENDIMENTO_DISPLAY_NAME,
      phone: NEXUS_ATENDIMENTO_PHONE_DIGITS,
    },
  },
  flow: NEXUS_WELCOME_PJ_FLOW,
};

export function isWelcomePjAutomation(triggerConfig: unknown): boolean {
  if (!triggerConfig || typeof triggerConfig !== 'object') return false;
  const cfg = triggerConfig as { kind?: string };
  return cfg.kind === WELCOME_PJ_KIND;
}
