import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import { evolutionApi } from '../../infrastructure/evolution/evolution-api.service.js';
import { enqueueCampaignContact, startCampaignProcessing } from '../../infrastructure/queue/campaign.queue.js';
import type { CreateDisparoInput, MessageTemplateInput } from '../../shared/schemas/index.js';

function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, '');
}

function interpolateTemplate(content: string, vars: Record<string, string>): string {
  return content.replace(/\{(\w+)\}/g, (_, key: string) => vars[key] ?? '');
}

export class CampaignService {
  private db = getSupabaseAdmin();

  async listTemplates(tenantId: string) {
    const { data, error } = await this.db
      .from('message_templates')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('is_active', true)
      .order('created_at', { ascending: false });

    if (error) throw new Error(error.message);
    return data || [];
  }

  async createTemplate(tenantId: string, userId: string, input: MessageTemplateInput) {
    const { data, error } = await this.db
      .from('message_templates')
      .insert({
        tenant_id: tenantId,
        name: input.name,
        content: input.content,
        created_by: userId,
      })
      .select()
      .single();

    if (error) throw new Error(error.message);
    return data;
  }

  async deleteTemplate(tenantId: string, id: string) {
    const { error } = await this.db
      .from('message_templates')
      .update({ is_active: false })
      .eq('tenant_id', tenantId)
      .eq('id', id);

    if (error) throw new Error(error.message);
    return { message: 'Template removido' };
  }

  async getStats(tenantId: string) {
    const { data: campaigns, error } = await this.db
      .from('campaigns')
      .select('sent_count, failed_count, total_contacts, status')
      .eq('tenant_id', tenantId);

    if (error) throw new Error(error.message);

    const rows = campaigns || [];
    return {
      total_disparos: rows.length,
      total_enviadas: rows.reduce((sum, c) => sum + (c.sent_count || 0), 0),
      total_falhas: rows.reduce((sum, c) => sum + (c.failed_count || 0), 0),
      total_contatos: rows.reduce((sum, c) => sum + (c.total_contacts || 0), 0),
      em_andamento: rows.filter((c) => c.status === 'running').length,
    };
  }

  async list(tenantId: string) {
    const { data, error } = await this.db
      .from('campaigns')
      .select('*, whatsapp_instances(name, phone_number, status), message_templates(name)')
      .eq('tenant_id', tenantId)
      .order('created_at', { ascending: false })
      .limit(50);

    if (error) throw new Error(error.message);
    return data || [];
  }

  async getById(tenantId: string, id: string) {
    const { data, error } = await this.db
      .from('campaigns')
      .select('*, whatsapp_instances(name, phone_number, status), message_templates(name, content)')
      .eq('tenant_id', tenantId)
      .eq('id', id)
      .single();

    if (error || !data) throw new Error('Disparo não encontrado');
    return data;
  }

  async listQueue(tenantId: string, campaignId?: string) {
    let campaignIds: string[] = [];

    if (campaignId) {
      const { data: campaign } = await this.db
        .from('campaigns')
        .select('id')
        .eq('tenant_id', tenantId)
        .eq('id', campaignId)
        .single();
      if (!campaign) throw new Error('Disparo não encontrado');
      campaignIds = [campaign.id];
    } else {
      const { data: campaigns } = await this.db
        .from('campaigns')
        .select('id')
        .eq('tenant_id', tenantId)
        .order('created_at', { ascending: false })
        .limit(20);
      campaignIds = (campaigns || []).map((c) => c.id);
    }

    if (!campaignIds.length) return [];

    const { data, error } = await this.db
      .from('campaign_contacts')
      .select('*, campaigns(id, name, status), leads(title)')
      .in('campaign_id', campaignIds)
      .order('sent_at', { ascending: false, nullsFirst: false })
      .limit(200);

    if (error) throw new Error(error.message);

    // Prioriza pendentes/enviando no topo da fila ativa
    const rows = data || [];
    const order: Record<string, number> = { pending: 0, sending: 1, failed: 2, sent: 3, delivered: 4 };
    return [...rows].sort((a, b) => {
      const statusDiff = (order[a.status] ?? 9) - (order[b.status] ?? 9);
      if (statusDiff !== 0) return statusDiff;
      return new Date(b.sent_at || 0).getTime() - new Date(a.sent_at || 0).getTime();
    });
  }

