-- Documentação: metadados de arquivos arquivados do WhatsApp
ALTER TABLE client_documents
  ADD COLUMN IF NOT EXISTS message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source VARCHAR(50) DEFAULT 'whatsapp',
  ADD COLUMN IF NOT EXISTS original_filename VARCHAR(255);

CREATE INDEX IF NOT EXISTS idx_client_documents_tenant ON client_documents(tenant_id);
CREATE INDEX IF NOT EXISTS idx_client_documents_client ON client_documents(client_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_client_documents_message
  ON client_documents(tenant_id, message_id)
  WHERE message_id IS NOT NULL;
