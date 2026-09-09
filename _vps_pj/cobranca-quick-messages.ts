export interface CobrancaQuickMessage {
  id: string;
  label: string;
  text: string;
  fields: Array<{
    key: string;
    label: string;
    placeholder: string;
  }>;
}

export const COBRANCA_QUICK_MESSAGES: CobrancaQuickMessage[] = [
  {
    id: 'confirmacao_renegociacao',
    label: 'Confirmação de renegociação',
    fields: [
      { key: 'data_vencimento', label: 'Data do vencimento', placeholder: '15/09/2026' },
      { key: 'valor_acordado', label: 'Valor acordado', placeholder: 'R$ 1.200,00' },
      { key: 'valor_primeira_parcela', label: 'Valor da 1ª parcela', placeholder: 'R$ 400,00' },
    ],
    text: `Olá, {nome}!

🎉 *Parabéns!* Sua renegociação foi *aprovada*.

📅 A partir de *{data_vencimento}* é o seu vencimento.
💰 O valor acordado foi *{valor_acordado}*.
💳 O valor da *primeira parcela* é *{valor_primeira_parcela}*.

Qualquer dúvida, estou à disposição.`,
  },
  {
    id: 'resumo_negociacao',
    label: 'Resumo da negociação',
    fields: [
      { key: 'valor_atual', label: 'Valor atual', placeholder: 'R$ 1.500,00' },
      { key: 'valor_devido', label: 'Valor devido', placeholder: 'R$ 1.800,00' },
      { key: 'valor_desconto', label: 'Valor com desconto', placeholder: 'R$ 1.200,00' },
    ],
    text: `Olá, {nome}!

Segue o resumo da sua negociação:

💵 *Valor atual:* {valor_atual}
📌 *Valor devido:* {valor_devido}
💚 *Valor com desconto:* {valor_desconto}

Fico no aguardo do seu retorno para fecharmos o melhor acordo.`,
  },
  {
    id: 'quitacao_vista',
    label: 'Quitação à vista',
    fields: [{ key: 'valor_quitacao', label: 'Valor total de quitação', placeholder: 'R$ 1.200,00' }],
    text: `Olá, {nome}!

Para *quitar o débito à vista*, o valor total de quitação é *{valor_quitacao}*.

Pagando esse valor, o acordo é encerrado.`,
  },
  {
    id: 'entrada_parcelas',
    label: 'Entrada + parcelas',
    fields: [
      { key: 'entrada', label: 'Valor da entrada', placeholder: 'R$ 400,00' },
      { key: 'qtd_parcelas', label: 'Quantidade de parcelas', placeholder: '3' },
      { key: 'valor_parcela', label: 'Valor de cada parcela', placeholder: 'R$ 300,00' },
    ],
    text: `Olá, {nome}!

Proposta com *entrada + parcelas*:

• Entrada: *{entrada}*
• {qtd_parcelas} parcelas de *{valor_parcela}*

Assim que confirmar, te envio os dados para pagamento.`,
  },
  {
    id: 'somente_parcelas',
    label: 'Somente parcelas (sem entrada)',
    fields: [
      { key: 'qtd_parcelas', label: 'Quantidade de parcelas', placeholder: '4' },
      { key: 'valor_parcela', label: 'Valor de cada parcela', placeholder: 'R$ 350,00' },
    ],
    text: `Olá, {nome}!

Proposta *sem entrada*, apenas parcelas:

• {qtd_parcelas} parcelas de *{valor_parcela}*

Assim que confirmar, te envio os dados para pagamento.`,
  },
  {
    id: 'signature_links',
    label: 'Links de assinatura',
    fields: [
      { key: 'link_pj', label: 'Link assinatura PJ', placeholder: '[LINK PARA ASSINATURA PJ]' },
      { key: 'link_pf', label: 'Link assinatura PF', placeholder: '[LINK PARA ASSINATURA PF]' },
    ],
    text: `Seguem abaixo os links para assinatura dos contratos:

🏢 *Pessoa Jurídica (PJ):*
🔗 {link_pj}

👤 *Pessoa Física (PF):*
🔗 {link_pf}

Por favor, realize as assinaturas para darmos continuidade ao processo.

Em caso de dúvidas, estamos à disposição.`,
  },
  {
    id: 'nexus_welcome_rules',
    label: 'Boas-vindas e regras',
    fields: [],
    text: `🎉 *Parabéns e seja bem-vindo(a) à Nexus!*

Agradecemos pelo seu contato e pela confiança em nossos serviços. Prezamos por uma relação transparente, responsável e profissional.

Para mantermos uma boa parceria, algumas regras são fundamentais:

📅 *Vencimentos:* não toleramos atrasos. Os pagamentos devem ser realizados rigorosamente nas datas acordadas.

⚠️ *Imprevistos:* caso tenha qualquer dificuldade, entre em contato *antes do vencimento*. A falta de comunicação poderá impactar futuras negociações.

📄 *Contrato:* confira atentamente valores, datas e condições antes da assinatura.

🤝 *Compromisso:* transparência, respeito e responsabilidade são essenciais de ambas as partes.

Agradecemos por escolher a *Nexus*. Seja bem-vindo(a)! 💙`,
  },
  {
    id: 'nexus_bank_info',
    label: 'Informações bancárias',
    fields: [],
    text: `🏦 *Informações Bancárias*

Para darmos continuidade ao processo, por favor, envie os seguintes dados:

• *Banco:*
• *Agência:*
• *Conta:*
• *Chave PIX:*
• *CNPJ:*

⚠️ *Importante:* a conta bancária e a chave PIX devem estar obrigatoriamente vinculadas ao *CNPJ da empresa contratante*.

*Nexus* 💙`,
  },
];

export function fillCobrancaMessage(
  text: string,
  values: Record<string, string>,
  nome?: string
): string {
  let out = text.replace(/\{nome\}/g, nome?.trim() || 'cliente');
  for (const [key, value] of Object.entries(values)) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    out = out.replace(new RegExp(`\\{${key}\\}`, 'g'), trimmed);
  }
  return out
    .replace(/\{link_pj\}/g, '[LINK PARA ASSINATURA PJ]')
    .replace(/\{link_pf\}/g, '[LINK PARA ASSINATURA PF]');
}
