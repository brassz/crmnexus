import Redis from 'ioredis';
import { config } from '../../config/index.js';
import { getSupabaseAdmin } from '../database/supabase.js';
import type { AutomationSession } from '../../shared/types/automation.types.js';

const META_KEYS = ['__last_event_id', '__trigger_event_id', '__last_input_event_id', '__last_inbound_external_id', '__sent_nodes'] as const;

const redis = new Redis(config.redis.url, { maxRetriesPerRequest: null });

function sessionKey(conversationId: string) {
  return `automation:session:${conversationId}`;
}

function publicVariables(variables: Record<string, unknown> = {}): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(variables)) {
    if (META_KEYS.includes(key as (typeof META_KEYS)[number])) continue;
    if (typeof value === 'string') result[key] = value;
  }
  return result;
}

function fromDbRow(row: {
  conversation_id: string;
  tenant_id: string;
  automation_id: string;
  current_node: string;
  variables?: Record<string, unknown>;
  status: AutomationSession['status'];
}): AutomationSession {
  const raw = row.variables || {};
  const sent = raw.__sent_nodes;
  return {
    id: row.conversation_id,
    tenant_id: row.tenant_id,
    automation_id: row.automation_id,
    conversation_id: row.conversation_id,
    current_node: row.current_node,
    variables: publicVariables(raw),
    status: row.status,
    last_event_id: typeof raw.__last_event_id === 'string' ? raw.__last_event_id : undefined,
    trigger_event_id: typeof raw.__trigger_event_id === 'string' ? raw.__trigger_event_id : undefined,
    last_input_event_id: typeof raw.__last_input_event_id === 'string' ? raw.__last_input_event_id : undefined,
    last_inbound_external_id: typeof raw.__last_inbound_external_id === 'string' ? raw.__last_inbound_external_id : undefined,
    sent_nodes: Array.isArray(sent) ? sent.filter((n): n is string => typeof n === 'string') : undefined,
  };
}

function toDbRow(session: AutomationSession) {
  return {
    tenant_id: session.tenant_id,
    automation_id: session.automation_id,
    conversation_id: session.conversation_id,
    current_node: session.current_node,
    status: session.status,
    variables: {
      ...session.variables,
      __last_event_id: session.last_event_id || null,
      __trigger_event_id: session.trigger_event_id || null,
      __last_input_event_id: session.last_input_event_id || null,
      __last_inbound_external_id: session.last_inbound_external_id || null,
      __sent_nodes: session.sent_nodes || [],
    },
  };
}

async function persistToDb(session: AutomationSession): Promise<void> {
  try {
    const { error } = await getSupabaseAdmin()
      .from('automation_sessions')
      .upsert(toDbRow(session), { onConflict: 'conversation_id,automation_id' });
    if (error) {
      console.warn('[Automation] persist session:', error.message);
    }
  } catch (err) {
    console.warn('[Automation] persist session:', err instanceof Error ? err.message : err);
  }
}

async function loadFromDb(conversationId: string): Promise<AutomationSession | null> {
  try {
    const { data, error } = await getSupabaseAdmin()
      .from('automation_sessions')
      .select('*')
      .eq('conversation_id', conversationId)
      .eq('status', 'active')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    return fromDbRow(data);
  } catch {
    return null;
  }
}

export async function getAutomationSession(conversationId: string): Promise<AutomationSession | null> {
  try {
    const raw = await redis.get(sessionKey(conversationId));
    if (raw) return JSON.parse(raw) as AutomationSession;
  } catch (err) {
    console.warn('[Automation] redis get:', err instanceof Error ? err.message : err);
  }

  const fromDb = await loadFromDb(conversationId);
  if (fromDb) {
    try {
      await redis.set(sessionKey(conversationId), JSON.stringify(fromDb), 'EX', 60 * 60 * 24 * 7);
    } catch {
      // cache opcional
    }
  }
  return fromDb;
}

export async function saveAutomationSession(session: AutomationSession): Promise<void> {
  try {
    await redis.set(sessionKey(session.conversation_id), JSON.stringify(session), 'EX', 60 * 60 * 24 * 7);
  } catch (err) {
    console.warn('[Automation] redis set:', err instanceof Error ? err.message : err);
  }
  await persistToDb(session);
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
  try {
    await redis.del(sessionKey(conversationId));
  } catch {
    // ignore
  }
  try {
    await getSupabaseAdmin()
      .from('automation_sessions')
      .update({ status: 'completed' })
      .eq('conversation_id', conversationId)
      .eq('status', 'active');
  } catch {
    // ignore
  }
}
