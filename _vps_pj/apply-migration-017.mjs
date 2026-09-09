/**
 * Aplica migration 017 (pipeline_stages.stage VARCHAR).
 * Uso: DATABASE_URL="postgresql://..." node scripts/apply-migration-017.mjs
 */
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import pg from 'pg';

const __dirname = dirname(fileURLToPath(import.meta.url));
const sql = readFileSync(
  join(__dirname, '../database/migrations/017_cobranca_pipeline_stages.sql'),
  'utf8'
);

const connectionString = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL;
if (!connectionString) {
  console.error('Defina DATABASE_URL ou SUPABASE_DB_URL');
  process.exit(1);
}

const client = new pg.Client({ connectionString, ssl: { rejectUnauthorized: false } });

try {
  await client.connect();
  await client.query(sql);
  console.log('Migration 017 (pipeline_stages.stage VARCHAR) aplicada com sucesso.');
} catch (err) {
  console.error('Erro:', err.message);
  process.exit(1);
} finally {
  await client.end();
}
