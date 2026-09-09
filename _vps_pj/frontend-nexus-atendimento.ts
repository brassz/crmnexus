/** Conexão exclusiva do fluxo de boas-vindas PJ. */
export const NEXUS_ATENDIMENTO_DISPLAY_NAME = 'Nexus Atendimento';
export const NEXUS_ATENDIMENTO_PHONE_DIGITS = '16982088844';

function digitsOnly(value: string | null | undefined): string {
  return String(value || '').replace(/\D/g, '');
}

function normalizeNameKey(value: string | null | undefined): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isNexusAtendimentoPhone(phone: string | null | undefined): boolean {
  const digits = digitsOnly(phone);
  if (!digits) return false;
  return (
    digits === NEXUS_ATENDIMENTO_PHONE_DIGITS ||
    digits === `55${NEXUS_ATENDIMENTO_PHONE_DIGITS}` ||
    digits.endsWith(NEXUS_ATENDIMENTO_PHONE_DIGITS)
  );
}

export function isNexusAtendimentoName(name: string | null | undefined): boolean {
  const key = normalizeNameKey(name);
  if (!key) return false;
  return (
    key === 'nexus atendimento' ||
    key.includes('nexus atendimento') ||
    key.includes('atendimento nexus oficial') ||
    key.includes('atendimento nexus')
  );
}

export function isNexusAtendimentoInstance(instance: {
  name?: string | null;
  instance_name?: string | null;
  phone_number?: string | null;
} | null | undefined): boolean {
  if (!instance) return false;
  if (isNexusAtendimentoPhone(instance.phone_number)) return true;
  return isNexusAtendimentoName(instance.name) || isNexusAtendimentoName(instance.instance_name);
}
