import Redis from 'ioredis';
import { config } from '../../config/index.js';

const redis = new Redis(config.redis.url, { maxRetriesPerRequest: null });

const CONFIRM_TTL_SEC = 60 * 60 * 18; // até o fim do dia útil
const SENT_TTL_SEC = 60 * 60 * 36;

export interface DueDigestPending {
  tenantId: string;
  runDate: string;
  totalItems: number;
  createdAt: string;
}

function confirmKey(tenantId: string, phoneDigits: string) {
  return `info-assistant:due-confirm:${tenantId}:${phoneDigits}`;
}

function sentKey(tenantId: string, runDate: string) {
  return `info-assistant:due-digest-sent:${tenantId}:${runDate}`;
}

export async function setDueDigestPending(
  tenantId: string,
  phoneDigits: string,
  pending: DueDigestPending
): Promise<void> {
  await redis.set(
    confirmKey(tenantId, phoneDigits),
    JSON.stringify(pending),
    'EX',
    CONFIRM_TTL_SEC
  );
}

export async function getDueDigestPending(
  tenantId: string,
  phoneDigits: string
): Promise<DueDigestPending | null> {
  const raw = await redis.get(confirmKey(tenantId, phoneDigits));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as DueDigestPending;
  } catch {
    return null;
  }
}

export async function clearDueDigestPending(tenantId: string, phoneDigits: string): Promise<void> {
  await redis.del(confirmKey(tenantId, phoneDigits));
}

export async function wasDueDigestSent(tenantId: string, runDate: string): Promise<boolean> {
  const v = await redis.get(sentKey(tenantId, runDate));
  return Boolean(v);
}

export async function markDueDigestSent(tenantId: string, runDate: string): Promise<void> {
  await redis.set(sentKey(tenantId, runDate), '1', 'EX', SENT_TTL_SEC);
}
