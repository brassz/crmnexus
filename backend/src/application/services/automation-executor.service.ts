import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import { evolutionApi } from '../../infrastructure/evolution/evolution-api.service.js';
import { resolveSendRecipient } from './whatsapp.service.js';
import {
  getAutomationSession,
  saveAutomationSession,
  updateAutomationSession,
} from '../../infrastructure/cache/automation-session.store.js';
import type { AutomationFlow, AutomationFlowNode, AutomationSession } from '../../shared/types/automation.types.js';

interface InboundContext {
  tenantId: string;
  instanceId: string;
  instanceName: string;
  conversationId: string;
  messageContent: string;
  eventId?: string;
  externalId?: string;
}

const MAX_NODE_STEPS = 20;

function interpolate(text: string, variables: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (_, key: string) => variables[key] || '');
}

function normalizeMenuChoice(content: string): string {
  const trimmed = content.trim();
  const digit = trimmed.replace(/[^\d]/g, '');
  if (['1', '2', '3', '4'].includes(digit)) return digit;
  if (['1', '2', '3', '4'].includes(trimmed)) return trimmed;
  return trimmed;
}

export class AutomationExecutorService {
  private db = getSupabaseAdmin();

  async handleInboundMessage(ctx: InboundContext): Promise<void> {
    const content = ctx.messageContent?.trim();
    if (!content) return;

    const { data: conversation } = await this.db
      .from('conversations')
      .select('id, remote_jid, contact_name, status, assigned_to, is_group')
      .eq('id', ctx.conversationId)
      .eq('tenant_id', ctx.tenantId)
      .single();

    if (!conversation || conversation.status === 'closed' || conversation.status === 'pending' || conversation.is_group) return;

    let session = await getAutomationSession(ctx.conversationId);

    if (ctx.eventId && session?.last_event_id === ctx.eventId) {
      return;
    }

    if (
      ctx.externalId &&
      session?.last_inbound_external_id === ctx.externalId &&
      session.last_event_id
    ) {
      return;
    }

    if (session?.status === 'active' && ctx.eventId && session.trigger_event_id === ctx.eventId) {
      const flow = await this.loadFlow(session, ctx.tenantId);
      if (!flow) return;
      await this.runNode(ctx, session, flow, session.current_node);
      await this.markProcessed(ctx);
      return;
    }

    if (!session || session.status !== 'active') {
      if (conversation.assigned_to) return;

      const automation = await this.findStartableAutomation(ctx.tenantId, ctx.conversationId);
      if (!automation) return;

      session = {
        id: ctx.conversationId,
        tenant_id: ctx.tenantId,
        automation_id: automation.id,
        conversation_id: ctx.conversationId,
        current_node: (automation.flow as AutomationFlow).startNode,
        variables: {},
        status: 'active',
        trigger_event_id: ctx.eventId,
        last_inbound_external_id: ctx.externalId,
        sent_nodes: [],
      };
      await saveAutomationSession(session);
      console.log(`[Automation] started conversation=${ctx.conversationId} automation=${automation.id}`);
      await this.runNode(ctx, session, automation.flow as AutomationFlow, session.current_node);
      await this.markProcessed(ctx);
      return;
    }

    const { data: automation } = await this.db
      .from('automations')
      .select('id, flow, is_active')
      .eq('id', session.automation_id)
      .eq('tenant_id', ctx.tenantId)
      .single();

    if (!automation?.is_active) return;

    const flow = automation.flow as AutomationFlow;
    const node = flow.nodes[session.current_node];
    if (!node) return;

    if (node.type === 'message' && node.next) {
      const nextNode = flow.nodes[node.next];
      if (nextNode && (nextNode.type === 'input' || nextNode.type === 'menu')) {
        const updated = await updateAutomationSession(ctx.conversationId, { current_node: node.next });
        if (updated) {
          await this.processInput(ctx, updated, flow, nextNode, content);
        }
        await this.markProcessed(ctx);
        return;
      }
    }

    await this.processInput(ctx, session, flow, node, content);
    await this.markProcessed(ctx);
  }

  private async markProcessed(ctx: InboundContext) {
    if (!ctx.eventId && !ctx.externalId) return;
    await updateAutomationSession(ctx.conversationId, {
      last_event_id: ctx.eventId,
      last_inbound_external_id: ctx.externalId,
    });
  }

  private async loadFlow(session: AutomationSession, tenantId: string): Promise<AutomationFlow | null> {
    const { data: automation } = await this.db
      .from('automations')
      .select('id, flow, is_active')
      .eq('id', session.automation_id)
      .eq('tenant_id', tenantId)
      .single();
    if (!automation?.is_active) return null;
    return automation.flow as AutomationFlow;
  }

  private async findStartableAutomation(tenantId: string, _conversationId: string) {
    const { data: automations } = await this.db
      .from('automations')
      .select('id, flow, trigger_config')
      .eq('tenant_id', tenantId)
      .eq('is_active', true)
      .eq('trigger_type', 'message_received')
      .order('created_at', { ascending: true });

    return automations?.[0] || null;
  }

