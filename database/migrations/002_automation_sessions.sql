-- Sessões de automação por conversa (estado do fluxo)
CREATE TABLE IF NOT EXISTS automation_sessions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    automation_id UUID NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
    conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    current_node VARCHAR(100) NOT NULL,
    variables JSONB DEFAULT '{}',
    status VARCHAR(20) DEFAULT 'active',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(conversation_id, automation_id)
);

CREATE INDEX IF NOT EXISTS idx_automation_sessions_conversation ON automation_sessions(conversation_id);
CREATE INDEX IF NOT EXISTS idx_automation_sessions_status ON automation_sessions(status);

DROP TRIGGER IF EXISTS tr_automation_sessions_updated ON automation_sessions;
CREATE TRIGGER tr_automation_sessions_updated
    BEFORE UPDATE ON automation_sessions
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();
