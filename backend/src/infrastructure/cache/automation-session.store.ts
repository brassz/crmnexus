import Redis from 'ioredis';
import { config } from '../../config/index.js';
import type { AutomationSession } from '../../shared/types/automation.types.js';

const redis = new Redis(config.redis.url, { maxRetriesPerRequest: null });

function sessionKey(conversationId: string) {
  return `automation:session:${conversationId}`;
}

export async function getAutomationSession(conversationId: string): Promise<AutomationSession | null> {
  const raw = await redis.get(sessionKey(conversationId));
  if (!raw) return null;
  return JSON.parse(raw) as AutomationSession;
}

export async function saveAutomationSession(session: AutomationSession): Promise<void> {
  await redis.set(sessionKey(session.conversation_id), JSON.stringify(session), 'EX', 60 * 60 * 24 * 7);
}

export async function updateAutomationSession(
  conversationId: string,
  updates: Partial<AutomationSession>
): Promise<AutomationSession | null> {
  const current = await getAutomationSession(conversationId);
  if (!current) return null;
  const updated = { ...current, ...updates };
  await saveAutomationSession(updated);
  return updated;
}

export async function deleteAutomationSession(conversationId: string): Promise<void> {
  await redis.del(sessionKey(conversationId));
}
