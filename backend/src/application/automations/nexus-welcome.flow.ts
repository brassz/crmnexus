import type { AutomationFlow } from '../../shared/types/automation.types.js';

export const NEXUS_WELCOME_FLOW: AutomationFlow = {
  startNode: 'welcome',
  nodes: {
    welcome: {
      type: 'message',
      text: `Olá! 👋

Seja bem-vindo(a) à *NEXUS*.

Será um prazer atendê-lo(a). 😊

Para começarmos, por favor, informe seu nome completo.`,
      next: 'await_name',
    },
    await_name: {
      type: 'input',
      variable: 'nome',
      next: 'greeting_menu',
    },
    greeting_menu: {
      type: 'message',
      text: `Prazer em falar com você, {nome}!

Como podemos ajudar hoje?

Digite o número da opção desejada:

1️⃣ - Solicitar Empréstimo 💰
2️⃣ - Realizar Pagamento 💳
3️⃣ - Renegociação de Dívida 🤝
4️⃣ - Falar com um Atendente 👨‍💼

Aguardamos sua resposta.`,
      next: 'await_option',
    },
    await_option: {
      type: 'menu',
      variable: 'opcao',
      options: {
        '1': 'option_loan',
        '2': 'option_payment',
        '3': 'option_renegotiation',
        '4': 'option_handoff',
      },
      invalidNode: 'invalid_option',
    },
    option_loan: {
      type: 'message',
      text: `Ótimo! 💰

Para agilizar seu atendimento, envie as seguintes informações:

📌 CPF
📌 Data de nascimento
📌 Cidade/UF

Assim que recebermos seus dados, um consultor fará a análise e retornará o mais breve possível.`,
      next: 'end',
    },
    option_payment: {
      type: 'message',
      text: `Perfeito!

Para localizar seu contrato, envie:

📌 CPF

ou

📌 Número do contrato (caso possua).

Em seguida enviaremos as informações para pagamento.`,
      next: 'end',
    },
    option_renegotiation: {
      type: 'message',
      text: `Vamos verificar as melhores condições para você.

Por favor, envie:

📌 CPF

ou

📌 Número do contrato.

Nossa equipe fará uma análise e apresentará uma proposta de negociação.`,
      next: 'end',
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

Por favor, escolha uma das opções abaixo:

1️⃣ - Empréstimo
2️⃣ - Realizar Pagamento
3️⃣ - Renegociação
4️⃣ - Falar com um Atendente

Digite apenas o número da opção desejada.`,
      next: 'await_option',
    },
    end: {
      type: 'end',
    },
  },
};

export const NEXUS_WELCOME_AUTOMATION = {
  name: 'Boas-vindas NEXUS',
  description: 'Fluxo de atendimento inicial com menu de opções para empréstimo, pagamento, renegociação ou atendente humano.',
  trigger_type: 'message_received' as const,
  trigger_config: { scope: 'new_conversation' },
  flow: NEXUS_WELCOME_FLOW,
};
