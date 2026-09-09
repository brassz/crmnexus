/**
 * Documentos exigidos na ficha de cadastro.
 *
 * A lista muda conforme o tipo de renda: quem é CLT comprova com holerite e
 * CTPS, quem é aposentado comprova com o extrato do benefício, e assim por
 * diante. O que é comum a todos aparece para qualquer tipo.
 */

export interface DocumentoRequisito {
  tipo: string;
  label: string;
  ajuda: string;
  /** Aceita mais de um arquivo (extratos de meses diferentes, por exemplo). */
  multiplo: boolean;
  /** Teto de arquivos deste tipo. */
  max: number;
}

const doc = (
  tipo: string,
  label: string,
  ajuda: string,
  multiplo = false,
  max = 1
): DocumentoRequisito => ({ tipo, label, ajuda, multiplo, max });

/** Pedidos para qualquer tipo de renda. */
const COMUNS: DocumentoRequisito[] = [
  doc(
    'identidade_frente',
    'RG ou CNH — frente',
    'Foto nítida da frente do documento, sem cortar as bordas.'
  ),
  doc('identidade_verso', 'RG ou CNH — verso', 'O verso do mesmo documento.'),
  doc(
    'selfie_documento',
    'Selfie segurando o documento',
    'Uma foto sua com o documento ao lado do rosto, dando para ler os dois.'
  ),
  doc(
    'comprovante_residencia',
    'Comprovante de residência',
    'Conta de luz, água, telefone ou internet dos últimos 3 meses.'
  ),
  doc(
    'extrato_bancario',
    'Extrato bancário dos últimos 3 meses',
    'Pode enviar um arquivo por mês. PDF do aplicativo do banco é o ideal.',
    true,
    6
  ),
];

/** Acrescentados conforme o tipo de renda declarado. */
const POR_RENDA: Record<string, DocumentoRequisito[]> = {
  clt: [
    doc(
      'holerite',
      'Últimos 3 holerites',
      'Contracheques dos três meses mais recentes.',
      true,
      3
    ),
    doc('ctps', 'Carteira de trabalho', 'A CTPS digital em PDF ou foto das páginas do contrato.'),
  ],
  servidor: [
    doc('contracheque', 'Últimos 3 contracheques', 'Contracheques do órgão.', true, 3),
  ],
  aposentado: [
    doc(
      'extrato_beneficio',
      'Extrato do benefício INSS',
      'Extrato de pagamento do benefício, do Meu INSS.'
    ),
  ],
  beneficiario: [
    doc(
      'extrato_beneficio',
      'Extrato do benefício',
      'Comprovante de pagamento do BPC ou do Bolsa Família.'
    ),
  ],
  autonomo: [],
  mei: [doc('cartao_cnpj', 'Cartão CNPJ', 'O comprovante de inscrição do MEI.')],
  empresario: [
    doc('contrato_social', 'Contrato social', 'Contrato social ou certificado de MEI da empresa.'),
  ],
  outro: [],
};

/** Ficha Nexus PJ: documentos da empresa, alinhados ao fluxo de WhatsApp. */
export const DOCUMENTOS_PJ: DocumentoRequisito[] = [
  doc(
    'identidade_frente',
    'RG ou CNH — frente',
    'Documento do sócio ou responsável, frente, sem cortar as bordas.'
  ),
  doc('identidade_verso', 'RG ou CNH — verso', 'O verso do mesmo documento.'),
  doc(
    'comprovante_residencia',
    'Comprovante de residência',
    'Conta de luz, água, telefone ou internet dos últimos 3 meses (pessoa).'
  ),
  doc(
    'endereco_empresa',
    'Comprovante de endereço da empresa',
    'Conta, contrato de locação ou documento com o endereço do CNPJ.'
  ),
  doc(
    'extrato_bancario',
    'Extrato bancário da empresa (3 meses)',
    'Conta vinculada ao CNPJ. Um arquivo por mês, de preferência PDF do banco.',
    true,
    6
  ),
  doc(
    'fotos_local',
    'Fotos do local de trabalho',
    'Fachada e interior. Pode enviar várias.',
    true,
    6
  ),
  doc('cartao_cnpj', 'Cartão CNPJ', 'Comprovante de inscrição e situação cadastral (Receita Federal).'),
];

/** Documentos que a ficha deve conter para o tipo de renda informado. */
export function documentosExigidos(tipoRenda: string, empresaId?: string): DocumentoRequisito[] {
  if (empresaId === 'nexus-pj') return DOCUMENTOS_PJ;
  return [...COMUNS, ...(POR_RENDA[tipoRenda] || [])];
}

/** Todos os tipos que podem existir, para validar o upload avulso. */
export const TIPOS_DOCUMENTO_VALIDOS = new Set<string>([
  ...COMUNS.map((d) => d.tipo),
  ...Object.values(POR_RENDA).flatMap((list) => list.map((d) => d.tipo)),
  ...DOCUMENTOS_PJ.map((d) => d.tipo),
]);

/** Catálogo por tipo de renda, entregue à ficha pública de uma vez só. */
export function catalogoDocumentos(): Record<string, DocumentoRequisito[]> {
  const tipos = ['clt', 'servidor', 'aposentado', 'beneficiario', 'autonomo', 'mei', 'empresario', 'outro'];
  return {
    ...Object.fromEntries(tipos.map((t) => [t, documentosExigidos(t)])),
    pj: DOCUMENTOS_PJ,
  };
}

export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
export const UPLOAD_MAX_ARQUIVOS = 25;

export const UPLOAD_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'application/pdf',
]);

export function extensaoDe(nome: string, mime: string): string {
  const daExtensao = (nome.match(/\.([a-z0-9]{1,5})$/i)?.[1] || '').toLowerCase();
  if (daExtensao) return `.${daExtensao}`;
  if (mime === 'application/pdf') return '.pdf';
  if (mime === 'image/png') return '.png';
  if (mime === 'image/webp') return '.webp';
  if (mime === 'image/heic' || mime === 'image/heif') return '.heic';
  return '.jpg';
}
