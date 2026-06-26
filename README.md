# CRM Nexus

CRM SaaS multi-tenant completo com integração Evolution API para WhatsApp, inspirado em HubSpot, Kommo, PipeDrive e RD Station.

## Stack

| Camada | Tecnologias |
|--------|-------------|
| Frontend | React, Vite, TypeScript, TailwindCSS, shadcn/ui, React Router, TanStack Query, React Hook Form, Zod |
| Backend | Node.js, Express, TypeScript |
| Banco | Supabase (PostgreSQL) |
| Realtime | Supabase Realtime + Socket.io |
| Filas | Redis + BullMQ |
| WhatsApp | Evolution API |

## Arquitetura

```
crmnexus/
├── backend/          # API REST (Clean Architecture)
│   └── src/
│       ├── application/    # Services (casos de uso)
│       ├── infrastructure/ # DB, Redis, Evolution API, Filas
│       ├── presentation/   # Routes, Controllers, Middlewares
│       └── shared/         # Types, Schemas Zod
├── frontend/         # SPA React
│   └── src/
│       ├── components/     # UI + Layout
│       ├── pages/          # Páginas por módulo
│       ├── stores/         # Zustand (auth, theme)
│       └── lib/            # API client, utils
├── database/
│   └── migrations/   # Schema SQL completo
└── docker-compose.yml
```

## Multi-tenant

Cada empresa (`tenant`) possui isolamento completo de:
- Usuários e permissões (admin, gerente, atendente, financeiro, marketing)
- Instâncias WhatsApp (Evolution API)
- Clientes, leads, conversas, automações, campanhas
- Configurações e planos de assinatura

## Planos

| Plano | Usuários | WhatsApp | Contatos | Automações |
|-------|----------|----------|----------|------------|
| Trial | 3 | 1 | 500 | 3 |
| Básico | 5 | 2 | 2.000 | 10 |
| Profissional | 15 | 5 | 10.000 | 50 |
| Enterprise | 100 | 20 | 100.000 | 500 |

## Setup

### 1. Banco de Dados (Supabase)

Execute o SQL em `database/migrations/001_initial_schema.sql` no **SQL Editor** do Supabase.

### 2. Backend

```bash
cd backend
cp .env.example .env
# Configure SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
npm install
npm run dev
```

API: http://localhost:3001  
Swagger: http://localhost:3001/api/docs

### 3. Frontend

```bash
cd frontend
npm install
npm run dev
```

App: http://localhost:3000

### 4. Docker (opcional)

```bash
docker-compose up -d
```

### 5. Evolution API

Configure `EVOLUTION_API_URL` e `EVOLUTION_API_KEY` no `.env` do backend.  
Cada tenant pode cadastrar múltiplas instâncias WhatsApp com QR Code, webhooks e chat em tempo real.

### 6. Redis (filas de webhook)

```bash
docker run -d -p 6379:6379 redis:7-alpine
```

## Módulos Implementados

- [x] Autenticação JWT (login, cadastro, refresh token, recuperação de senha)
- [x] Multi-tenant com planos e trial
- [x] Dashboard com cards e gráficos
- [x] CRUD de clientes com paginação e busca
- [x] Central WhatsApp (instâncias, conversas, mensagens)
- [x] Webhooks Evolution API com fila BullMQ
- [x] Pipeline de leads (estrutura Kanban)
- [x] Permissões por perfil (RBAC)
- [x] Tema claro/escuro
- [x] Layout responsivo com sidebar recolhível
- [x] Swagger API docs
- [x] Docker + CI ready

## Módulos Preparados (estrutura DB + rotas base)

- Agenda / Calendário
- Tarefas com checklist
- Financeiro (receitas, despesas, comissões)
- Campanhas de disparo em massa
- Automações visuais
- Relatórios com exportação
- Chat interno entre funcionários
- IA (OpenAI) para chatbot e sugestões
- Assinaturas (Stripe / Mercado Pago)

## API Endpoints

| Método | Rota | Descrição |
|--------|------|-----------|
| POST | /api/auth/register | Cadastro empresa + admin |
| POST | /api/auth/login | Login |
| POST | /api/auth/refresh | Renovar token |
| GET | /api/auth/me | Dados do usuário |
| GET | /api/dashboard/stats | Métricas do dashboard |
| GET | /api/clients | Listar clientes |
| POST | /api/clients | Criar cliente |
| GET | /api/whatsapp/instances | Instâncias WhatsApp |
| POST | /api/whatsapp/instances | Criar instância |
| GET | /api/whatsapp/conversations | Conversas |
| POST | /api/whatsapp/messages/send | Enviar mensagem |
| POST | /api/whatsapp/webhook/:instance | Webhook Evolution |

## Segurança

- JWT + Refresh Token
- Rate limiting (200 req/15min)
- Helmet (headers de segurança)
- Validação Zod em todas as rotas
- Isolamento por tenant em todas as queries
- RBAC por perfil de usuário
- Auditoria de alterações (tabela audit_logs)

## Licença

Proprietário - CRM Nexus © 2026
