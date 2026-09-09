import type { AutomationFlow } from '../../shared/types/automation.types.js';

export const CREDIT_APPROVAL_KIND = 'credit_approval';

export const CREDIT_APPROVAL_MESSAGE = `Parabéns! Seu crédito foi *aprovado*! 🎉

Agora, para finalizar seu crédito, precisamos de um *vídeo* seu confirmando a solicitação.

No vídeo deve conter:
• Seu *nome completo*
• Seu *CPF*
• Seu *endereço*
• Que você se responsabiliza pelo pagamento do crédito no valor aprovado

Após isso, teremos a *assinatura do contrato e da promissória*, onde um de nossos representantes irá até você para realizar a assinatura dos documentos.

O pagamento será realizado via *PIX* logo após a assinatura do documento.`;

export const CREDIT_APPROVAL_PJ_MESSAGE = `Parabéns! Seu crédito foi *aprovado*! 🎉

Agora, para finalizar seu crédito, precisamos de um *vídeo* confirmando a solicitação.

No vídeo deve conter:
• Seu *nome completo*
• O *CNPJ* da empresa
• O *endereço da empresa*
• Que você se responsabiliza pelo pagamento do crédito no valor aprovado

Após isso, teremos a *assinatura do contrato e da promissória*.

O pagamento será realizado via *PIX* logo após a assinatura do documento.`;

export const CREDIT_APPROVAL_FLOW: AutomationFlow = {
  startNode: 'approval_congrats',
  nodes: {
    approval_congrats: {
      type: 'message',
      text: CREDIT_APPROVAL_MESSAGE,
      next: 'await_approval_video',
    },
    await_approval_video: {
      type: 'input',
      variable: 'video_confirmacao',
      next: 'approval_handoff',
    },
    approval_handoff: {
      type: 'handoff',
      text: `Encaminhamos sua solicitação para a equipe.

⏳ Aguarde o contato para agendamento da assinatura.`,
    },
  },
};

export const CREDIT_APPROVAL_AUTOMATION = {
  name: 'Aprovação de crédito',
  description:
    'Iniciado manualmente pelo botão play na conversa. Informa aprovação, aguarda o vídeo de confirmação e encaminha para a equipe. O texto de vídeo recebido fica só nas mensagens rápidas.',
  trigger_type: 'message_received' as const,
  trigger_config: {
    scope: 'manual' as const,
    kind: CREDIT_APPROVAL_KIND,
  },
  flow: CREDIT_APPROVAL_FLOW,
};

export function isCreditApprovalAutomation(triggerConfig: unknown): boolean {
  if (!triggerConfig || typeof triggerConfig !== 'object') return false;
  const cfg = triggerConfig as { kind?: string };
  return cfg.kind === CREDIT_APPROVAL_KIND;
}
