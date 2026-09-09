-- ============================================================================
-- Ficha de cadastro — Supabase EXTERNO (wmpuzwtindoidihfkexp)
-- Parte 3: "empresa" passa a ser a financeira, não o workspace.
--
-- A parte 1 criou `empresa_id` como UUID assumindo que empresa = tenant do CRM.
-- Na verdade empresa é uma das seis financeiras (NOVIX CRED, LITORAL CRED,
-- MOGIANA CRED, IMPERATRIZ CRED, UNAICRED, MOGIANA), identificadas por
-- 'empresa1'..'empresa6'. Então empresa_id vira TEXT e o workspace ganha a
-- sua própria coluna.
--
-- Seguro de rodar: a tabela está vazia, a conversão não perde dados.
-- Rode no SQL Editor do projeto, depois de cadastro_01_schema.sql.
-- ============================================================================

-- Workspace do CRM que gerou o link (separa NEXUS de outros workspaces).
ALTER TABLE clientes
  ADD COLUMN IF NOT EXISTS workspace_id UUID,
  ADD COLUMN IF NOT EXISTS workspace_nome TEXT;

-- empresa_id: UUID -> TEXT. Guardado por um IF para poder rodar de novo.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'clientes'
      AND column_name = 'empresa_id'
      AND data_type = 'uuid'
  ) THEN
    ALTER TABLE clientes
      ALTER COLUMN empresa_id TYPE TEXT USING empresa_id::text;
  END IF;
END $$;

ALTER TABLE clientes
  ADD COLUMN IF NOT EXISTS empresa_id TEXT,
  ADD COLUMN IF NOT EXISTS empresa_nome TEXT;

-- Consultas do painel: sempre workspace + empresa, e quase sempre com o
-- recorte de "aguardando contato".
CREATE INDEX IF NOT EXISTS idx_clientes_workspace ON clientes(workspace_id);
CREATE INDEX IF NOT EXISTS idx_clientes_ws_empresa ON clientes(workspace_id, empresa_id);
CREATE INDEX IF NOT EXISTS idx_clientes_ws_empresa_contatado
  ON clientes(workspace_id, empresa_id, contatado);

-- Conferência: empresa_id deve aparecer como text.
-- SELECT column_name, data_type FROM information_schema.columns
--  WHERE table_name = 'clientes' AND column_name IN ('empresa_id','workspace_id');
