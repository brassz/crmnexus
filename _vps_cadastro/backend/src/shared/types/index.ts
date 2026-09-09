export type UserRole = 'admin' | 'manager' | 'attendant' | 'financial' | 'marketing';

export interface JwtPayload {
  userId: string;
  tenantId: string;
  email: string;
  role: UserRole;
  name: string;
}

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  logo_url?: string;
  email?: string;
  phone?: string;
  theme: string;
  settings: Record<string, unknown>;
  is_active: boolean;
  created_at: string;
}

export interface User {
  id: string;
  tenant_id: string;
  email: string;
  name: string;
  avatar_url?: string;
  phone?: string;
  role: UserRole;
  department_id?: string;
  is_active: boolean;
  last_login_at?: string;
  created_at: string;
}

export interface Client {
  id: string;
  tenant_id: string;
  name: string;
  cpf?: string;
  rg?: string;
  phone?: string;
  whatsapp?: string;
  email?: string;
  company?: string;
  cnpj?: string;
  address?: string;
  city?: string;
  state?: string;
  zip_code?: string;
  origin?: string;
  notes?: string;
  avalista_name?: string | null;
  avalista_phone?: string | null;
  emergency_contact_name?: string | null;
  emergency_contact_phone?: string | null;
  status: string;
  assigned_to?: string;
  custom_fields: Record<string, unknown>;
  last_contact_at?: string;
  created_at: string;
  updated_at: string;
}

export interface Lead {
  id: string;
  tenant_id: string;
  client_id?: string;
  pipeline_id: string;
  stage_id: string;
  title: string;
  value: number;
  probability: number;
  assigned_to?: string;
  source?: string;
  notes?: string;
  created_at: string;
  updated_at: string;
}

export interface Conversation {
  id: string;
  tenant_id: string;
  instance_id: string;
  client_id?: string;
  remote_jid: string;
  contact_name?: string;
  contact_phone?: string;
  contact_picture_url?: string;
  status: 'open' | 'pending' | 'closed' | 'archived';
  assigned_to?: string;
  unread_count: number;
  last_message_at?: string;
  last_inbound_at?: string;
  last_message_preview?: string;
  is_archived: boolean;
  is_favorite: boolean;
  created_at: string;
}

export interface Message {
  id: string;
  conversation_id: string;
  direction: 'inbound' | 'outbound';
  type: string;
  content?: string;
  media_url?: string;
  status: string;
  created_at: string;
}

export interface WhatsAppInstance {
  id: string;
  tenant_id: string;
  name: string;
  instance_name: string;
  phone_number?: string;
  profile_name?: string;
  profile_picture_url?: string;
  status: 'disconnected' | 'connecting' | 'connected' | 'qr_code';
  qr_code?: string;
  is_active: boolean;
  admin_only?: boolean;
  integration_type?: string;
  settings?: Record<string, unknown>;
  created_at: string;
}

export interface DashboardStats {
  total_clients: number;
  total_leads: number;
  open_conversations: number;
  closed_conversations: number;
  messages_sent_today: number;
  messages_received_today: number;
  new_contacts_today: number;
  total_revenue: number;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  message?: string;
  error?: string;
}