  async createDisparo(tenantId: string, userId: string, input: CreateDisparoInput) {
    const { data: instance } = await this.db
      .from('whatsapp_instances')
      .select('id, instance_name, status, name')
      .eq('tenant_id', tenantId)
      .eq('id', input.instance_id)
      .single();

    if (!instance) throw new Error('Conexão não encontrada');
    if (instance.status !== 'connected') {
      throw new Error('A conexão selecionada não está conectada');
    }

    const { data: template } = await this.db
      .from('message_templates')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('id', input.template_id)
      .eq('is_active', true)
      .single();

    if (!template) throw new Error('Template não encontrado');

    const { data: leads, error: leadsError } = await this.db
      .from('leads')
      .select('id, title, client_id, clients(id, name, whatsapp, phone)')
      .eq('tenant_id', tenantId)
      .in('id', input.lead_ids);

    if (leadsError) throw new Error(leadsError.message);
    if (!leads?.length) throw new Error('Nenhum lead válido encontrado');

    const contacts: Array<{
      lead_id: string;
      client_id: string | null;
      phone: string;
      contact_name: string;
      message: string;
    }> = [];

    const skipped: string[] = [];

    for (const lead of leads) {
      const client = lead.clients as
        | { id: string; name?: string; whatsapp?: string; phone?: string }
        | { id: string; name?: string; whatsapp?: string; phone?: string }[]
        | null;

      const clientRow = Array.isArray(client) ? client[0] : client;
      const rawPhone = clientRow?.whatsapp || clientRow?.phone || '';
      const phone = normalizePhone(rawPhone);

      if (!phone || phone.length < 10) {
        skipped.push(lead.title);
        continue;
      }

      const nome = clientRow?.name || lead.title;
      contacts.push({
        lead_id: lead.id,
        client_id: clientRow?.id || lead.client_id || null,
        phone,
        contact_name: nome,
        message: interpolateTemplate(template.content, {
          nome,
          name: nome,
          titulo: lead.title,
          title: lead.title,
        }),
      });
    }

    if (!contacts.length) {
      throw new Error(
        skipped.length
          ? `Nenhum lead com WhatsApp válido. Sem telefone: ${skipped.join(', ')}`
          : 'Nenhum lead com WhatsApp válido'
      );
    }

    const campaignName =
      input.name ||
      `Disparo ${template.name} — ${new Date().toLocaleString('pt-BR')}`;

    const { data: campaign, error: campaignError } = await this.db
      .from('campaigns')
      .insert({
        tenant_id: tenantId,
        name: campaignName,
        message_template: template.content,
        template_id: template.id,
        instance_id: instance.id,
        status: 'running',
        started_at: new Date().toISOString(),
        total_contacts: contacts.length,
        sent_count: 0,
        failed_count: 0,
        segment_filters: { lead_ids: input.lead_ids, skipped },
        created_by: userId,
      })
      .select()
      .single();

    if (campaignError || !campaign) {
      throw new Error(campaignError?.message || 'Erro ao criar disparo');
    }

    const { data: insertedContacts, error: contactsError } = await this.db
      .from('campaign_contacts')
      .insert(
        contacts.map((c) => ({
          campaign_id: campaign.id,
          client_id: c.client_id,
          lead_id: c.lead_id,
          phone: c.phone,
          contact_name: c.contact_name,
          status: 'pending',
        }))
      )
      .select();

    if (contactsError || !insertedContacts?.length) {
      await this.db.from('campaigns').update({ status: 'canceled' }).eq('id', campaign.id);
      throw new Error(contactsError?.message || 'Erro ao enfileirar contatos');
    }

    const messageByLeadId = new Map(contacts.map((c) => [c.lead_id, c.message]));

    for (const contact of insertedContacts) {
      const personalized =
        (contact.lead_id && messageByLeadId.get(contact.lead_id)) ||
        interpolateTemplate(template.content, {
          nome: contact.contact_name || contact.phone,
          name: contact.contact_name || contact.phone,
          titulo: contact.contact_name || '',
          title: contact.contact_name || '',
        });

      await enqueueCampaignContact({
        campaignId: campaign.id,
        contactId: contact.id,
        tenantId,
        instanceId: instance.id,
        instanceName: instance.instance_name,
        phone: contact.phone,
        contactName: contact.contact_name || contact.phone,
        message: personalized,
      });
    }

    startCampaignProcessing().catch((err) => {
      console.warn('[Campaign] falha ao iniciar fila:', err instanceof Error ? err.message : err);
    });

    return {
      campaign,
      queued: insertedContacts.length,
      skipped,
    };
  }

