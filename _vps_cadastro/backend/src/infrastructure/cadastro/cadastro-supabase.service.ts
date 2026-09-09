import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import ws from 'ws';
import { config } from '../../config/index.js';

/**
 * As fichas de cadastro ficam num projeto Supabase separado do CRM (o mesmo
 * que já alimentava o painel simples de leads), na tabela `clientes`.
 * Mesmo padrão dos bancos de cobrança: cliente lazy, sem sessão persistida.
 */
let client: SupabaseClient | null = null;
let warnedAnonKey = false;

export interface FichaRow {
  id: string;
  created_at: string;

  /** Financeira dona da ficha: 'empresa1'..'empresa6' */
  empresa_id: string | null;
  empresa_nome: string | null;
  /** Workspace do CRM que gerou o link */
  workspace_id: string | null;
  workspace_nome: string | null;
  /** Índice dos arquivos anexados pelo cliente (os arquivos ficam em disco) */
  documentos: unknown[] | null;
  documentos_arquivados_em: string | null;

  // Identificação
  nome_completo: string;
  whatsapp: string;
  cpf: string | null;
  cnpj?: string | null;
  rg: string | null;
  endereco_empresa?: string | null;
  telefone_empresa?: string | null;
  email: string | null;
  cep: string | null;
  endereco: string | null;
  cidade: string;

  // Atividade e renda
  tipo_renda: string | null;
  profissao: string | null;
  local_trabalho: string | null;
  tempo_atividade: string | null;
  renda_mensal: number | null;
  data_pagamento: string | null;
  chave_pix: string | null;
  valor_desejado: string;
  possui_avalista: boolean;

  // Colunas legadas do painel antigo
  trabalha_clt: boolean;
  possui_cnpj: boolean | null;
  tempo_carteira: string | null;
  tempo_trabalho: string | null;

  // Referências
  redes_sociais: string | null;
  indicado_por: string | null;
  ref1_nome: string | null;
  ref1_relacao: string | null;
  ref1_telefone: string | null;
  ref2_nome: string | null;
  ref2_relacao: string | null;
  ref2_telefone: string | null;

  // LGPD / geolocalização
  lgpd_aceito: boolean;
  lgpd_aceito_em: string | null;
  geo_latitude: number | null;
  geo_longitude: number | null;
  geo_precisao_m: number | null;
  geo_capturado_em: string | null;

  // Contato
  contatado: boolean;
  contatado_em: string | null;
  contatado_por: string | null;
  contatado_template: string | null;
  contatado_conexao: string | null;
}

export function isCadastroConfigured(): boolean {
  return Boolean(config.cadastro.supabaseUrl && config.cadastro.supabaseKey);
}

export function getCadastroSupabase(): SupabaseClient | null {
  if (!isCadastroConfigured()) return null;

  if (!client) {
    if (!config.cadastro.hasServiceRoleKey && !warnedAnonKey) {
      warnedAnonKey = true;
      console.warn(
        '[Cadastro] usando chave anon do Supabase externo. Defina ' +
          'CADASTRO_SUPABASE_SERVICE_ROLE_KEY para poder fechar as policies públicas ' +
          'de leitura/atualização da tabela clientes.'
      );
    }
    // O Node 20 não tem WebSocket nativo: sem o transporte `ws` o
    // createClient estoura na primeira chamada. Mesmo padrão do cliente
    // principal e dos bancos de cobrança.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const clientOptions: any = {
      auth: { autoRefreshToken: false, persistSession: false },
      realtime: { transport: ws },
    };
    client = createClient(config.cadastro.supabaseUrl, config.cadastro.supabaseKey, clientOptions);
  }

  return client;
}

/** Erro amigável quando o projeto externo ainda não foi configurado. */
export function requireCadastroSupabase(): SupabaseClient {
  const db = getCadastroSupabase();
  if (!db) {
    throw new Error(
      'Banco de fichas não configurado. Defina CADASTRO_SUPABASE_URL e a chave no servidor.'
    );
  }
  return db;
}

/**
 * A migration `cadastro_01_schema.sql` precisa ter sido aplicada no projeto
 * externo. Sem ela o insert falha por coluna inexistente, e a mensagem crua do
 * PostgREST não diz o que fazer.
 */
export function isMissingCadastroColumn(message: string | null | undefined): boolean {
  if (!message) return false;
  return /column .* does not exist|could not find the '.*' column|PGRST204/i.test(message);
}

export const CADASTRO_TABLE = 'clientes';
