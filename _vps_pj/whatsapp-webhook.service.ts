import { config } from '../../config/index.js';

const WEBHOOK_EVENTS = [
  'MESSAGES_UPSERT',
  'CONNECTION_UPDATE',
  'QRCODE_UPDATED',
  'MESSAGES_UPDATE',
] as const;

export function getWebhookEvents() {
  return [...WEBHOOK_EVENTS];
}

/** URL que a Evolution API usa para entregar webhooks (rede Docker interna quando possível). */
export function buildInstanceWebhookUrl(instanceName: string): string {
  const base = (config.webhook.baseUrl || config.apiUrl).replace(/\/$/, '');
  return `${base}/api/whatsapp/webhook/${instanceName}`;
}
