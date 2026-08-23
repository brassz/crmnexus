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
import { DisparosPage } from '@/pages/DisparosPage';
import { PlaceholderPage } from '@/pages/PlaceholderPage';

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

function PublicRoute({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  if (isAuthenticated) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<PublicRoute><LoginPage /></PublicRoute>} />
      <Route path="/register" element={<PublicRoute><RegisterPage /></PublicRoute>} />

      <Route element={<ProtectedRoute><AppLayout /></ProtectedRoute>}>
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/clients" element={<ClientsPage />} />
        <Route path="/leads" element={<LeadsPage />} />
        <Route path="/whatsapp" element={<WhatsAppPage />} />
        <Route path="/calendar" element={<PlaceholderPage title="Agenda" description="Calendário e compromissos" />} />
        <Route path="/tasks" element={<PlaceholderPage title="Tarefas" description="Gestão de tarefas e delegação" />} />
        <Route path="/financial" element={<PlaceholderPage title="Financeiro" description="Receitas, despesas e fluxo de caixa" />} />
        <Route path="/campaigns" element={<DisparosPage />} />
        <Route path="/disparos" element={<DisparosPage />} />
        <Route path="/automations" element={<AutomationsPage />} />
        <Route path="/reports" element={<PlaceholderPage title="Relatórios" description="Relatórios e exportação" />} />
        <Route path="/settings" element={<PlaceholderPage title="Configurações" description="Empresa, usuários e integrações" />} />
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
