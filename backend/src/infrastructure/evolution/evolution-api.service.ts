import axios, { AxiosInstance, AxiosError } from 'axios';
import { config } from '../../config/index.js';

export class EvolutionApiService {
  private client: AxiosInstance;

  constructor() {
    this.client = axios.create({
      baseURL: config.evolution.apiUrl.replace(/\/$/, ''),
      headers: {
        'Content-Type': 'application/json',
        apikey: config.evolution.apiKey,
      },
      timeout: 60000,
      validateStatus: (status) => status < 500,
    });
  }

  private formatEvolutionError(data: Record<string, unknown>): string {
    const response = data?.response as { message?: unknown } | undefined;
    const raw = response?.message ?? data?.message ?? data?.error;
    if (Array.isArray(raw)) {
      return raw.map((item) =>
        typeof item === 'string' ? item : JSON.stringify(item)
      ).join(', ');
    }
    if (typeof raw === 'object' && raw !== null) return JSON.stringify(raw);
    return (raw as string) || `Erro na Evolution API`;
  }

  private isErrorResponse(data: Record<string, unknown>): boolean {
    if (data?.error) return true;
    const status = data?.status;
    if (typeof status === 'number' && status >= 400) return true;
    // Evolution retorna status HTTP numérico em erros; mensagens enviadas usam "PENDING", "SERVER_ACK", etc.
    return false;
  }

  private handleResponse(data: Record<string, unknown>, context: string) {
    if (this.isErrorResponse(data)) {
      throw new Error(`${this.formatEvolutionError(data)} (${context})`);
    }
    return data;
  }

  private async request<T>(fn: () => Promise<{ data: T; status: number }>, context: string): Promise<T> {
    try {
      const res = await fn();
      if (res.status === 405) throw new Error(`Evolution API: método não permitido em ${context}`);
      if (res.status === 404) throw new Error(`Evolution API: recurso não encontrado (${context})`);
      return this.handleResponse(res.data as Record<string, unknown>, context) as T;
    } catch (err) {
      if (err instanceof AxiosError) {
        if (err.code === 'ECONNREFUSED') {
          throw new Error('Não foi possível conectar à Evolution API. Verifique se o serviço está online.');
        }
        throw new Error(err.response?.data?.message || err.message);
      }
      throw err;
    }
  }

  async createInstance(instanceName: string) {
    return this.request(
      () => this.client.post('/instance/create', {
        instanceName,
        qrcode: true,
        integration: 'WHATSAPP-BAILEYS',
      }),
      'criar instância'
    );
  }

  async connectInstance(instanceName: string) {
    return this.request(
      () => this.client.get(`/instance/connect/${instanceName}`),
      'conectar instância'
    );
  }

  async getInstanceStatus(instanceName: string) {
    return this.request(
      () => this.client.get(`/instance/connectionState/${instanceName}`),
      'status da instância'
    );
  }

  async fetchInstances(): Promise<Array<{
    instanceName: string;
    status: string;
    phone?: string;
    profileName?: string;
  }>> {
    const res = await this.client.get('/instance/fetchInstances');
    if (res.status >= 400) {
      throw new Error(`Erro ao listar instâncias: HTTP ${res.status}`);
    }
    const list = this.unwrapList<Record<string, unknown>>(res.data);
    return list.map((row) => {
      const nested = (row.instance && typeof row.instance === 'object'
        ? row.instance
        : row) as Record<string, unknown>;
      const instanceName = String(
        nested.instanceName || nested.name || row.instanceName || row.name || ''
      );
      const rawStatus = String(
        nested.status || nested.connectionStatus || row.status || row.connectionStatus || 'disconnected'
      ).toLowerCase();
      const status = rawStatus === 'open' || rawStatus === 'connected' ? 'connected' : rawStatus;
      const owner = String(nested.owner || nested.ownerJid || nested.wuid || '');
      const phone = owner.split('@')[0] || undefined;
      const profileName = typeof nested.profileName === 'string' ? nested.profileName : undefined;
      return { instanceName, status, phone, profileName };
    }).filter((item) => item.instanceName);
  }

  async getQrCode(instanceName: string) {
    return this.connectInstance(instanceName);
  }

  extractQrCode(data: Record<string, unknown>): string | null {
    const qrcode = data?.qrcode as { base64?: string } | undefined;
    return qrcode?.base64 || (data?.base64 as string) || null;
  }

