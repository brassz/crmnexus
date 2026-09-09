/** Financeira (NOVIX CRED, LITORAL CRED, ...) visível ao login. */
export interface Empresa {
  id: string;
  label: string;
  brand: string;
  total: number;
  pendentes: number;
}

/** Arquivo anexado pelo cliente. O binário fica no disco da VPS. */
export interface DocumentoFicha {
  id: string;
  tipo: string;
  nome: string;
  mime: string;
  tamanho: number;
  enviado_em: string;
}

/** Ficha de cadastro vinda do Supabase de cadastro (tabela `clientes`). */
export interface Ficha {
  id: string;
  created_at: string;

  /** 'empresa1'..'empresa6' */
  empresa_id: string | null;
  empresa_nome: string | null;
  workspace_id: string | null;
  workspace_nome: string | null;

  nome_completo: string;
  whatsapp: string;
  cpf: string | null;
  cnpj?: string | null;
  rg: string | null;
  email: string | null;
  cep: string | null;
  endereco: string | null;
  endereco_empresa?: string | null;
  telefone_empresa?: string | null;
  cidade: string;

  tipo_renda: string | null;
  profissao: string | null;
  local_trabalho: string | null;
  tempo_atividade: string | null;
  renda_mensal: number | null;
  data_pagamento: string | null;
  chave_pix: string | null;
  valor_desejado: string;
  possui_avalista: boolean;

  trabalha_clt: boolean;
  possui_cnpj: boolean | null;
  tempo_carteira: string | null;
  tempo_trabalho: string | null;

  redes_sociais: string | null;
  indicado_por: string | null;
  ref1_nome: string | null;
  ref1_relacao: string | null;
  ref1_telefone: string | null;
  ref2_nome: string | null;
  ref2_relacao: string | null;
  ref2_telefone: string | null;

  lgpd_aceito: boolean;
  lgpd_aceito_em: string | null;
  geo_latitude: number | null;
  geo_longitude: number | null;
  geo_precisao_m: number | null;
  geo_capturado_em: string | null;

  documentos: DocumentoFicha[] | null;
  documentos_arquivados_em: string | null;

  contatado: boolean;
  contatado_em: string | null;
  contatado_por: string | null;
  contatado_template: string | null;
  contatado_conexao: string | null;
}

export interface FichaListResponse {
  items: Ficha[];
  total: number;
  pendentes: number;
}
