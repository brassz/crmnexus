import crypto from 'crypto';
import fs from 'fs';
import { z } from 'zod';
import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import { config } from '../../config/index.js';
import {
  CADASTRO_COMPANY_DEFS,
  CADASTRO_COMPANY_IDS,
  NEXUS_PJ_COMPANY_ID,
  NEXUS_PJ_FATURAMENTO,
  NEXUS_PJ_TEMPO_CNPJ,
  NEXUS_PJ_CITIES_LABEL,
  getCadastroCompanyLabel,
  isCadastroCompanyId,
  matchPjCity,
  type CadastroCompanyId,
} from '../../shared/constants/cadastro-companies.js';
import type { JwtPayload } from '../../shared/types/index.js';
import {
  CADASTRO_TABLE,
  isMissingCadastroColumn,
  requireCadastroSupabase,
  type FichaRow,
} from '../../infrastructure/cadastro/cadastro-supabase.service.js';
import {
  caminhoDoDocumento,
  efetivarRascunho,
  listarRascunho,
  type DocumentoFicha,
} from '../../infrastructure/cadastro/cadastro-storage.service.js';
import { documentosExigidos } from '../../shared/constants/cadastro-documentos.js';
import { clientDocumentService } from './client-document.service.js';

/** Versão do texto de consentimento aceito — gravada junto com a ficha. */
export const LGPD_TEXT_VERSION = '2026-09';

/**
 * "Empresa" na ficha é a origem do link: as seis financeiras (NOVIX CRED...)
 * no workspace NEXUS CRM, e NEXUS PJ no workspace Nexus 2.0.
 */
const COMPANY_IDS = [...CADASTRO_COMPANY_IDS] as CadastroCompanyId[];
const PF_COMPANY_IDS = COMPANY_IDS.filter((id) => id !== NEXUS_PJ_COMPANY_ID);

export function getCompanyLabel(id: string): string {
  return getCadastroCompanyLabel(id);
}

export function isCompanyId(id: unknown): id is CadastroCompanyId {
  return isCadastroCompanyId(id);
}

export const INCOME_TYPES = [
  { value: 'clt', label: 'CLT (carteira assinada)' },
  { value: 'servidor', label: 'Servidor público' },
  { value: 'aposentado', label: 'Aposentado / Pensionista INSS' },
  { value: 'beneficiario', label: 'Beneficiário (BPC / Bolsa Família)' },
  { value: 'autonomo', label: 'Autônomo / Informal' },
  { value: 'mei', label: 'MEI' },
  { value: 'empresario', label: 'Empresário (CNPJ)' },
  { value: 'outro', label: 'Outro' },
] as const;

export const ACTIVITY_TIMES = [
  'Menos de 3 meses',
  'De 3 a 6 meses',
  'De 6 meses a 1 ano',
  'De 1 a 3 anos',
  'Mais de 3 anos',
] as const;

export const REFERENCE_RELATIONS = [
  'Familiar',
  'Cônjuge / companheiro(a)',
  'Amigo(a)',
  'Vizinho(a)',
  'Colega de trabalho',
  'Outro',
] as const;

const INCOME_VALUES = INCOME_TYPES.map((t) => t.value);
/** Tipos de renda que implicam CNPJ — alimenta a coluna legada possui_cnpj. */
const CNPJ_INCOME = new Set(['mei', 'empresario']);

/* ------------------------------------------------------------------ */
/* Normalização e validação                                            */
/* ------------------------------------------------------------------ */

export function onlyDigits(value: string): string {
  return (value || '').replace(/\D/g, '');
}

/** Valida CPF pelos dígitos verificadores (barra 000.000.000-00 e afins). */
export function isValidCpf(raw: string): boolean {
  const cpf = onlyDigits(raw);
  if (cpf.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(cpf)) return false;

  for (const [length, position] of [
    [9, 10],
    [10, 11],
  ] as const) {
    let sum = 0;
    for (let i = 0; i < length; i += 1) {
      sum += Number(cpf[i]) * (position - i);
    }
    const rest = (sum * 10) % 11;
    const digit = rest === 10 ? 0 : rest;
    if (digit !== Number(cpf[length])) return false;
  }
  return true;
}

