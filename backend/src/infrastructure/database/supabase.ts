import { createClient, SupabaseClient } from '@supabase/supabase-js';
import ws from 'ws';
import { config } from '../../config/index.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const clientOptions: any = {
  auth: { autoRefreshToken: false, persistSession: false },
  realtime: { transport: ws },
};

let supabase: SupabaseClient;
let supabaseAdmin: SupabaseClient;

export function getSupabase(): SupabaseClient {
  if (!supabase) {
    supabase = createClient(config.supabase.url, config.supabase.anonKey, clientOptions);
  }
  return supabase;
}

export function getSupabaseAdmin(): SupabaseClient {
  if (!supabaseAdmin) {
    supabaseAdmin = createClient(config.supabase.url, config.supabase.serviceRoleKey, clientOptions);
  }
  return supabaseAdmin;
}
