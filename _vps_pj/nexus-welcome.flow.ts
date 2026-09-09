import type { AutomationFlow } from '../../shared/types/automation.types.js';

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

*Responsabilidade direta:* o avalista responde pelo débito da *mesma forma* que o devedor principal.`;

const DOCS_ITEMS = `📄 *RG ou CNH*
🏠 *Comprovante de endereço*
🏢 *Endereço e telefone do local de trabalho*
💰 *{docs_renda_line}*
📸 *Fotos do local de trabalho*
{docs_carteira_line}{docs_cnpj_line}`;

const DOCS_LIST_500 = `Para analisar sua solicitação, envie os documentos abaixo *nesta conversa*:

${DOCS_ITEMS}
📱 *Nome completo e telefone do contato de emergência* (obrigatório — opção sem avalista)

Quando terminar de enviar tudo, digite *1* para confirmar.`;

const DOCS_LIST_1000 = `Para analisar sua solicitação de *R$ 1.000* (com avalista), envie os documentos abaixo *nesta conversa*:

*📋 Documentos do solicitante*
${DOCS_ITEMS}

*👤 Documentos do avalista* (obrigatório)
${DOCS_ITEMS}
📱 *Nome completo e telefone do avalista*

Quando terminar de enviar *tudo* (solicitante + avalista), digite *1* para confirmar.`;

export const NEXUS_WELCOME_FLOW: AutomationFlow = {
  startNode: 'welcome',
  nodes: {
    welcome: {
      type: 'message',
      text: `Olá! 👋

Seja bem-vindo(a)

Será um prazer atendê-lo(a).

Nosso atendimento é *automatizado*. Siga as opções para uma melhor experiência.