export function formatCpf(raw: string): string {
  const d = onlyDigits(raw);
  if (d.length !== 11) return raw;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

export function isValidCnpj(raw: string): boolean {
  const cnpj = onlyDigits(raw);
  if (cnpj.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(cnpj)) return false;
  const calc = (base: number) => {
    const weights =
      base === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < weights.length; i += 1) {
      sum += Number(cnpj[i]) * weights[i];
    }
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return calc(12) === Number(cnpj[12]) && calc(13) === Number(cnpj[13]);
}

export function formatCnpj(raw: string): string {
  const d = onlyDigits(raw);
  if (d.length !== 14) return raw;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

/**
 * Guarda o telefone em dígitos com DDI 55, que é o formato aceito por
 * /whatsapp/conversations/resolve no momento do primeiro contato.
 */
export function normalizePhone(raw: string): string {
  const digits = onlyDigits(raw);
  if (digits.length >= 12 && digits.startsWith('55')) return digits;
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return digits;
}

export function isValidPhone(raw: string): boolean {
  const digits = normalizePhone(raw);
  return digits.length === 12 || digits.length === 13;
}

/** "R$ 2.500,00" | "2500" | "2.500,50" -> 2500 | 2500.5 */
export function parseBrlToNumber(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;

  const cleaned = raw.replace(/[^\d,.-]/g, '');
  if (!cleaned) return null;
  // Formato BR: ponto é milhar, vírgula é decimal.
  const normalized = cleaned.includes(',')
    ? cleaned.replace(/\./g, '').replace(',', '.')
    : cleaned;
  const value = Number(normalized);
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
}

export function formatBrl(value: number | null): string {
  if (value === null) return '';
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value);
}

/* ------------------------------------------------------------------ */
/* Schema da ficha pública                                             */
/* ------------------------------------------------------------------ */

const trimmed = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  z
    .union([z.string(), z.null(), z.undefined()])
    .transform((v) => (typeof v === 'string' ? v.trim() : ''))
    .refine((v) => v.length <= max, { message: `Máximo de ${max} caracteres` });

const referenceSchema = z.object({
  nome: trimmed(120).min(3, 'Informe o nome do contato'),
  relacao: trimmed(60).min(2, 'Informe a relação com você'),
  telefone: trimmed(30).refine(isValidPhone, 'Telefone do contato inválido'),
});

export const fichaSubmitSchema = z.object({
  // Etapa 1 — dados pessoais
  nome_completo: trimmed(160).min(5, 'Informe seu nome completo'),
  cpf: trimmed(20).refine(isValidCpf, 'CPF inválido'),
  rg: optionalText(30),
  telefone: trimmed(30).refine(isValidPhone, 'Telefone / WhatsApp inválido'),
  cep: optionalText(12),
  endereco: trimmed(240).min(8, 'Informe o endereço completo'),
  cidade: trimmed(120).min(2, 'Informe a cidade'),
  email: optionalText(160).refine(
    (v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v),
    'E-mail inválido'
  ),

  // Etapa 2 — atividade e renda
  tipo_renda: z.enum(INCOME_VALUES as [string, ...string[]]),
  profissao: optionalText(120),
  local_trabalho: optionalText(160),
  tempo_atividade: optionalText(60),
  renda_mensal: optionalText(30),
  data_pagamento: optionalText(60),
  chave_pix: optionalText(160),
  valor_desejado: trimmed(30).min(1, 'Informe o valor desejado'),
  possui_avalista: z.coerce.boolean(),

  // Etapa 3 — referências
  redes_sociais: trimmed(240).min(2, 'Informe suas redes sociais ou escreva "Não uso"'),
  indicado_por: trimmed(160).min(2, 'Informe quem indicou ou escreva "Ninguém"'),
  referencias: z.array(referenceSchema).length(2, 'Informe dois contatos de referência'),

  // Etapa 4 — segurança
  lgpd_aceito: z.coerce
    .boolean()
    .refine((v) => v === true, 'É necessário aceitar o tratamento dos dados'),
  geo_latitude: z.coerce.number().min(-90).max(90),
  geo_longitude: z.coerce.number().min(-180).max(180),
  geo_precisao_m: z.coerce.number().nonnegative().optional(),

  /** Pasta onde os documentos foram enviados enquanto a ficha era preenchida. */
  rascunho_id: optionalText(40),

  // Nexus PJ (ignorados na ficha das financeiras)
  cnpj: optionalText(22),
  endereco_empresa: optionalText(240),
  telefone_empresa: optionalText(30),
  faturamento: optionalText(20),
});

export type FichaSubmitInput = z.infer<typeof fichaSubmitSchema>;

/* ------------------------------------------------------------------ */
/* Link por financeira                                                 */
/* ------------------------------------------------------------------ */

export interface CadastroLink {
  empresa_id: string;
  empresa_nome: string;
  brand: string;
  token: string;
  url: string;
  enabled: boolean;
  updated_at: string | null;
}

interface StoredCompanyLink {
  token?: string;
  enabled?: boolean;
  updated_at?: string;
}

/** tenants.settings.cadastro = { companies: { empresa1: {...}, ... } } */
interface StoredCadastro {
  companies?: Record<string, StoredCompanyLink>;
}

function buildUrl(token: string): string {
  return `${config.cadastro.publicBaseUrl}/cadastro/${token}`;
}

function generateToken(): string {
  return crypto.randomBytes(16).toString('hex');
}

export class CadastroService {
  private db = getSupabaseAdmin();

  /* ---------------------------------------------------------------- */
  /* Acesso por login                                                  */
  /* ---------------------------------------------------------------- */

  /**
   * Empresas que o login pode ver neste workspace.
   * NEXUS CRM: financeiras atribuídas (admin vê as seis).
   * Nexus 2.0: só NEXUS PJ — o atendente já está no workspace PJ.
   */
  async resolveAllowedCompanies(user: JwtPayload, tenantId: string): Promise<CadastroCompanyId[]> {
    const { data: tenant } = await this.db
      .from('tenants')
      .select('slug')
      .eq('id', tenantId)
      .maybeSingle();

    if (tenant?.slug === 'nexus-2-0') {
      return [NEXUS_PJ_COMPANY_ID];
    }

    if (user.role === 'admin') return [...PF_COMPANY_IDS];

    const { data } = await this.db
      .from('users')
      .select('settings')
      .eq('id', user.userId)
      .maybeSingle();

    const ids = (data?.settings as Record<string, unknown> | null)?.cobranca_company_ids;
    if (!Array.isArray(ids)) return [];
    return ids.filter((id): id is CadastroCompanyId => isCadastroCompanyId(id) && id !== NEXUS_PJ_COMPANY_ID);
  }

  private async assertCompanyAccess(user: JwtPayload, tenantId: string, empresaId: string): Promise<void> {
    const allowed = await this.resolveAllowedCompanies(user, tenantId);
    if (!allowed.includes(empresaId as CadastroCompanyId)) {
      throw new Error(`Sem permissão para a empresa ${getCompanyLabel(empresaId)}`);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Tokens                                                           */
  /* ---------------------------------------------------------------- */

  private async readCadastro(tenantId: string): Promise<{
    settings: Record<string, unknown>;
    cadastro: StoredCadastro;
    tenantName: string;
    logoUrl: string | null;
  }> {
    const { data, error } = await this.db
      .from('tenants')
      .select('name, logo_url, settings')
      .eq('id', tenantId)
      .maybeSingle();

    if (error || !data) throw new Error('Workspace não encontrado');

    const settings = (data.settings || {}) as Record<string, unknown>;
    const raw = (settings.cadastro || {}) as StoredCadastro;
    return {
      settings,
      cadastro: { companies: raw.companies || {} },
      tenantName: data.name as string,
      logoUrl: (data.logo_url as string | null) || null,
    };
  }

  private async writeCadastro(
    tenantId: string,
    settings: Record<string, unknown>,
    cadastro: StoredCadastro
  ): Promise<void> {
    const { error } = await this.db
      .from('tenants')
      .update({ settings: { ...settings, cadastro } })
      .eq('id', tenantId);
    if (error) throw new Error(error.message);
  }

  private toLink(empresaId: string, stored: StoredCompanyLink): CadastroLink {
    const def = CADASTRO_COMPANY_DEFS.find((c) => c.id === empresaId);
    return {
      empresa_id: empresaId,
      empresa_nome: def?.label || empresaId,
      brand: def?.brand || '',
      token: stored.token!,
      url: buildUrl(stored.token!),
      enabled: stored.enabled !== false,
      updated_at: stored.updated_at || null,
    };
  }

  /**
   * Links das empresas que o login pode ver, criando o token que ainda não
   * existir. Cada empresa tem o seu link, independente das outras.
   */
  async listLinks(tenantId: string, user: JwtPayload): Promise<CadastroLink[]> {
    const allowed = await this.resolveAllowedCompanies(user, tenantId);
    if (!allowed.length) return [];

    const { settings, cadastro } = await this.readCadastro(tenantId);
    const companies = { ...(cadastro.companies || {}) };

    let created = false;
    for (const empresaId of allowed) {
      if (!companies[empresaId]?.token) {
        companies[empresaId] = {
          token: generateToken(),
          enabled: true,
          updated_at: new Date().toISOString(),
        };
        created = true;
      }
    }
    if (created) await this.writeCadastro(tenantId, settings, { companies });

    // Mantém a ordem canônica das seis empresas.
    return COMPANY_IDS.filter((id) => allowed.includes(id)).map((id) =>
      this.toLink(id, companies[id])
    );
  }

  /** Gera um token novo; o link anterior daquela empresa para de funcionar. */
  async rotateToken(
    tenantId: string,
    user: JwtPayload,
    empresaId: string
  ): Promise<CadastroLink> {
    if (!isCompanyId(empresaId)) throw new Error('Empresa inválida');
    await this.assertCompanyAccess(user, tenantId, empresaId);

    const { settings, cadastro } = await this.readCadastro(tenantId);
    const companies = { ...(cadastro.companies || {}) };
    companies[empresaId] = {
      token: generateToken(),
      enabled: companies[empresaId]?.enabled !== false,
      updated_at: new Date().toISOString(),
    };
    await this.writeCadastro(tenantId, settings, { companies });
    return this.toLink(empresaId, companies[empresaId]);
  }

  async setEnabled(
    tenantId: string,
    user: JwtPayload,
    empresaId: string,
    enabled: boolean
  ): Promise<CadastroLink> {
    if (!isCompanyId(empresaId)) throw new Error('Empresa inválida');
    await this.assertCompanyAccess(user, tenantId, empresaId);

    const { settings, cadastro } = await this.readCadastro(tenantId);
    const companies = { ...(cadastro.companies || {}) };
    companies[empresaId] = {
      token: companies[empresaId]?.token || generateToken(),
      enabled,
      updated_at: new Date().toISOString(),
    };
    await this.writeCadastro(tenantId, settings, { companies });
    return this.toLink(empresaId, companies[empresaId]);
  }

  /**
   * Resolve o token público para a empresa. Devolve só o necessário para a
   * ficha se identificar — a página pública não conhece ids internos.
   */
  async resolveToken(token: string): Promise<{
    tenantId: string;
    tenantName: string;
    empresaId: CadastroCompanyId;
    empresaNome: string;
    logoUrl: string | null;
  }> {
    const clean = (token || '').trim();
    if (!/^[a-f0-9]{16,64}$/i.test(clean)) throw new Error('Link de cadastro não encontrado');

    const { data: tenants } = await this.db
      .from('tenants')
      .select('id, name, logo_url, settings')
      .eq('is_active', true);

    for (const tenant of tenants || []) {
      const cadastro = ((tenant.settings || {}) as Record<string, StoredCadastro>).cadastro;
      const companies = cadastro?.companies || {};
      for (const [empresaId, stored] of Object.entries(companies)) {
        if (stored?.token !== clean) continue;
        if (!isCompanyId(empresaId)) continue;
        if (stored.enabled === false) {
          throw new Error('Este link de cadastro está desativado');
        }
        return {
          tenantId: tenant.id as string,
          tenantName: tenant.name as string,
          empresaId,
          empresaNome: getCompanyLabel(empresaId),
          logoUrl: (tenant.logo_url as string | null) || null,
        };
      }
    }

    throw new Error('Link de cadastro não encontrado');
  }

  /* ---------------------------------------------------------------- */
  /* Envio da ficha (público)                                          */
  /* ---------------------------------------------------------------- */

  /**
   * Junta o que já estava na ficha com o que acabou de ser enviado. Um tipo
   * reenviado substitui o anterior; os que não vieram de novo continuam lá,
   * para o cliente poder completar a ficha sem refazer tudo.
   */
  private mesclarDocumentos(
    atuais: DocumentoFicha[],
    novos: DocumentoFicha[]
  ): DocumentoFicha[] {
    if (!novos.length) return atuais;
    const tiposReenviados = new Set(novos.map((d) => d.tipo));
    return [...atuais.filter((d) => !tiposReenviados.has(d.tipo)), ...novos];
  }

  private faltamDocumentos(tipoRenda: string, docs: DocumentoFicha[], empresaId?: string): string[] {
    const enviados = new Set(docs.map((d) => d.tipo));
    return documentosExigidos(tipoRenda, empresaId)
      .filter((req) => !enviados.has(req.tipo))
      .map((req) => req.label);
  }

  private assertFichaPj(input: FichaSubmitInput): void {
    if (!isValidCnpj(input.cnpj || '')) {
      throw new Error('CNPJ inválido');
    }
    if (!matchPjCity(input.cidade)) {
      throw new Error(`Este canal atende ${NEXUS_PJ_CITIES_LABEL}.`);
    }
    if (!input.email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(input.email)) {
      throw new Error('Informe um e-mail válido');
    }
    if (!input.profissao || input.profissao.length < 2) {
      throw new Error('Informe a atividade da empresa');
    }
    if (!NEXUS_PJ_TEMPO_CNPJ.includes(input.tempo_atividade as (typeof NEXUS_PJ_TEMPO_CNPJ)[number])) {
      throw new Error('Informe há quanto tempo o CNPJ está ativo');
    }
    if (!NEXUS_PJ_FATURAMENTO.some((f) => f.value === input.faturamento)) {
      throw new Error('Informe a média de faturamento');
    }
    if ((input.endereco_empresa || '').length < 8) {
      throw new Error('Informe o endereço da empresa');
    }
    if (!isValidPhone(input.telefone_empresa || '')) {
      throw new Error('Telefone da empresa inválido');
    }
    const valor = onlyDigits(input.valor_desejado);
    if (!['500', '1000', '2000'].includes(valor)) {
      throw new Error('Escolha R$ 500, R$ 1.000 ou R$ 2.000');
    }
    if (valor === '2000' && !input.possui_avalista) {
      throw new Error('O crédito de R$ 2.000 exige avalista');
    }
  }

  async submit(
    token: string,
    input: FichaSubmitInput,
    meta: { ip?: string | null; userAgent?: string | null }
  ): Promise<{ id: string; empresa_nome: string; documentos: number }> {
    const empresa = await this.resolveToken(token);
    const db = requireCadastroSupabase();
    const isPj = empresa.empresaId === NEXUS_PJ_COMPANY_ID;
    if (isPj) this.assertFichaPj(input);

    const phone = normalizePhone(input.telefone);
    const cpf = formatCpf(input.cpf);
    const cnpj = isPj ? formatCnpj(input.cnpj || '') : null;
    const renda = isPj
      ? ({ '0-10': 5000, '10-60': 35000, '60+': 80000 }[input.faturamento || ''] ?? null)
      : parseBrlToNumber(input.renda_mensal);
    const valorDesejado = isPj
      ? formatBrl(Number(onlyDigits(input.valor_desejado)))
      : parseBrlToNumber(input.valor_desejado);
    const now = new Date().toISOString();
    const [ref1, ref2] = input.referencias;
    const tipoRenda = isPj ? 'empresario' : input.tipo_renda;
    const faturaLabel = NEXUS_PJ_FATURAMENTO.find((f) => f.value === input.faturamento)?.label;

    const payload: Record<string, unknown> = {
      empresa_id: empresa.empresaId,
      empresa_nome: empresa.empresaNome,
      workspace_id: empresa.tenantId,
      workspace_nome: empresa.tenantName,

      nome_completo: input.nome_completo,
      whatsapp: phone,
      cpf,
      rg: input.rg || null,
      email: input.email || null,
      cep: input.cep ? onlyDigits(input.cep) : null,
      endereco: input.endereco,
      cidade: isPj ? matchPjCity(input.cidade) || input.cidade : input.cidade,

      tipo_renda: tipoRenda,
      profissao: input.profissao || null,
      local_trabalho: input.local_trabalho || null,
      tempo_atividade: input.tempo_atividade || null,
      renda_mensal: renda,
      data_pagamento: isPj ? faturaLabel || null : input.data_pagamento || null,
      chave_pix: input.chave_pix || null,
      valor_desejado:
        typeof valorDesejado === 'string'
          ? valorDesejado
          : valorDesejado !== null
            ? formatBrl(valorDesejado)
            : input.valor_desejado,
      possui_avalista: isPj ? onlyDigits(input.valor_desejado) === '2000' || input.possui_avalista : input.possui_avalista,

      trabalha_clt: tipoRenda === 'clt',
      possui_cnpj: isPj || CNPJ_INCOME.has(tipoRenda),
      tempo_carteira: tipoRenda === 'clt' ? input.tempo_atividade || null : null,
      tempo_trabalho: input.tempo_atividade || null,

      redes_sociais: input.redes_sociais,
      indicado_por: input.indicado_por,
      ref1_nome: ref1.nome,
      ref1_relacao: ref1.relacao,
      ref1_telefone: normalizePhone(ref1.telefone),
      ref2_nome: ref2.nome,
      ref2_relacao: ref2.relacao,
      ref2_telefone: normalizePhone(ref2.telefone),

      lgpd_aceito: true,
      lgpd_aceito_em: now,
      lgpd_texto_versao: LGPD_TEXT_VERSION,
      geo_latitude: input.geo_latitude,
      geo_longitude: input.geo_longitude,
      geo_precisao_m: input.geo_precisao_m ?? null,
      geo_capturado_em: now,
      ip_origem: meta.ip || null,
      user_agent: (meta.userAgent || '').slice(0, 300) || null,
      atualizado_em: now,
    };

    // Colunas da migration cadastro_05: só entram na ficha PJ, para a ficha
    // das financeiras continuar gravando mesmo sem o script aplicado.
    if (isPj) {
      payload.cnpj = cnpj;
      payload.endereco_empresa = input.endereco_empresa || null;
      payload.telefone_empresa = normalizePhone(input.telefone_empresa || '');
    }

    // Reenvio da mesma pessoa na mesma empresa atualiza a ficha em vez de
    // duplicar, preservando o que o atendente já registrou de contato.
    let existing = (
      await db
        .from(CADASTRO_TABLE)
        .select('id, documentos')
        .eq('empresa_id', empresa.empresaId)
        .eq('workspace_id', empresa.tenantId)
        .eq('cpf', cpf)
        .limit(1)
    ).data;

    if (!existing?.[0]?.id && isPj && cnpj) {
      existing = (
        await db
          .from(CADASTRO_TABLE)
          .select('id, documentos')
          .eq('empresa_id', empresa.empresaId)
          .eq('workspace_id', empresa.tenantId)
          .eq('cnpj', cnpj)
          .limit(1)
      ).data;
    }

    const fichaId = (existing?.[0]?.id as string) || crypto.randomUUID();
    const jaGravados = (existing?.[0]?.documentos as DocumentoFicha[] | null) || [];

    // Só lê o rascunho por enquanto. Mover os arquivos antes de validar faria o
    // cliente perder os anexos justamente quando o envio é recusado.
    const pendentes = input.rascunho_id ? listarRascunho(input.rascunho_id) : [];
    const documentos = this.mesclarDocumentos(jaGravados, pendentes);

    const faltando = this.faltamDocumentos(tipoRenda, documentos, empresa.empresaId);
    if (faltando.length) {
      throw new Error(`Faltam documentos: ${faltando.join(', ')}`);
    }

    if (existing?.[0]?.id) {
      const { error } = await db
        .from(CADASTRO_TABLE)
        .update({ ...payload, documentos })
        .eq('id', fichaId);
      if (error) throw this.translateWriteError(error.message);
    } else {
      // Sem .select(): o RETURNING do PostgREST exige policy de SELECT, que o
      // hardening removeu de propósito. Gerando o id aqui, o envio da ficha
      // continua funcionando mesmo que o servidor só tenha a chave anon.
      const { error } = await db
        .from(CADASTRO_TABLE)
        .insert({ id: fichaId, ...payload, documentos, contatado: false });
      if (error) throw this.translateWriteError(error.message);
    }

    // A ficha já está salva: agora os arquivos podem sair do rascunho. Nesta
    // ordem, uma falha na gravação deixa o rascunho intacto para o cliente
    // tentar de novo, em vez de apagar o que ele enviou.
    if (pendentes.length) {
      efetivarRascunho(input.rascunho_id!, empresa.empresaId, fichaId);
    }

    return { id: fichaId, empresa_nome: empresa.empresaNome, documentos: documentos.length };
  }

  /* ---------------------------------------------------------------- */
  /* Documentos (painel)                                               */
  /* ---------------------------------------------------------------- */

  /** Abre um documento da ficha, checando o acesso do login àquela empresa. */
  async getDocumento(
    tenantId: string,
    user: JwtPayload,
    fichaId: string,
    docId: string
  ): Promise<{ doc: DocumentoFicha; caminho: string }> {
    const ficha = await this.get(tenantId, user, fichaId);
    const docs = (ficha.documentos || []) as DocumentoFicha[];
    const doc = docs.find((d) => d.id === docId);
    if (!doc) throw new Error('Documento não encontrado');

    const caminho = caminhoDoDocumento(ficha.empresa_id || '', ficha.id, doc);
    if (!fs.existsSync(caminho)) {
      throw new Error('O arquivo deste documento não está mais no servidor');
    }
    return { doc, caminho };
  }

  /**
   * Copia os documentos da ficha para a Documentação do cliente no CRM. É o
   * que faz a análise de crédito enxergar o que a pessoa mandou no cadastro,
   * em vez de pedir tudo de novo pelo WhatsApp.
   */
  async arquivarDocumentosNoCliente(
    tenantId: string,
    user: JwtPayload,
    fichaId: string,
    conversationId: string
  ): Promise<number> {
    const ficha = await this.get(tenantId, user, fichaId);
    const docs = (ficha.documentos || []) as DocumentoFicha[];
    if (!docs.length) return 0;

    const { clientId } = await clientDocumentService.resolveClientForConversation(
      tenantId,
      user.userId,
      conversationId
    );

    const rotulos = new Map(
      documentosExigidos(ficha.tipo_renda || 'outro', ficha.empresa_id || undefined).map((r) => [
        r.tipo,
        r.label,
      ])
    );

    let arquivados = 0;
    for (const doc of docs) {
      const caminho = caminhoDoDocumento(ficha.empresa_id || '', ficha.id, doc);
      if (!fs.existsSync(caminho)) continue;
      try {
        await clientDocumentService.archiveExternalFile({
          tenantId,
          userId: user.userId,
          clientId,
          sourcePath: caminho,
          displayName: `${rotulos.get(doc.tipo) || doc.tipo} — ${ficha.nome_completo}`,
          mimetype: doc.mime,
        });
        arquivados += 1;
      } catch (err) {
        // Um documento repetido ou ilegível não pode impedir o atendimento.
        console.warn('[Cadastro] falha ao arquivar documento:', (err as Error).message);
      }
    }

    if (arquivados) {
      const db = requireCadastroSupabase();
      await db
        .from(CADASTRO_TABLE)
        .update({ documentos_arquivados_em: new Date().toISOString() })
        .eq('id', fichaId);
    }

    return arquivados;
  }

  /**
   * Sem a service_role o backend não lê a tabela (o hardening removeu a policy
   * pública de SELECT), e o painel ficaria vazio sem explicar por quê.
   */
  private assertPanelReadable(rowCount: number): void {
    if (rowCount > 0 || config.cadastro.hasServiceRoleKey) return;
    throw new Error(
      'O painel não consegue ler as fichas: a leitura pública da tabela foi ' +
        'fechada e o servidor ainda usa a chave anon. Configure ' +
        'CADASTRO_SUPABASE_SERVICE_ROLE_KEY e reinicie a API.'
    );
  }

  private translateWriteError(message: string): Error {
    // empresa_id nasceu UUID na migration 01; a 03 converte para TEXT.
    if (/invalid input syntax for type uuid/i.test(message)) {
      return new Error(
        'A coluna empresa_id ainda está como UUID. Aplique ' +
          'database/cadastro_03_empresas.sql no Supabase de cadastro.'
      );
    }
    if (isMissingCadastroColumn(message) && /cnpj|endereco_empresa|telefone_empresa/i.test(message)) {
      return new Error(
        'A tabela de fichas ainda não tem as colunas da ficha PJ. Aplique ' +
          'database/cadastro_05_pj.sql no Supabase de cadastro e tente novamente.'
      );
    }
    if (isMissingCadastroColumn(message)) {
      return new Error(
        'A tabela de fichas está desatualizada. Aplique os scripts de database/ ' +
          '(cadastro_01 a cadastro_05) no Supabase de cadastro e tente novamente.'
      );
    }
    return new Error(message);
  }

  /* ---------------------------------------------------------------- */
  /* Painel (autenticado)                                              */
  /* ---------------------------------------------------------------- */

  /** Empresas visíveis ao login, com o total de fichas de cada uma. */
  async listCompanies(
    tenantId: string,
    user: JwtPayload
  ): Promise<Array<{ id: string; label: string; brand: string; total: number; pendentes: number }>> {
    const allowed = await this.resolveAllowedCompanies(user, tenantId);
    if (!allowed.length) return [];

    const db = requireCadastroSupabase();
    const { data, error } = await db
      .from(CADASTRO_TABLE)
      .select('empresa_id, contatado')
      .eq('workspace_id', tenantId)
      .in('empresa_id', allowed);

    if (error) throw this.translateReadError(error.message);
    this.assertPanelReadable((data || []).length);

    return COMPANY_IDS.filter((id) => allowed.includes(id)).map((id) => {
      const rows = (data || []).filter((r) => r.empresa_id === id);
      return {
        id,
        label: getCompanyLabel(id),
        brand: CADASTRO_COMPANY_DEFS.find((c) => c.id === id)?.brand || '',
        total: rows.length,
        pendentes: rows.filter((r) => !r.contatado).length,
      };
    });
  }

  async list(
    tenantId: string,
    user: JwtPayload,
    filters: {
      empresa_id?: string;
      status?: 'todos' | 'pendentes' | 'contatados';
      search?: string;
      limit?: number;
    } = {}
  ): Promise<{ items: FichaRow[]; total: number; pendentes: number }> {
    const allowed = await this.resolveAllowedCompanies(user, tenantId);
    if (!allowed.length) return { items: [], total: 0, pendentes: 0 };

    // Uma empresa específica só passa se estiver entre as permitidas.
    let scope: string[] = allowed;
    if (filters.empresa_id) {
      if (!allowed.includes(filters.empresa_id as CadastroCompanyId)) {
        throw new Error(`Sem permissão para a empresa ${getCompanyLabel(filters.empresa_id)}`);
      }
      scope = [filters.empresa_id];
    }

    const db = requireCadastroSupabase();
    const limit = Math.min(Math.max(filters.limit || 300, 1), 1000);

    // workspace_id + empresa_id são obrigatórios: a tabela é compartilhada,
    // e sem eles um login veria fichas de empresa a que não tem acesso.
    let query = db
      .from(CADASTRO_TABLE)
      .select('*')
      .eq('workspace_id', tenantId)
      .in('empresa_id', scope)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (filters.status === 'pendentes') query = query.eq('contatado', false);
    if (filters.status === 'contatados') query = query.eq('contatado', true);

    // Vírgula, parênteses e aspas fazem parte da gramática de filtro do
    // PostgREST: se passarem cruas, a busca do usuário corrompe a query.
    const search = (filters.search || '').replace(/[,()"']/g, ' ').trim();
    if (search) {
      const digits = onlyDigits(search);
      const clauses = [`nome_completo.ilike.%${search}%`, `cidade.ilike.%${search}%`];
      if (digits.length >= 3) {
        // O CPF é gravado formatado (000.000.000-00). Intercalar curingas entre
        // os dígitos faz a busca casar tanto com a pontuação quanto sem ela.
        clauses.push(`cpf.ilike.%${digits.split('').join('%')}%`);
        clauses.push(`whatsapp.ilike.%${digits}%`);
        if (digits.length >= 8 && scope.includes(NEXUS_PJ_COMPANY_ID)) {
          clauses.push(`cnpj.ilike.%${digits.split('').join('%')}%`);
        }
      }
      query = query.or(clauses.join(','));
    }

    const { data, error } = await query;
    if (error) throw this.translateReadError(error.message);
    this.assertPanelReadable((data || []).length);

    const items = (data || []) as FichaRow[];
    return {
      items,
      total: items.length,
      pendentes: items.filter((f) => !f.contatado).length,
    };
  }

  async get(tenantId: string, user: JwtPayload, id: string): Promise<FichaRow> {
    const allowed = await this.resolveAllowedCompanies(user, tenantId);
    if (!allowed.length) throw new Error('Ficha não encontrada');

    const db = requireCadastroSupabase();
    const { data, error } = await db
      .from(CADASTRO_TABLE)
      .select('*')
      .eq('id', id)
      .eq('workspace_id', tenantId)
      .in('empresa_id', allowed)
      .maybeSingle();

    if (error) throw this.translateReadError(error.message);
    this.assertPanelReadable(data ? 1 : 0);
    if (!data) throw new Error('Ficha não encontrada');
    return data as FichaRow;
  }

  /** Marca a ficha como contatada depois que o template foi disparado. */
  async markContacted(
    tenantId: string,
    user: JwtPayload,
    id: string,
    info: { templateName?: string | null; connectionName?: string | null }
  ): Promise<FichaRow> {
    await this.get(tenantId, user, id);
    const db = requireCadastroSupabase();

    const { data, error } = await db
      .from(CADASTRO_TABLE)
      .update({
        contatado: true,
        contatado_em: new Date().toISOString(),
        contatado_por: user.name || null,
        contatado_template: info.templateName || null,
        contatado_conexao: info.connectionName || null,
        atualizado_em: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('workspace_id', tenantId)
      .select('*')
      .single();

    if (error) throw this.translateReadError(error.message);
    return data as FichaRow;
  }

  async setContacted(
    tenantId: string,
    user: JwtPayload,
    id: string,
    contatado: boolean
  ): Promise<FichaRow> {
    await this.get(tenantId, user, id);
    const db = requireCadastroSupabase();

    const { data, error } = await db
      .from(CADASTRO_TABLE)
      .update({ contatado, atualizado_em: new Date().toISOString() })
      .eq('id', id)
      .eq('workspace_id', tenantId)
      .select('*')
      .single();

    if (error) throw this.translateReadError(error.message);
    return data as FichaRow;
  }

  private translateReadError(message: string): Error {
    if (/invalid input syntax for type uuid/i.test(message)) {
      return new Error(
        'A coluna empresa_id ainda está como UUID. Aplique ' +
          'database/cadastro_03_empresas.sql no Supabase de cadastro.'
      );
    }
    if (isMissingCadastroColumn(message)) {
      return new Error(
        'A tabela de fichas está desatualizada. Aplique os scripts de database/ ' +
          '(cadastro_01 a cadastro_04) no Supabase de cadastro.'
      );
    }
    if (/permission denied|row-level security/i.test(message)) {
      return new Error(
        'Sem permissão de leitura no banco de fichas. Configure ' +
          'CADASTRO_SUPABASE_SERVICE_ROLE_KEY no servidor.'
      );
    }
    return new Error(message);
  }
}

export const cadastroService = new CadastroService();
