import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { useAuthStore } from '@/stores/auth.store';
import { AppLayout } from '@/components/layout/AppLayout';
import { LoginPage } from '@/pages/auth/LoginPage';
import { RegisterPage } from '@/pages/auth/RegisterPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { ClientsPage } from '@/pages/ClientsPage';
import { LeadsPage } from '@/pages/LeadsPage';
import { WhatsAppPage } from '@/pages/WhatsAppPage';
import { AutomationsPage } from '@/pages/AutomationsPage';
import { AutomationBuilderPage } from '@/pages/AutomationBuilderPage';
import { CobrancasPage } from '@/pages/CobrancasPage';
import { SetorCobrancaPage } from '@/pages/SetorCobrancaPage';
import { SetorCobrancaHomePage } from '@/pages/SetorCobrancaHomePage';
import { SetorRotasPage } from '@/pages/SetorRotasPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { CalendarPage } from '@/pages/CalendarPage';
import { ReportsPage } from '@/pages/ReportsPage';
import { AssignmentsPage } from '@/pages/AssignmentsPage';
import { HomePage } from '@/pages/HomePage';
import { DocumentacaoPage } from '@/pages/DocumentacaoPage';
import { FichasPage } from '@/pages/FichasPage';
import { CadastroPublicoPage } from '@/pages/CadastroPublicoPage';
import { DemoLayout } from '@/demo/DemoLayout';
import { DemoDashboardPage } from '@/demo/DemoDashboardPage';
import { DemoLeadsPage } from '@/demo/DemoLeadsPage';
import { DemoWhatsAppPage } from '@/demo/DemoWhatsAppPage';
import { DemoClientsPage } from '@/demo/DemoClientsPage';
import { DemoAutomationsPage } from '@/demo/DemoAutomationsPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 30000 },
  },
});

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  const role = useAuthStore((s) => s.user?.role);
  if (role !== 'admin') return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

function DashboardRoute() {
  const isSetor = useAuthStore((s) => s.isSetorCobrancaWorkspace());
  if (isSetor) return <SetorCobrancaHomePage />;
  return <DashboardPage />;
}

function PublicRoute({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  if (isAuthenticated) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/home" element={<HomePage />} />
      {/* Ficha do cliente: sem guard nenhum, quem acessa não tem conta no CRM */}
      <Route path="/cadastro/:token" element={<CadastroPublicoPage />} />
      <Route path="/login" element={<PublicRoute><LoginPage /></PublicRoute>} />
      <Route path="/register" element={<PublicRoute><RegisterPage /></PublicRoute>} />

      <Route path="/demo" element={<DemoLayout />}>
        <Route index element={<DemoDashboardPage />} />
        <Route path="leads" element={<DemoLeadsPage />} />
        <Route path="whatsapp" element={<DemoWhatsAppPage />} />
        <Route path="clients" element={<DemoClientsPage />} />
        <Route path="automations" element={<DemoAutomationsPage />} />
      </Route>

      <Route element={<ProtectedRoute><AppLayout /></ProtectedRoute>}>
        <Route path="/dashboard" element={<DashboardRoute />} />
        <Route path="/clients" element={<ClientsPage />} />
        <Route path="/leads" element={<LeadsPage />} />
        <Route path="/whatsapp" element={<WhatsAppPage />} />
        <Route path="/fichas" element={<FichasPage />} />
        <Route path="/documentacao/oficial" element={<DocumentacaoPage variant="oficial" />} />
        <Route path="/documentacao" element={<DocumentacaoPage variant="outros" />} />
        <Route path="/atribuicoes" element={<AdminRoute><AssignmentsPage /></AdminRoute>} />
        <Route path="/cobrancas" element={<CobrancasPage />} />
        <Route path="/setor/vencidos" element={<SetorCobrancaPage kind="overdue" />} />
        <Route path="/setor/vence-hoje" element={<SetorCobrancaPage kind="due_today" />} />
        <Route path="/setor/rotas" element={<SetorRotasPage />} />
        <Route path="/calendar" element={<CalendarPage />} />
        <Route path="/automations" element={<AdminRoute><AutomationsPage /></AdminRoute>} />
        <Route path="/automations/new" element={<AdminRoute><AutomationBuilderPage /></AdminRoute>} />
        <Route path="/automations/:id/edit" element={<AdminRoute><AutomationBuilderPage /></AdminRoute>} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/settings" element={<AdminRoute><SettingsPage /></AdminRoute>} />
      </Route>

      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppRoutes />
        <Toaster position="top-right" richColors closeButton />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