  async logoutInstance(instanceName: string) {
    return this.request(
      () => this.client.delete(`/instance/logout/${instanceName}`),
      'desconectar instância'
    );
  }

  async deleteInstance(instanceName: string) {
    return this.request(
      () => this.client.delete(`/instance/delete/${instanceName}`),
      'excluir instância'
    );
  }

  async sendText(instanceName: string, number: string, text: string, quoted?: { key: { id: string } }) {
    return this.request(
      () => this.client.post(`/message/sendText/${instanceName}`, { number, text, quoted }),
      'enviar mensagem'
    );
  }

  async sendMedia(
    instanceName: string,
    number: string,
    mediaType: string,
    media: string,
    caption?: string,
    fileName?: string
  ) {
    return this.request(
      () => this.client.post(`/message/sendMedia/${instanceName}`, {
        number, mediatype: mediaType, media, caption, fileName,
      }),
      'enviar mídia'
    );
  }

  async setWebhook(instanceName: string, webhookUrl: string, events: string[]) {
    const bodies: Record<string, unknown>[] = [
      {
        enabled: true,
        url: webhookUrl,
        webhookByEvents: false,
        webhookBase64: false,
        events,
      },
      {
        webhook: {
          enabled: true,
          url: webhookUrl,
          byEvents: false,
          base64: false,
          events,
        },
      },
      {
        webhook: {
          enabled: true,
          url: webhookUrl,
          webhookByEvents: false,
          events,
        },
      },
    ];

    let lastError = 'formato de webhook não aceito';
    for (const body of bodies) {
      try {
        const res = await this.client.post(`/webhook/set/${instanceName}`, body);
        if (res.status < 400 && !this.isErrorResponse((res.data || {}) as Record<string, unknown>)) {
          return res.data;
        }
        lastError = this.formatEvolutionError((res.data || {}) as Record<string, unknown>);
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }
    throw new Error(`${lastError} (configurar webhook)`);
  }

  unwrapList<T>(data: unknown): T[] {
    if (Array.isArray(data)) return data as T[];
    if (!data || typeof data !== 'object') return [];
    const obj = data as Record<string, unknown>;
    for (const key of ['data', 'chats', 'contacts', 'messages', 'records', 'response']) {
      if (Array.isArray(obj[key])) return obj[key] as T[];
    }
    const nested = obj.messages;
    if (nested && typeof nested === 'object' && Array.isArray((nested as Record<string, unknown>).records)) {
      return (nested as Record<string, unknown>).records as T[];
    }
    return [];
  }

  async findChats(instanceName: string) {
    const res = await this.client.post(`/chat/findChats/${instanceName}`, {});
    if (res.status >= 400) {
      throw new Error(`Erro ao buscar conversas: HTTP ${res.status}`);
    }
    return this.unwrapList(res.data);
  }

  async findMessages(instanceName: string, remoteJid: string, limit = 10) {
    const res = await this.client.post(
      `/chat/findMessages/${instanceName}`,
      { where: { key: { remoteJid } }, limit },
      { timeout: 20000 }
    );
    if (res.status >= 400) {
      throw new Error(`Erro ao buscar mensagens: HTTP ${res.status}`);
    }
    return this.unwrapList(res.data);
  }

  async findContacts(instanceName: string) {
    const res = await this.client.post(`/chat/findContacts/${instanceName}`, {});
    if (res.status >= 400) {
      throw new Error(`Erro ao buscar contatos: HTTP ${res.status}`);
    }
    return this.unwrapList(res.data);
  }

  async fetchProfile(instanceName: string, number: string) {
    const res = await this.client.post(
      `/chat/fetchProfile/${instanceName}`,
      { number },
      { timeout: 15000 }
    );
    if (res.status >= 400) {
      throw new Error(`Erro ao buscar perfil: HTTP ${res.status}`);
    }
    return res.data as { name?: string; picture?: string; wuid?: string };
  }

  async findGroupInfo(instanceName: string, groupJid: string) {
    const encoded = encodeURIComponent(groupJid.includes('@') ? groupJid : `${groupJid}@g.us`);
    const res = await this.client.get(
      `/group/findGroupInfos/${instanceName}?groupJid=${encoded}`,
      { timeout: 15000 }
    );
    if (res.status >= 400) {
      throw new Error(`Erro ao buscar grupo: HTTP ${res.status}`);
    }
    return res.data as { subject?: string; pictureUrl?: string };
  }
}

export const evolutionApi = new EvolutionApiService();
