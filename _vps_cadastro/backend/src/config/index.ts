import dotenv from 'dotenv';

dotenv.config();

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '3001', 10),
  apiUrl: process.env.API_URL || 'http://localhost:3001',
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:3000',

  /** URL base para webhooks da Evolution (preferir rede interna Docker: http://crmnexus-api:3001) */
  webhook: {
    baseUrl: process.env.WEBHOOK_URL || process.env.API_URL || 'http://localhost:3001',
  },

  get corsOrigins(): string[] {
    const url = process.env.FRONTEND_URL || 'http://localhost:3000';
    return url.split(',').map((u) => u.trim()).filter(Boolean);
  },

  supabase: {
    url: process.env.SUPABASE_URL!,
    anonKey: process.env.SUPABASE_ANON_KEY!,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY!,
  },

  jwt: {
    secret: process.env.JWT_SECRET!,
    refreshSecret: process.env.JWT_REFRESH_SECRET!,
    expiresIn: process.env.JWT_EXPIRES_IN || '15m',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  },

  redis: {
    url: process.env.REDIS_URL || 'redis://localhost:6379',
  },

  evolution: {
    apiUrl: process.env.EVOLUTION_API_URL || 'http://localhost:8080',
    apiKey: process.env.EVOLUTION_API_KEY || '',
  },

  whatsapp: {
    cloud: {
      instanceName: process.env.WHATSAPP_CLOUD_INSTANCE_NAME || '',
      instanceId: process.env.WHATSAPP_CLOUD_INSTANCE_ID || '',
      displayName: process.env.WHATSAPP_CLOUD_DISPLAY_NAME || 'WhatsApp Cloud API',
      phoneNumber: process.env.WHATSAPP_CLOUD_PHONE_NUMBER || '',
      metaAccessToken: process.env.WHATSAPP_CLOUD_META_ACCESS_TOKEN || '',
      metaPhoneNumberId: process.env.WHATSAPP_CLOUD_META_PHONE_NUMBER_ID || '',
      metaBusinessId: process.env.WHATSAPP_CLOUD_META_BUSINESS_ID || '',
      adminOnly: process.env.WHATSAPP_CLOUD_ADMIN_ONLY !== 'false',
      tenantSlugs: (process.env.WHATSAPP_CLOUD_TENANT_SLUGS || 'nexus-2-0')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      welcomeTemplateName: process.env.WHATSAPP_CLOUD_WELCOME_TEMPLATE || 'bemvindo',
      metaWebhookVerifyToken: process.env.WHATSAPP_CLOUD_META_WEBHOOK_VERIFY_TOKEN || 'evolution',
    },
    datacrazy: {
      apiUrl: process.env.DATACRAZY_API_URL || 'https://api.g1.datacrazy.io',
      apiKey: process.env.DATACRAZY_API_KEY || '',
      tenantSlugs: (process.env.DATACRAZY_TENANT_SLUGS || 'nexus,nexus-2-0')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      instanceId: process.env.DATACRAZY_INSTANCE_ID || '',
      instanceName: process.env.DATACRAZY_INSTANCE_NAME || 'datacrazy-atendimento',
      displayName: process.env.DATACRAZY_DISPLAY_NAME || 'Atendimento Datacrazy',
      phoneNumber: process.env.DATACRAZY_PHONE_NUMBER || '',
      metaPhoneNumberId: process.env.DATACRAZY_META_PHONE_NUMBER_ID || '',
      wabaId: process.env.DATACRAZY_WABA_ID || '',
      adminOnly: process.env.DATACRAZY_ADMIN_ONLY !== 'false',
    },
  },

  openai: {
    apiKey: process.env.OPENAI_API_KEY || '',
  },

  ollama: {
    url: process.env.OLLAMA_URL || 'http://host.docker.internal:11434',
    model: process.env.OLLAMA_MODEL || 'llama3.2:1b',
  },

  infoAssistant: {
    enabled: process.env.INFO_ASSISTANT_ENABLED !== 'false',
    botPhone: process.env.INFO_ASSISTANT_BOT_PHONE || '5513976056168',
    allowedPhones: process.env.INFO_ASSISTANT_ALLOWED_PHONES || '54991643580,13978265555',
    instanceName: process.env.INFO_ASSISTANT_INSTANCE_NAME || '',
  },

  stripe: {
    secretKey: process.env.STRIPE_SECRET_KEY || '',
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
  },

  cobranca: {
    exportApiUrl: process.env.COBRANCA_EXPORT_API_URL || 'https://www.nexusgestaofinanceira.online',
    exportApiKey: process.env.COBRANCA_EXPORT_API_KEY || '',
    /** Leitura direta dos bancos Supabase das empresas (preferido) */
    supabaseReadOnly: process.env.COBRANCA_SUPABASE_READONLY !== 'false',
  },

  /** Fichas de cadastro público: projeto Supabase separado, tabela `clientes` */
  cadastro: {
    supabaseUrl: process.env.CADASTRO_SUPABASE_URL || '',
    /** service_role é preferida: permite fechar as policies públicas da tabela */
    supabaseKey:
      process.env.CADASTRO_SUPABASE_SERVICE_ROLE_KEY ||
      process.env.CADASTRO_SUPABASE_ANON_KEY ||
      '',
    hasServiceRoleKey: Boolean(process.env.CADASTRO_SUPABASE_SERVICE_ROLE_KEY),
    /** Base usada para montar o link entregue ao cliente */
    get publicBaseUrl(): string {
      const explicit = process.env.CADASTRO_PUBLIC_BASE_URL;
      if (explicit) return explicit.replace(/\/+$/, '');
      const first = (process.env.FRONTEND_URL || 'http://localhost:3000').split(',')[0];
      return first.trim().replace(/\/+$/, '');
    },
  },
};
