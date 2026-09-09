-- ============================================================================
-- Ficha de cadastro por empresa — Supabase EXTERNO (wmpuzwtindoidihfkexp)
-- Parte 2 de 2: fecha as policies públicas.
--
-- >>> NÃO RODE ANTES DE CONFIGURAR A CHAVE service_role NO BACKEND. <<<
--
-- Hoje a tabela tem "Permitir leitura pública" e "Permitir atualização
-- pública": qualquer pessoa com a chave anon lê CPF, RG, renda, endereço e
-- GPS de TODAS as empresas. Este script remove esse acesso.
--
-- Depois de rodar, só a chave service_role lê e atualiza. Portanto:
--   1. Pegue a service_role em Supabase > Project Settings > API
--   2. Defina CADASTRO_SUPABASE_SERVICE_ROLE_KEY no backend/.env.production
--   3. Reinicie a API
--   4. Só então rode este script
-- Sem a service_role configurada, o painel de fichas para de listar.
-- ============================================================================

-- Leitura e atualização passam a exigir service_role (que ignora RLS).
DROP POLICY IF EXISTS "Permitir leitura pública" ON clientes;
DROP POLICY IF EXISTS "Permitir atualização pública" ON clientes;

-- A inserção pública continua permitida de propósito: é o que deixa a ficha
-- funcionar mesmo se a API cair para a chave anon. Quem insere não consegue
-- ler nada de volta, então não há como varrer a base por este caminho.
DROP POLICY IF EXISTS "Permitir inserção pública" ON clientes;
CREATE POLICY "Permitir inserção pública" ON clientes
  FOR INSERT
  WITH CHECK (true);

-- Conferência: deve sobrar apenas a policy de INSERT.
-- SELECT policyname, cmd FROM pg_policies WHERE tablename = 'clientes';
