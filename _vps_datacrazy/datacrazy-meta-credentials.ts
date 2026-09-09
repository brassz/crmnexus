import { config } from '../../config/index.js';
import { datacrazyApi } from '../../infrastructure/datacrazy/datacrazy-api.service.js';

export interface DatacrazyMetaCredentials {
  accessToken: string;
  phoneNumberId: string;
  wabaId: string;
  datacrazyInstanceId: string;
}

/**
 * Resolve token / phoneNumberId / wabaId da conexão Datacrazy
 * (API remota + settings locais + .env).
 */
export async function resolveDatacrazyMetaCredentials(instance?: {
  settings?: Record<string, unknown> | null;
} | null): Promise<DatacrazyMetaCredentials | null> {
  const settings = (instance?.settings || {}) as Record<string, unknown>;
  const dcId =
    (typeof settings.datacrazy_instance_id === 'string' && settings.datacrazy_instance_id) ||
    config.whatsapp.datacrazy.instanceId ||
    '';
  if (!dcId) return null;

  let remoteConfig: Record<string, unknown> = {};
  try {
    const remote = await datacrazyApi.getInstance(dcId);
    remoteConfig = (remote?.config || {}) as Record<string, unknown>;
  } catch (err) {
    console.warn(
      '[Datacrazy] falha ao buscar instância para credenciais Meta:',
      err instanceof Error ? err.message : err
    );
  }

  const accessToken =
    (typeof remoteConfig.token === 'string' && remoteConfig.token) ||
    (typeof settings.meta_access_token === 'string' && settings.meta_access_token) ||
    '';

  const phoneNumberId =
    (typeof remoteConfig.phoneNumberId === 'string' && remoteConfig.phoneNumberId) ||
    (typeof settings.meta_phone_number_id === 'string' && settings.meta_phone_number_id) ||
    config.whatsapp.datacrazy.metaPhoneNumberId ||
    '';

  const wabaId =
    (typeof remoteConfig.wabaId === 'string' && remoteConfig.wabaId) ||
    (typeof settings.waba_id === 'string' && settings.waba_id) ||
    config.whatsapp.datacrazy.wabaId ||
    '';

  if (!accessToken || !wabaId) return null;

  return {
    accessToken,
    phoneNumberId,
    wabaId,
    datacrazyInstanceId: dcId,
  };
}
