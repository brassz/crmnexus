import { z } from 'zod';

export const paginationSchema = z.object({
  page: z.coerce.number().min(1).default(1),
  limit: z.coerce.number().min(1).max(500).default(20),
  search: z.string().optional(),
  sortBy: z.string().optional(),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const registerSchema = z.object({
  companyName: z.string().min(2, 'Nome da empresa é obrigatório'),
  name: z.string().min(2, 'Nome é obrigatório'),
  email: z.string().email('Email inválido'),
  password: z.string().min(8, 'Senha deve ter no mínimo 8 caracteres'),
  phone: z.string().optional(),
});

export const loginSchema = z.object({
  email: z.string().email('Email inválido'),
  password: z.string().min(1, 'Senha é obrigatória'),
});

export const forgotPasswordSchema = z.object({
  email: z.string().email('Email inválido'),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(1),
  password: z.string().min(8, 'Senha deve ter no mínimo 8 caracteres'),
});

export const clientSchema = z.object({
  name: z.string().min(2),
  cpf: z.string().optional(),
  rg: z.string().optional(),
  phone: z.string().optional(),
  whatsapp: z.string().optional(),
  email: z.string().email().optional().or(z.literal('')),
  company: z.string().optional(),
  cnpj: z.string().optional(),
  address: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  zip_code: z.string().optional(),
  origin: z.string().optional(),
  notes: z.string().optional(),
  status: z.string().default('active'),
  assigned_to: z.string().uuid().optional(),
  custom_fields: z.record(z.unknown()).optional(),
  tag_ids: z.array(z.string().uuid()).optional(),
});

export const leadSchema = z.object({
  title: z.string().min(2),
  client_id: z.string().uuid().optional(),
  pipeline_id: z.string().uuid(),
  stage_id: z.string().uuid(),
  value: z.number().min(0).default(0),
  probability: z.number().min(0).max(100).default(0),
  assigned_to: z.string().uuid().optional(),
  source: z.string().optional(),
  notes: z.string().optional(),
});

export const taskSchema = z.object({
  title: z.string().min(2),
  description: z.string().optional(),
  assigned_to: z.string().uuid().optional(),
  client_id: z.string().uuid().optional(),
  lead_id: z.string().uuid().optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'),
  due_date: z.string().datetime().optional(),
  checklist: z.array(z.object({
    text: z.string(),
    completed: z.boolean().default(false),
  })).optional(),
});

export const sendMessageSchema = z.object({
  conversation_id: z.string().uuid(),
  content: z.string().min(1),
  type: z.enum(['text', 'image', 'video', 'audio', 'document']).default('text'),
  media_url: z.string().optional(),
  quoted_message_id: z.string().uuid().optional(),
});

export const whatsappInstanceSchema = z.object({
  name: z.string().min(2),
  instance_name: z.string().min(2).regex(/^[a-z0-9-]+$/, 'Apenas letras minúsculas, números e hífens'),
});

export const automationToggleSchema = z.object({
  is_active: z.boolean(),
});

export const convertConversationSchema = z.object({
  stage_id: z.string().uuid(),
  title: z.string().min(2).optional(),
  value: z.number().min(0).default(0),
});

export const messageTemplateSchema = z.object({
  name: z.string().min(2, 'Nome do template é obrigatório'),
  content: z.string().min(1, 'Conteúdo do template é obrigatório'),
});

export const createDisparoSchema = z.object({
  name: z.string().min(2).optional(),
  instance_id: z.string().uuid('Selecione uma conexão'),
  template_id: z.string().uuid('Selecione um template'),
  lead_ids: z.array(z.string().uuid()).min(1, 'Selecione ao menos um lead'),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ClientInput = z.infer<typeof clientSchema>;
export type LeadInput = z.infer<typeof leadSchema>;
export type TaskInput = z.infer<typeof taskSchema>;
export type MessageTemplateInput = z.infer<typeof messageTemplateSchema>;
export type CreateDisparoInput = z.infer<typeof createDisparoSchema>;
