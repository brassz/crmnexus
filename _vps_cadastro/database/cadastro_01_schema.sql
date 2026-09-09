-- ============================================================================
-- Ficha de cadastro por empresa — Supabase EXTERNO (wmpuzwtindoidihfkexp)
-- Parte 1 de 2: estende a tabela `clientes` existente.
--
-- Seguro de rodar em produção: só adiciona colunas e índices, não altera nem
-- remove nada do que o painel atual já usa. Rode no SQL Editor do projeto.
-- ============================================================================

-- Vínculo com a empresa (tenant do CRM). Sem isso o link por empresa não tem
-- como separar as fichas: toda ficha nova chega com empresa_id preenchido.
ALTER TABLE clientes
  ADD COLUMN IF NOT EXISTS empresa_id UUID,
  ADD COLUMN IF NOT EXISTS empresa_nome TEXT;

-- Identificação
ALTER TABLE clientes
  ADD COLUMN IF NOT EXISTS cpf TEXT,
  ADD COLUMN IF NOT EXISTS rg TEXT,
  ADD COLUMN IF NOT EXISTS email TEXT,
  ADD COLUMN IF NOT EXISTS cep TEXT,
  ADD COLUMN IF NOT EXISTS endereco TEXT;

-- Atividade e renda
ALTER TABLE clientes
  ADD COLUMN IF NOT EXISTS tipo_renda TEXT,
  ADD COLUMN IF NOT EXISTS profissao TEXT,
  ADD COLUMN IF NOT EXISTS local_trabalho TEXT,
  ADD COLUMN IF NOT EXISTS tempo_atividade TEXT,
  ADD COLUMN IF NOT EXISTS renda_mensal NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS data_pagamento TEXT,
  ADD COLUMN IF NOT EXISTS chave_pix TEXT;

-- Referências
ALTER TABLE clientes
  ADD COLUMN IF NOT EXISTS redes_sociais TEXT,
  ADD COLUMN IF NOT EXISTS indicado_por TEXT,
  ADD COLUMN IF NOT EXISTS ref1_nome TEXT,
  ADD COLUMN IF NOT EXISTS ref1_relacao TEXT,
  ADD COLUMN IF NOT EXISTS ref1_telefone TEXT,
  ADD COLUMN IF NOT EXISTS ref2_nome TEXT,
  ADD COLUMN IF NOT EXISTS ref2_relacao TEXT,
  ADD COLUMN IF NOT EXISTS ref2_telefone TEXT;

-- Consentimento LGPD e geolocalização: prova de que o titular autorizou o
-- tratamento e confirmou onde estava no momento do envio.
ALTER TABLE clientes
  ADD COLUMN IF NOT EXISTS lgpd_aceito BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS lgpd_aceito_em TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS lgpd_texto_versao TEXT,
  ADD COLUMN IF NOT EXISTS geo_latitude NUMERIC(10, 7),
  ADD COLUMN IF NOT EXISTS geo_longitude NUMERIC(10, 7),
  ADD COLUMN IF NOT EXISTS geo_precisao_m NUMERIC(10, 2),
  ADD COLUMN IF NOT EXISTS geo_capturado_em TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS ip_origem TEXT,
  ADD COLUMN IF NOT EXISTS user_agent TEXT;

-- Rastreio do primeiro contato feito pelo atendente
ALTER TABLE clientes
  ADD COLUMN IF NOT EXISTS contatado_em TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS contatado_por TEXT,
  ADD COLUMN IF NOT EXISTS contatado_template TEXT,
  ADD COLUMN IF NOT EXISTS contatado_conexao TEXT,
  ADD COLUMN IF NOT EXISTS atualizado_em TIMESTAMP WITH TIME ZONE;

-- As colunas legadas continuam obrigatórias e seguem preenchidas pela ficha
-- nova (trabalha_clt/possui_cnpj derivam de tipo_renda, tempo_carteira e
-- tempo_trabalho de tempo_atividade), então o painel antigo não quebra.

CREATE INDEX IF NOT EXISTS idx_clientes_empresa ON clientes(empresa_id);
CREATE INDEX IF NOT EXISTS idx_clientes_empresa_contatado ON clientes(empresa_id, contatado);
CREATE INDEX IF NOT EXISTS idx_clientes_cpf ON clientes(cpf);
CREATE INDEX IF NOT EXISTS idx_clientes_whatsapp ON clientes(whatsapp);
