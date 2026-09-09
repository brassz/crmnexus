import type { JwtPayload } from '../../shared/types/index.js';
import { userService } from './user.service.js';

export interface WhatsappInstanceAccess {
  id?: string;
  admin_only?: boolean | null;
  integration_type?: string | null;
  settings?: Record<string, unknown> | null;
}

export type AccessibleInstances = 'all' | Set<string>;

export function isAdminOnlyInstance(instance: WhatsappInstanceAccess): boolean {
  if (instance.admin_only === true) return true;
  return instance.settings?.admin_only === true;
}

export function getIntegrationType(instance: WhatsappInstanceAccess): string {
  if (instance.integration_type) return instance.integration_type;
  const fromSettings = instance.settings?.integration_type;
  return typeof fromSettings === 'string' ? fromSettings : 'baileys';
}

export async function resolveAccessibleInstanceIds(
  user: JwtPayload,
  tenantId = user.tenantId
): Promise<AccessibleInstances> {
  if (user.role === 'admin') return 'all';
  const ids = await userService.listInstanceIdsForUser(user.userId);
  return new Set(ids);
}

export function canUserAccessInstance(
  user: JwtPayload,
  instance: WhatsappInstanceAccess,
  accessible?: AccessibleInstances
): boolean {
  if (user.role === 'admin') return true;

  if (accessible === 'all') return true;
  if (accessible) {
    return Boolean(instance.id && accessible.has(instance.id));
  }

  // Fallback sync path (avoid when possible): admin_only blocks non-admins
  if (isAdminOnlyInstance(instance)) return false;
  return true;
}

export function filterInstancesForUser<T extends WhatsappInstanceAccess>(
  instances: T[],
  user: JwtPayload,
  accessible?: AccessibleInstances
): T[] {
  if (user.role === 'admin' || accessible === 'all') return instances;
  const allowed = accessible || new Set<string>();
  return instances.filter((instance) => instance.id && allowed.has(instance.id));
}

export function assertUserCanAccessInstance(
  user: JwtPayload,
  instance: WhatsappInstanceAccess,
  accessible?: AccessibleInstances
) {
  if (!canUserAccessInstance(user, instance, accessible)) {
    throw new Error('Você não tem permissão para usar esta conexão WhatsApp');
  }
}

export async function assertUserCanAccessInstanceAsync(
  user: JwtPayload,
  instance: WhatsappInstanceAccess
) {
  const accessible = await resolveAccessibleInstanceIds(user);
  assertUserCanAccessInstance(user, instance, accessible);
}

export type WhatsappInstanceRow = WhatsappInstanceAccess & {
  id?: string;
  instance_name?: string;
};

export function getConversationInstance(conversation: {
  whatsapp_instances?: WhatsappInstanceRow | WhatsappInstanceRow[] | null;
}): WhatsappInstanceRow | null {
  const row = conversation.whatsapp_instances;
  if (!row) return null;
  return Array.isArray(row) ? row[0] || null : row;
}

export function assertConversationBelongsToInstance(
  conversation: { instance_id?: string | null },
  instanceId: string
) {
  if (conversation.instance_id !== instanceId) {
    throw new Error('Esta conversa não pertence à conexão selecionada');
  }
}
