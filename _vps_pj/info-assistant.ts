/** Assistente WhatsApp — consulta de clientes/cobrança por mensagem. */

function digitsOnly(value: string): string {
  return String(value || '').replace(/\D/g, '');
}

function parsePhoneList(raw: string | undefined, fallback: string[]): string[] {
  const fromEnv = (raw || '')
    .split(/[,;\s]+/)
    .map((p) => digitsOnly(p))
    .filter((p) => p.length >= 10);
  return fromEnv.length ? fromEnv : fallback.map(digitsOnly);
}

export const INFO_ASSISTANT_DEFAULTS = {
  botPhone: '5513976056168',
  allowedPhones: ['54991643580', '13978265555'],
};

export interface TenantInfoAssistantSettings {
  enabled: boolean;
  /** Conexão WhatsApp que executa o bot */
  instance_id: string | null;
  /** Números autorizados a consultar */
  allowed_phones: string[];
  /** Hora (0–23, America/Sao_Paulo) do aviso diário de vencimentos */
  digest_hour: number;
}

export function getInfoAssistantEnvConfig() {
  return {
    enabled: process.env.INFO_ASSISTANT_ENABLED !== 'false',
    botPhone: digitsOnly(process.env.INFO_ASSISTANT_BOT_PHONE || INFO_ASSISTANT_DEFAULTS.botPhone),
    allowedPhones: parsePhoneList(
      process.env.INFO_ASSISTANT_ALLOWED_PHONES,
      INFO_ASSISTANT_DEFAULTS.allowedPhones
    ),
    instanceName: (process.env.INFO_ASSISTANT_INSTANCE_NAME || '').trim().toLowerCase(),
  };
}

/** @deprecated use getInfoAssistantEnvConfig */
export function getInfoAssistantConfig() {
  return getInfoAssistantEnvConfig();
}

export function normalizeAllowedPhones(phones: unknown): string[] {
  if (!Array.isArray(phones)) return [];
  const unique = new Set<string>();
  for (const p of phones) {
    const d = digitsOnly(String(p || ''));
    if (d.length >= 10) unique.add(d);
  }
  return [...unique];
}

export function parseTenantInfoAssistantSettings(
  raw: unknown,
  envFallback = true
): TenantInfoAssistantSettings {
  const env = getInfoAssistantEnvConfig();
  const envHour = Number(process.env.INFO_ASSISTANT_DIGEST_HOUR || 8);
  const defaultHour = Number.isFinite(envHour) ? envHour : 8;

  if (!raw || typeof raw !== 'object') {
    return {
      enabled: envFallback ? env.enabled : true,
      instance_id: null,
      allowed_phones: envFallback ? [...env.allowedPhones] : [],
      digest_hour: defaultHour,
    };
  }
  const obj = raw as Record<string, unknown>;
  const phones = normalizeAllowedPhones(obj.allowed_phones);
  const hourRaw = Number(obj.digest_hour);
  return {
    enabled: obj.enabled === false ? false : true,
    instance_id: typeof obj.instance_id === 'string' && obj.instance_id ? obj.instance_id : null,
    allowed_phones: phones.length ? phones : envFallback ? [...env.allowedPhones] : [],
    digest_hour:
      Number.isFinite(hourRaw) && hourRaw >= 0 && hourRaw <= 23 ? hourRaw : defaultHour,
  };
}

/** Compara telefones BR ignorando 55 e variação de 9º dígito. */
export function phonesMatchLoose(a?: string | null, b?: string | null): boolean {
  const da = digitsOnly(a || '');
  const db = digitsOnly(b || '');
  if (!da || !db) return false;
  if (da === db) return true;
  if (da.endsWith(db) || db.endsWith(da)) return true;
  const tail = (v: string) => {
    const x = v.startsWith('55') ? v.slice(2) : v;
    return x.length >= 10 ? x.slice(-11) : x;
  };
  const ta = tail(da);
  const tb = tail(db);
  if (ta === tb) return true;
  const stripNine = (v: string) =>
    v.length === 11 && v[2] === '9' ? `${v.slice(0, 2)}${v.slice(3)}` : v;
  return stripNine(ta) === stripNine(tb);
}

export { digitsOnly as infoAssistantDigitsOnly };
