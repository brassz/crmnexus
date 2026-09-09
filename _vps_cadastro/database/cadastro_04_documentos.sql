-- ============================================================================
-- Ficha de cadastro — Supabase EXTERNO (wmpuzwtindoidihfkexp)
-- Parte 4: documentos anexados pelo cliente.
--
-- Os arquivos ficam no disco da VPS (volume uploads_data, fora do alcance da
-- URL pública). Aqui guardamos só o índice deles, para a ficha continuar sendo
-- a fonte da verdade do que o cliente enviou.
--
-- Formato de `documentos` (array):
--   [{ "id": uuid, "tipo": "identidade_frente", "nome": "rg.jpg",
--      "mime": "image/jpeg", "tamanho": 184320, "arquivo": "<uuid>.jpg",
--      "enviado_em": "2026-09-09T12:00:00.000Z" }]
--
-- Rode no SQL Editor, depois de cadastro_03_empresas.sql.
-- ============================================================================

ALTER TABLE clientes
  ADD COLUMN IF NOT EXISTS documentos JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- Preenchido quando os arquivos são copiados para a Documentação do cliente
  -- no CRM (o que faz a análise de crédito enxergá-los).
  ADD COLUMN IF NOT EXISTS documentos_arquivados_em TIMESTAMP WITH TIME ZONE;

-- Permite filtrar "fichas que já têm documento" sem varrer a tabela.
CREATE INDEX IF NOT EXISTS idx_clientes_documentos ON clientes USING GIN (documentos);

-- Conferência:
-- SELECT column_name, data_type FROM information_schema.columns
--  WHERE table_name = 'clientes' AND column_name LIKE 'documentos%';