  async sendContact(job: {
    campaignId: string;
    contactId: string;
    tenantId: string;
    instanceId: string;
    instanceName: string;
    phone: string;
    contactName: string;
    message: string;
  }) {
    const { data: contact } = await this.db
      .from('campaign_contacts')
      .select('id, status, phone, contact_name, client_id')
      .eq('id', job.contactId)
      .eq('campaign_id', job.campaignId)
      .single();

    if (!contact) return;
    if (contact.status === 'sent' || contact.status === 'delivered') return;

    await this.db
      .from('campaign_contacts')
      .update({ status: 'sending' })
      .eq('id', contact.id);

    try {
      const remoteJid = `${job.phone}@s.whatsapp.net`;

      let conversationId: string;
      const { data: existingConv } = await this.db
        .from('conversations')
        .select('id')
        .eq('instance_id', job.instanceId)
        .eq('remote_jid', remoteJid)
        .maybeSingle();

      if (existingConv) {
        conversationId = existingConv.id;
      } else {
        const { data: newConv, error: convError } = await this.db
          .from('conversations')
          .insert({
            tenant_id: job.tenantId,
            instance_id: job.instanceId,
            client_id: contact.client_id,
            remote_jid: remoteJid,
            contact_name: job.contactName,
            contact_phone: job.phone,
            status: 'open',
          })
          .select('id')
          .single();

        if (convError || !newConv) throw new Error(convError?.message || 'Erro ao criar conversa');
        conversationId = newConv.id;
      }

      const evolutionResult = (await evolutionApi.sendText(
        job.instanceName,
        job.phone,
        job.message
      )) as { key?: { id?: string } };

      await this.db.from('messages').insert({
        tenant_id: job.tenantId,
        conversation_id: conversationId,
        instance_id: job.instanceId,
        external_id: evolutionResult?.key?.id,
        direction: 'outbound',
        type: 'text',
        content: job.message,
        status: 'sent',
      });

      await this.db
        .from('conversations')
        .update({
          last_message_preview: job.message.slice(0, 100),
          last_message_at: new Date().toISOString(),
        })
        .eq('id', conversationId);

      await this.db
        .from('campaign_contacts')
        .update({
          status: 'sent',
          sent_at: new Date().toISOString(),
          error_message: null,
        })
        .eq('id', contact.id);

      await this.incrementCampaignCounter(job.campaignId, 'sent_count');
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Erro ao enviar';
      await this.db
        .from('campaign_contacts')
        .update({
          status: 'failed',
          error_message: errorMessage,
        })
        .eq('id', contact.id);

      await this.incrementCampaignCounter(job.campaignId, 'failed_count');
      throw err;
    } finally {
      await this.maybeCompleteCampaign(job.campaignId);
    }
  }

  private async incrementCampaignCounter(campaignId: string, field: 'sent_count' | 'failed_count') {
    const { data: campaign } = await this.db
      .from('campaigns')
      .select(field)
      .eq('id', campaignId)
      .single();

    if (!campaign) return;

    await this.db
      .from('campaigns')
      .update({ [field]: ((campaign as Record<string, number>)[field] || 0) + 1 })
      .eq('id', campaignId);
  }

  private async maybeCompleteCampaign(campaignId: string) {
    const { count: pendingCount } = await this.db
      .from('campaign_contacts')
      .select('id', { count: 'exact', head: true })
      .eq('campaign_id', campaignId)
      .in('status', ['pending', 'sending']);

    if ((pendingCount || 0) > 0) return;

    await this.db
      .from('campaigns')
      .update({
        status: 'completed',
        completed_at: new Date().toISOString(),
      })
      .eq('id', campaignId)
      .eq('status', 'running');
  }
}
