import Redis from 'ioredis';
import { config } from '../../config/index.js';

const redis = new Redis(config.redis.url, { maxRetriesPerRequest: null });

const ACTION_TTL_SEC = 60 * 60 * 6;
const SCHED_TTL_SEC = 60 * 60 * 36;
const INDEX_KEY = 'info-assistant:sched-cobranca:index';

export type AssistantActionKind = 'run_cobranca' | 'create_user' | 'assign_connection';

export interface CobrancaInstanceOption {
  id: string;
  name: string;
  status: string;
}

export interface CobrancaTemplateOption {
  name: string;
  language: string;
}

export interface PendingCobrancaPayload {
  companyIds: string[];
  companyLabels: string[];
  dueToday: boolean;
  dateFrom?: string;
  dateTo?: string;
  instanceId?: string;
  instanceName?: string;
  instances?: CobrancaInstanceOption[];
  templates?: CobrancaTemplateOption[];
  templateName?: string;
  templateLanguage?: string;
}

export interface PendingCreateUserPayload {
  name: string;
  email: string;
  password: string;
  role: string;
  phone?: string;
}

export interface PendingAssignPayload {
  userId: string;
  userName: string;
  instanceIds: string[];
  instanceNames: string[];
}

export type AssistantActionStep =
  | 'confirm'
  | 'pick_companies'
  | 'pick_period'
  | 'pick_date_from'
  | 'pick_date_to'
  | 'pick_instance'
  | 'pick_template'
  | 'schedule'
  | 'collect';

export interface AssistantPendingAction {
  kind: AssistantActionKind;
  tenantId: string;
  phone: string;
  createdAt: string;
  step?: AssistantActionStep;
  payload: PendingCobrancaPayload | PendingCreateUserPayload | PendingAssignPayload | Record<string, never>;
}

export interface ScheduledCobrancaJob {
  id: string;
  tenantId: string;
  cobrancaTenantId: string;
  notifyInstanceId: string;
  notifyPhone: string;
  companyIds: string[];
  companyLabels: string[];
  dueToday: boolean;
  dateFrom?: string;
  dateTo?: string;
  instanceId?: string;
  templateName?: string;
  templateLanguage?: string;
  runHour: number;
  runDate: string;
  createdAt: string;
}

function actionKey(tenantId: string, phone: string) {
  return `info-assistant:action:${tenantId}:${phone}`;
}

function schedKey(id: string) {
  return `info-assistant:sched-cobranca:${id}`;
}

export async function setPendingAction(
  tenantId: string,
  phone: string,
  action: AssistantPendingAction
): Promise<void> {
  await redis.set(actionKey(tenantId, phone), JSON.stringify(action), 'EX', ACTION_TTL_SEC);
}

export async function getPendingAction(
  tenantId: string,
  phone: string
): Promise<AssistantPendingAction | null> {
  const raw = await redis.get(actionKey(tenantId, phone));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AssistantPendingAction;
  } catch {
    return null;
  }
}

export async function clearPendingAction(tenantId: string, phone: string): Promise<void> {
  await redis.del(actionKey(tenantId, phone));
}

export async function addScheduledCobranca(job: ScheduledCobrancaJob): Promise<void> {
  await redis.set(schedKey(job.id), JSON.stringify(job), 'EX', SCHED_TTL_SEC);
  await redis.sadd(INDEX_KEY, job.id);
}

export async function listScheduledCobrancas(): Promise<ScheduledCobrancaJob[]> {
  const ids = await redis.smembers(INDEX_KEY);
  const jobs: ScheduledCobrancaJob[] = [];
  for (const id of ids) {
    const raw = await redis.get(schedKey(id));
    if (!raw) {
      await redis.srem(INDEX_KEY, id);
      continue;
    }
    try {
      jobs.push(JSON.parse(raw) as ScheduledCobrancaJob);
    } catch {
      await redis.srem(INDEX_KEY, id);
    }
  }
  return jobs;
}

export async function removeScheduledCobranca(id: string): Promise<void> {
  await redis.del(schedKey(id));
  await redis.srem(INDEX_KEY, id);
}
