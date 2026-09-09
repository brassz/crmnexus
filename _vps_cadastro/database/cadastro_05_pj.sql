-- ============================================================================
-- Ficha Nexus PJ — colunas extras na tabela clientes (Supabase externo)
-- Rode no SQL Editor depois de cadastro_04_documentos.sql.
-- ============================================================================

ALTER TABLE clientes
  ADD COLUMN IF NOT EXISTS cnpj TEXT,
  ADD COLUMN IF NOT EXISTS endereco_empresa TEXT,
  ADD COLUMN IF NOT EXISTS telefone_empresa TEXT;

CREATE INDEX IF NOT EXISTS idx_clientes_cnpj ON clientes(cnpj);
