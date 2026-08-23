import { Queue, Worker, Job } from 'bullmq';
import { config } from '../../config/index.js';

const connection = { url: config.redis.url, maxRetriesPerRequest: null };

export const campaignQueue = new Queue('campaign-dispatch', { connection });

export interface CampaignJobData {
  campaignId: string;
  contactId: string;
  tenantId: string;
  instanceId: string;
  instanceName: string;
  phone: string;
  contactName: string;
  message: string;
}

/** Fallback in-process quando Redis/BullMQ não está disponível */
const localQueue: CampaignJobData[] = [];
let localProcessing = false;
let workerStarted = false;
let useLocalFallback = false;

async function processJob(data: CampaignJobData) {
  const { CampaignService } = await import('../../application/services/campaign.service.js');
  const service = new CampaignService();
  await service.sendContact(data);
}

async function drainLocalQueue() {
  if (localProcessing) return;
  localProcessing = true;

  while (localQueue.length > 0) {
    const job = localQueue.shift();
    if (!job) break;
    try {
      await processJob(job);
    } catch (err) {
      console.error('[Campaign] local job failed:', err instanceof Error ? err.message : err);
    }
    // Intervalo entre envios para reduzir risco de bloqueio no WhatsApp
    await new Promise((r) => setTimeout(r, 1500));
  }

  localProcessing = false;
}

export async function enqueueCampaignContact(data: CampaignJobData) {
  if (useLocalFallback) {
    localQueue.push(data);
    return;
  }

  try {
    await campaignQueue.add('send-contact', data, {
      attempts: 2,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: 100,
      removeOnFail: 50,
    });
  } catch (err) {
    console.warn(
      '[Campaign] Redis indisponível, usando fila local:',
      err instanceof Error ? err.message : err
    );
    useLocalFallback = true;
    localQueue.push(data);
  }
}

export async function startCampaignProcessing() {
  if (!workerStarted) {
    try {
      startCampaignWorker();
      workerStarted = true;
    } catch (err) {
      console.warn('[Campaign] worker BullMQ falhou, usando fila local:', err);
      useLocalFallback = true;
      workerStarted = true;
    }
  }

  if (useLocalFallback || localQueue.length > 0) {
    void drainLocalQueue();
  }
}

export function startCampaignWorker() {
  const worker = new Worker(
    'campaign-dispatch',
    async (job: Job<CampaignJobData>) => {
      await processJob(job.data);
      // Delay leve entre jobs do mesmo worker
      await new Promise((r) => setTimeout(r, 1200));
    },
    {
      connection,
      concurrency: 1,
      limiter: { max: 20, duration: 60000 },
    }
  );

  worker.on('failed', (job, err) => {
    console.error(`Campaign job ${job?.id} failed:`, err.message);
  });

  worker.on('error', (err) => {
    console.warn('[Campaign] worker error:', err.message);
    useLocalFallback = true;
  });

  return worker;
}
