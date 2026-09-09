import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(value: number) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
}

export function formatPhone(phone: string) {
  const cleaned = phone.replace(/\D/g, '');
  if (cleaned.length === 11) {
    return `(${cleaned.slice(0, 2)}) ${cleaned.slice(2, 7)}-${cleaned.slice(7)}`;
  }
  if (cleaned.length === 13 && cleaned.startsWith('55')) {
    return `+${cleaned.slice(0, 2)} (${cleaned.slice(2, 4)}) ${cleaned.slice(4, 9)}-${cleaned.slice(9)}`;
  }
  return phone;
}

export function isLikelyLidOrRawId(value?: string | null): boolean {
  if (!value?.trim()) return false;
  const digits = value.replace(/\D/g, '');
  if (!digits) return false;
  if (digits.length > 13) return true;
  return /^\d+$/.test(value.trim());
}

export function getConversationDisplayName(conversation: {
  client_name?: string;
  contact_name?: string;
  contact_phone?: string;
}): string {
  const clientName = conversation.client_name?.trim();
  if (clientName) return clientName;

  const contactName = conversation.contact_name?.trim();
  if (contactName && !isLikelyLidOrRawId(contactName)) return contactName;

  const phone = conversation.contact_phone?.replace(/\D/g, '') || '';
  if (phone && phone.length <= 13) return formatPhone(phone);

  return 'Contato';
}

export function shouldShowContactPhone(displayName: string, phone?: string): boolean {
  if (!phone?.trim()) return false;
  const digits = phone.replace(/\D/g, '');
  if (!digits || digits.length > 13) return false;
  if (displayName.replace(/\D/g, '') === digits) return false;
  return true;
}

export function formatDate(date: string) {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(date));
}

export function formatTime(date: string) {
  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(date));
}

export function hexToRgba(hex: string, alpha = 0.2): string {
  const normalized = hex.replace('#', '');
  if (normalized.length !== 6) return `rgba(99, 102, 241, ${alpha})`;
  const r = parseInt(normalized.slice(0, 2), 16);
  const g = parseInt(normalized.slice(2, 4), 16);
  const b = parseInt(normalized.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
