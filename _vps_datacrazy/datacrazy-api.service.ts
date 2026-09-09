import axios, { AxiosError, AxiosInstance } from 'axios';
import { config } from '../../config/index.js';

export interface DatacrazyInstance {
  id: string;
  name?: string;
  platform?: string;
  provider?: string;
  engine?: string;
  status?: string;
  isActive?: boolean;
  config?: Record<string, unknown>;
  errorMessage?: string;
}

export interface DatacrazyContact {
  id?: string;
  name?: string;
  contactId?: string;
  imageURL?: string;
  platform?: string;
  externalId?: string;
}

export interface DatacrazyConversation {
  id: string;
  name?: string;
  imageURL?: string;
  isGroup?: boolean;
  finished?: boolean;
  isPending?: boolean;
  lastMessageDate?: string;
  lastReceivedMessageDate?: string;
  lastSendedMessageDate?: string;
  lastMessagePreview?: string;
  contact?: DatacrazyContact;
  instance?: DatacrazyInstance;
}

export interface DatacrazyMessage {
  id: string;
  conversationId?: string;
  createdAt?: string;
  body?: string;
  received?: boolean;
  status?: string;
  isInternal?: boolean;
  signature?: string;
  header?: string;
  footer?: string;
  contact?: DatacrazyContact;
  attendants?: Array<{ id?: string; name?: string }>;
  attachments?: Array<{
    id?: string;
    fileName?: string;
    mimeType?: string;
    url?: string;
    fileUrl?: string;
    downloadUrl?: string;
    mediaUrl?: string;
    type?: string;
  }>;
}

function unwrapList<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.data)) return obj.data as T[];
    if (Array.isArray(obj.items)) return obj.items as T[];
    if (Array.isArray(obj.results)) return obj.results as T[];
    if (Array.isArray(obj.messages)) return obj.messages as T[];
  }
  return [];
}

export class DatacrazyApiService {
  private client: AxiosInstance | null = null;

  private getClient(): AxiosInstance {
    const { apiUrl, apiKey } = config.whatsapp.datacrazy;
    if (!apiKey) {
      throw new Error('DATACRAZY_API_KEY não configurada no servidor');
    }
    if (!this.client) {
      this.client = axios.create({
        baseURL: apiUrl.replace(/\/$/, ''),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        timeout: 60000,
        validateStatus: (status) => status < 500,
      });
    }
    return this.client;
  }

  private async request<T>(fn: () => Promise<{ data: T; status: number }>, context: string): Promise<T> {
    try {
      const res = await fn();
      if (res.status === 401 || res.status === 403) {
        throw new Error(`Datacrazy: não autorizado (${context}). Verifique DATACRAZY_API_KEY.`);
      }
      if (res.status === 429) {
        throw new Error(`Datacrazy: Too many requests (${context})`);
      }
      if (res.status >= 400) {
        const data = res.data as Record<string, unknown> | string;
        const msg =
          typeof data === 'string'
            ? data
            : (data?.message as string) ||
              (data?.error as string) ||
              JSON.stringify(data);
        throw new Error(`Datacrazy: ${msg} (${context})`);
      }
      return res.data;
    } catch (err) {
      if (err instanceof AxiosError) {
        if (err.code === 'ECONNREFUSED' || err.code === 'ENOTFOUND') {
          throw new Error('Não foi possível conectar à API Datacrazy.');
        }
        throw new Error(err.response?.data?.message || err.message);
      }
      throw err;
    }
  }

  isConfigured(): boolean {
    return Boolean(config.whatsapp.datacrazy.apiKey);
  }

  async listInstances(params?: { search?: string }): Promise<DatacrazyInstance[]> {
    const take = 100;
    const all: DatacrazyInstance[] = [];
    let skip = 0;
    for (;;) {
      const queryParams: Record<string, string | number> = { take, skip };
      if (params?.search?.trim()) queryParams.search = params.search.trim();
      const data = await this.request(
        () => this.getClient().get('/api/v1/instances', { params: queryParams }),
        'listar instâncias'
      );
      const page = unwrapList<DatacrazyInstance>(data);
      all.push(...page);
      const total =
        data && typeof data === 'object' && typeof (data as { count?: number }).count === 'number'
          ? (data as { count: number }).count
          : null;
      if (page.length < take) break;
      if (total !== null && all.length >= total) break;
      skip += take;
      if (skip > 2000) break;
    }
    return all;
  }

  async getInstance(id: string): Promise<DatacrazyInstance | null> {
    const data = await this.request(
      () => this.getClient().get(`/api/v1/instances/${id}`),
      'buscar instância'
    );
    if (!data || typeof data !== 'object') return null;
    const obj = data as DatacrazyInstance & { data?: DatacrazyInstance };
    return obj.data || (obj as DatacrazyInstance);
  }

  async listConversations(params: {
    instanceIds?: string[];
    opened?: boolean;
    take?: number;
    skip?: number;
    search?: string;
  }): Promise<DatacrazyConversation[]> {
    const take = params.take ?? 50;
    const skip = params.skip ?? 0;
    // Datacrazy espera query no formato filter[instances]=id1,id2 (não JSON string)
    const queryParams: Record<string, string | number | boolean> = { take, skip };
    if (params.search) queryParams.search = params.search;
    if (params.instanceIds?.length) {
      queryParams['filter[instances]'] = params.instanceIds.join(',');
    }
    if (params.opened !== undefined) {
      queryParams['filter[opened]'] = params.opened;
    }

    const data = await this.request(
      () => this.getClient().get('/api/v1/conversations', { params: queryParams }),
      'listar conversas'
    );
    return unwrapList<DatacrazyConversation>(data);
  }

  async listMessages(conversationId: string): Promise<DatacrazyMessage[]> {
    const data = await this.request(
      () => this.getClient().get(`/api/v1/conversations/${conversationId}/messages`),
      'listar mensagens'
    );
    // Endpoint pode devolver array ou objeto único mal documentado
    if (Array.isArray(data)) return data as DatacrazyMessage[];
    const list = unwrapList<DatacrazyMessage>(data);
    if (list.length) return list;
    if (data && typeof data === 'object' && (data as DatacrazyMessage).id) {
      return [data as DatacrazyMessage];
    }
    return [];
  }

  async sendMessage(conversationId: string, body: string): Promise<DatacrazyMessage> {
    const data = await this.request(
      () =>
        this.getClient().post(`/api/v1/conversations/${conversationId}/messages`, {
          body,
        }),
      'enviar mensagem'
    );
    const obj = data as DatacrazyMessage & { data?: DatacrazyMessage };
    return obj.data || (obj as DatacrazyMessage);
  }
}

export const datacrazyApi = new DatacrazyApiService();