  private async processInput(
    ctx: InboundContext,
    session: AutomationSession,
    flow: AutomationFlow,
    node: AutomationFlowNode,
    content: string
  ) {
    if (node.type === 'input') {
      if (ctx.eventId && session.last_input_event_id === ctx.eventId) {
        await this.runNode(ctx, session, flow, node.next);
        return;
      }
      const variables = { ...session.variables, [node.variable]: content };
      const updated = await updateAutomationSession(ctx.conversationId, {
        variables,
        current_node: node.next,
        last_input_event_id: ctx.eventId,
      });
      if (!updated) return;
      await this.runNode(ctx, updated, flow, node.next);
      return;
    }

    if (node.type === 'menu') {
      if (ctx.eventId && session.last_input_event_id === ctx.eventId) {
        const choice = session.variables[node.variable];
        const nextNode = choice ? node.options[choice] : undefined;
        if (nextNode) await this.runNode(ctx, session, flow, nextNode);
        return;
      }
      const choice = normalizeMenuChoice(content);
      const nextNode = node.options[choice];
      if (!nextNode) {
        await this.runNode(ctx, session, flow, node.invalidNode);
        return;
      }
      const variables = { ...session.variables, [node.variable]: choice };
      const updated = await updateAutomationSession(ctx.conversationId, {
        variables,
        current_node: nextNode,
        last_input_event_id: ctx.eventId,
      });
      if (!updated) return;
      await this.runNode(ctx, updated, flow, nextNode);
    }
  }

  private async runNode(
    ctx: InboundContext,
    session: AutomationSession,
    flow: AutomationFlow,
    nodeId: string,
    depth = 0
  ) {
    if (!nodeId || depth >= MAX_NODE_STEPS) return;

    const node = flow.nodes[nodeId];
    if (!node) return;

    if (node.type === 'message') {
      const alreadySent = session.sent_nodes?.includes(nodeId);
      if (!alreadySent) {
        await this.sendAutomationMessage(ctx, interpolate(node.text, session.variables));
        session.sent_nodes = [...(session.sent_nodes || []), nodeId];
      }
      const updated = await updateAutomationSession(ctx.conversationId, {
        current_node: node.next,
        sent_nodes: session.sent_nodes,
      });
      const nextSession = updated || { ...session, current_node: node.next };
      await this.runNode(ctx, nextSession, flow, node.next, depth + 1);
      return;
    }

    if (node.type === 'input' || node.type === 'menu') {
      await updateAutomationSession(ctx.conversationId, { current_node: nodeId });
      return;
    }

    if (node.type === 'handoff') {
      if (!session.sent_nodes?.includes(nodeId)) {
        await this.sendAutomationMessage(ctx, interpolate(node.text, session.variables));
        session.sent_nodes = [...(session.sent_nodes || []), nodeId];
      }
      await this.db.from('conversations').update({
        status: 'pending',
        contact_name: session.variables.nome || undefined,
      }).eq('id', ctx.conversationId);
      await updateAutomationSession(ctx.conversationId, {
        status: 'handed_off',
        current_node: nodeId,
        sent_nodes: session.sent_nodes,
      });
      await this.logExecution(session.automation_id, ctx, 'handoff');
      return;
    }

    if (node.type === 'end') {
      if (session.variables.nome) {
        await this.db.from('conversations').update({
          contact_name: session.variables.nome,
        }).eq('id', ctx.conversationId);
      }
      await updateAutomationSession(ctx.conversationId, { status: 'completed', current_node: nodeId });
      await this.logExecution(session.automation_id, ctx, 'completed');
    }
  }

  private async sendAutomationMessage(ctx: InboundContext, text: string) {
    const { data: conversation } = await this.db
      .from('conversations')
      .select('remote_jid, instance_id')
      .eq('id', ctx.conversationId)
      .single();

    if (!conversation) return;

    const number = resolveSendRecipient(conversation.remote_jid);
    const result = await evolutionApi.sendText(ctx.instanceName, number, text) as { key?: { id?: string } };

    await this.db.from('messages').insert({
      tenant_id: ctx.tenantId,
      conversation_id: ctx.conversationId,
      instance_id: conversation.instance_id,
      external_id: result?.key?.id,
      direction: 'outbound',
      type: 'text',
      content: text,
      status: 'sent',
      metadata: { automation: true },
    });
  }

  private async logExecution(automationId: string, ctx: InboundContext, status: string) {
    await this.db.from('automation_logs').insert({
      automation_id: automationId,
      trigger_data: { conversation_id: ctx.conversationId, message: ctx.messageContent },
      status,
    });

    const { data: automation } = await this.db
      .from('automations')
      .select('execution_count')
      .eq('id', automationId)
      .single();

    await this.db.from('automations').update({
      execution_count: (automation?.execution_count || 0) + 1,
    }).eq('id', automationId);
  }
}

export const automationExecutor = new AutomationExecutorService();