😊 Para darmos início, por favor, informe seu *nome completo*.`,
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

Agora informe a *cidade* onde você mora.`,
      next: 'await_city',
    },
    await_city: {
      type: 'input',
      variable: 'cidade',
      next: 'ask_cpf',
    },
    reject_city: {
      type: 'message',
      text: `Agradecemos o seu interesse! 🙏

No momento *não atendemos* a cidade informada.

Quando estivermos disponíveis na sua região, será um prazer reavaliar a sua solicitação.

Obrigado pela compreensão!`,
      next: 'reject_end',
    },
    reject_no_income: {
      type: 'message',
      text: `Agradecemos o seu interesse! 🙏

Neste momento *não foi possível seguir* com a sua solicitação, pois é necessário ter *registro CLT vigente* ou *CNPJ ativo*.

Pedimos que tente novamente quando atender a um desses requisitos.

Obrigado pela compreensão!`,
      next: 'reject_end',
    },
    reject_blocked_income: {
      type: 'message',
      text: `Agradecemos o seu interesse! 🙏

Neste momento *não atendemos* aposentados, pensionistas ou beneficiários de programas assistenciais.

Obrigado pela compreensão!`,
      next: 'reject_end',
    },
    reject_end: {
      type: 'end',
    },
    ask_doc_type: {
      type: 'message',
      text: `Perfeito! Cidade registrada: *{cidade}* ✅

Informe se você vai cadastrar *CPF* ou *CNPJ*:

Digite *1* para *CPF* (pessoa física)
Digite *2* para *CNPJ* (empresa)`,
      next: 'await_doc_type',
    },
    await_doc_type: {
      type: 'menu',
      variable: 'tipo_documento',
      options: {
        '1': 'ask_cpf',
        '2': 'ask_cnpj',
      },
      invalidNode: 'invalid_doc_type',
    },
    invalid_doc_type: {
      type: 'message',
      text: `❌ Opção inválida.

Digite *1* para *CPF* ou *2* para *CNPJ*.`,
      next: 'await_doc_type',
    },
    ask_cpf: {
      type: 'message',
      text: `Perfeito! Cidade registrada: *{cidade}* ✅

Agora informe seu *CPF* (somente números).`,
      next: 'await_cpf',
    },
    await_cpf: {
      type: 'input',
      variable: 'cpf',
      next: 'ask_profession',
    },
    ask_profession: {
      type: 'message',
      text: `Perfeito!

Qual é a sua *profissão*?`,
      next: 'await_profession',
    },
    await_profession: {
      type: 'input',
      variable: 'profissao',
      next: 'ask_regime',
    },
    ask_regime: {
      type: 'message',
      text: `Perfeito!

Você trabalha em regime *CLT*, ou possui *CNPJ ativo*?

Digite *1* — *CLT*
Digite *2* — *CNPJ*
Digite *3* — *Funcionário Público*
Digite *4* — *Autônomo sem CNPJ*`,
      next: 'await_regime',
    },
    await_regime: {
      type: 'menu',
      variable: 'regime_trabalho',
      options: {
        '1': 'ask_carteira',
        '2': 'ask_cnpj',
        '3': 'greeting_menu',
      },
      invalidNode: 'invalid_regime',
    },
    invalid_regime: {
      type: 'message',
      text: `❌ Opção inválida.

Digite *1* — *CLT*
Digite *2* — *CNPJ*
Digite *3* — *Funcionário Público*
Digite *4* — *Autônomo sem CNPJ*`,
      next: 'await_regime',
    },
    ask_cnpj: {
      type: 'message',
      text: `Perfeito!

Informe o *CNPJ* da empresa (somente números).`,
      next: 'await_cnpj',
    },
    await_cnpj: {
      type: 'input',
      variable: 'cnpj',
      next: 'greeting_menu',
    },
    ask_carteira: {
      type: 'message',
      text: `Perfeito!

Há quanto tempo você possui *registro vigente*?

Digite *1* — *Menos de 6 meses de registro vigente*
Digite *2* — *6 meses ou mais de registro vigente*
Digite *3* — *Não possui registro no momento*`,
      next: 'await_carteira',
    },
    await_carteira: {
      type: 'menu',
      variable: 'carteira_assinada',
      options: {
        '1': 'greeting_menu',
        '2': 'greeting_menu',
        '3': 'reject_no_income',
      },
      invalidNode: 'invalid_carteira',
    },
    invalid_carteira: {
      type: 'message',
      text: `❌ Opção inválida.

Digite *1* — Menos de 6 meses de registro vigente
Digite *2* — 6 meses ou mais de registro vigente
Digite *3* — Não possui registro no momento`,
      next: 'await_carteira',
    },
    ask_cnpj_continuidade: {
      type: 'message',
      text: `Perfeito! Vamos seguir com *CNPJ ativo*. 🏢

Informe o *CNPJ* da empresa (somente números).`,
      next: 'await_cnpj',
    },
    ask_cnpj_obrigatorio: {
      type: 'message',
      text: `Sem *carteira assinada*, para continuar precisamos do *CNPJ*. 🏢

Informe o *CNPJ* da empresa (somente números).
Digite *0* se você *não possui CNPJ*.`,
      next: 'await_cnpj',
    },
    existing_overdue: {
      type: 'handoff',
      text: '{existing_client_message}',
    },
    existing_active: {
      type: 'message',
      text: '{existing_client_message}',
      next: 'await_existing_option',
    },
    await_existing_option: {
      type: 'menu',
      variable: 'opcao_existente',
      options: {
        '1': 'existing_option_pix',
        '2': 'existing_option_handoff',
        '3': 'existing_option_handoff',
      },
      invalidNode: 'invalid_existing_option',
    },
    existing_option_primary: {
      type: 'message',
      text: `Perfeito! Vamos verificar as melhores condições para você.

Um especialista dará continuidade à sua solicitação em instantes.

⏳ Aguarde, por favor.`,
      next: 'existing_handoff',
    },
    existing_option_pix: {
      type: 'message',
      text: '{pix_message}',
      next: 'await_existing_followup',
    },
    existing_option_handoff: {
      type: 'handoff',
      text: `Sem problemas!

Estamos encaminhando você para um de nossos especialistas.

⏳ Aguarde alguns instantes.`,
    },
    existing_handoff: {
      type: 'handoff',
      text: `Encaminhando para renegociação...

⏳ Um especialista falará com você em breve.`,
    },
    await_existing_followup: {
      type: 'menu',
      variable: 'opcao_existente',
      options: {
        '1': 'existing_option_pix',
        '2': 'existing_option_handoff',
        '3': 'existing_option_handoff',
      },
      invalidNode: 'invalid_existing_option',
    },
    invalid_existing_option: {
      type: 'message',
      text: `❌ Opção inválida.

Digite apenas o número:

1️⃣ - Chave PIX 💳
2️⃣ - Falar com atendente 👨‍💼`,
      next: 'await_existing_followup',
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
    option_loan: {
      type: 'message',
      text: `Ótimo! 💰

Escolha a opção de crédito desejada:

*Opção 1*
Crédito de *R$ 1.000* (*apenas com avalista*)

*Opção 2*
Crédito de *R$ 500* (*sem avalista*)

Digite *1* ou *2*.`,
      next: 'await_loan_option',
    },
    await_loan_option: {
      type: 'menu',
      variable: 'opcao_credito',
      options: {
        '1': 'loan_explain_1000',
        '2': 'loan_explain_500',
      },
      invalidNode: 'invalid_loan_option',
    },
    invalid_loan_option: {
      type: 'message',
      text: `❌ Opção inválida.

Digite apenas:

1️⃣ - Crédito de R$ 1.000 (*apenas com avalista*)
2️⃣ - Crédito de R$ 500 (*sem avalista*)`,
      next: 'await_loan_option',
    },
    loan_explain_1000: {
      type: 'message',
      text: LOAN_EXPLAIN_1000,
      next: 'ask_docs_confirm_1000',
    },
    loan_explain_500: {
      type: 'message',
      text: LOAN_EXPLAIN_500,
      next: 'ask_docs_confirm_500',
    },
    // Compatibilidade: sessões antigas que ainda pediam emergência em etapas separadas
    ask_emergency_name: {
      type: 'message',
      text: DOCS_LIST_500,
      next: 'await_docs_done',
    },
    await_emergency_name: {
      type: 'input',
      variable: 'emergency_contact_name',
      next: 'ask_docs_confirm_500',
    },
    ask_emergency_phone: {
      type: 'message',
      text: DOCS_LIST_500,
      next: 'await_docs_done',
    },
    await_emergency_phone: {
      type: 'input',
      variable: 'emergency_contact_phone',
      next: 'ask_docs_confirm_500',
    },
    ask_docs_confirm_1000: {
      type: 'message',
      text: `Para darmos continuidade à sua solicitação de *R$ 1.000*, precisamos dos documentos do *solicitante* e do *avalista*.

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

Digite *1* para confirmar o envio dos documentos (solicitante + avalista)
ou *2* para falar com um atendente.`,
      next: 'await_docs_confirm_1000',
    },
    ask_documents_1000: {
      type: 'message',
      text: DOCS_LIST_1000,
      next: 'await_docs_done',
    },
    ask_docs_confirm_500: {
      type: 'message',
      text: `Para darmos continuidade à sua solicitação, precisamos dos seus *documentos*.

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
      text: DOCS_LIST_500,
      next: 'await_docs_done',
    },
    // Compatibilidade com sessões antigas que ainda apontam para estes nós
    ask_docs_confirm: {
      type: 'message',
      text: `Para darmos continuidade à sua solicitação, precisamos dos seus *documentos*.

Você confirma que pode enviá-los agora?

Digite *1* para *sim* e seguir com a lista de documentos.
Digite *2* para falar com um atendente.`,
      next: 'await_docs_confirm',
    },
    await_docs_confirm: {
      type: 'menu',
      variable: 'confirma_docs',
      options: {
        '1': 'ask_documents',
        '2': 'option_handoff',
      },
      invalidNode: 'invalid_docs_confirm',
    },
    invalid_docs_confirm: {
      type: 'message',
      text: `❌ Opção inválida.

Digite *1* para confirmar o envio dos documentos
ou *2* para falar com um atendente.`,
      next: 'await_docs_confirm',
    },
    ask_documents: {
      type: 'message',
      text: DOCS_LIST_500,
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
    invalid_option: {
      type: 'message',
      text: `❌ Opção inválida.

Digite *1* para *Solicitar Crédito* 💰`,
      next: 'await_option',
    },
    end: {
      type: 'end',
    },
  },
};

export const NEXUS_WELCOME_AUTOMATION = {
  name: 'Boas-vindas NEXUS',
  description:
    'Identifica cliente por nome, cidade (lista atendida), CPF, profissão e regime CLT/CNPJ. Reprova aposentados/pensionistas, cidade fora da área ou sem registro. Novos: crédito R$500/R$1000 e documentos.',
  trigger_type: 'message_received' as const,
  trigger_config: { scope: 'new_conversation' },
  flow: NEXUS_WELCOME_FLOW,
};
