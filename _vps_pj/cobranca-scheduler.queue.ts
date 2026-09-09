import { Queue, Worker } from 'bullmq';
import { config } from '../../config/index.js';
import { cobrancaDispatchService } from '../../application/services/cobranca-dispatch.service.js';
import { infoAssistantDigestService } from '../../application/services/info-assistant-digest.service.js';
import { infoAssistantActionsService } from '../../application/services/info-assistant-actions.service.js';
import { infoAssistantService } from '../../application/services/info-assistant.service.js';
import { conversationInactivityService } from '../../application/services/conversation-inactivity.service.js';
import { setorCobrancaService } from '../../application/services/setor-cobranca.service.js';

const connection = { url: config.redis.url, maxRetriesPerRequest: null };

export const cobrancaSchedulerQueue = new Queue('cobranca-scheduler', { connection });

function currentHourBrazil(): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    hour: 'numeric',
    hour12: false,
  }).formatToParts(new Date());
  return Number(parts.find((p) => p.type === 'hour')?.value ?? 8);
}

export async function scheduleCobrancaJobs() {
  await cobrancaSchedulerQueue.add(
    'hourly-check',
    {},
    {
      repeat: { pattern: '0 * * * *', tz: 'America/Sao_Paulo' },
      jobId: 'cobranca-hourly-check',
    }
  );
}

export function startCobrancaSchedulerWorker() {
  const worker = new Worker(
    'cobranca-scheduler',
    async () => {
      const hour = currentHourBrazil();
      const cobrancaResults = await cobrancaDispatchService.runAllScheduled(hour);
      if (cobrancaResults.length) {
        console.log(`[CobrancaScheduler] hour=${hour} runs=${cobrancaResults.length}`);
      }

      const setorAuto = await setorCobrancaService.runAutoDispatchIfDue(hour);
      if (setorAuto && !('skipped' in setorAuto && setorAuto.skipped)) {
        console.log(`[SetorCobrancaAuto] hour=${hour} result=${JSON.stringify(setorAuto)}`);
      }

      const digestResults = await infoAssistantDigestService.runScheduled(hour);
      if (digestResults.length) {
        console.log(
          `[InfoAssistantDigest] hour=${hour} results=${JSON.stringify(digestResults)}`
        );
      }

      const scheduledActions = await infoAssistantActionsService.processDueSchedules(hour);
      for (const item of scheduledActions) {
        try {
          await infoAssistantService.sendTextToPhone({
            tenantId: item.job.tenantId,
            instanceId: item.job.notifyInstanceId,
            phone: item.job.notifyPhone,
            text: item.message,
          });
        } catch (err) {
          console.error(
            '[InfoAssistant] notify schedule:',
            err instanceof Error ? err.message : err
          );
        }
      }

      const inactivity = await conversationInactivityService.runSweep();
      if (inactivity.closed || inactivity.errors.length) {
        console.log(
          `[Inactivity] checked=${inactivity.checked} closed=${inactivity.closed} errors=${inactivity.errors.length}`
        );
      }

      return { cobrancaResults, setorAuto, digestResults, inactivity };
    },
    { connection, concurrency: 1 }
  );

  worker.on('failed', (job, err) => {
    console.error(`Cobranca scheduler job ${job?.id} failed:`, err.message);
  });

  return worker;
}
