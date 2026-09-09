import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { api } from '@/lib/api';
import { authPersistStorage, clearAuthTokens, writeAuthTokens } from '@/lib/auth-storage';

export type UserRole = 'admin' | 'manager' | 'attendant' | 'financial' | 'marketing';

interface User {
  id: string;
  tenant_id: string;
  email: string;
  name: string;
  role: UserRole;
  avatar_url?: string;
}

interface Tenant {
  id: string;
  name: string;
  slug: string;
  logo_url?: string;
  dashboard_banner_url?: string;
  dashboard_banner_url_light?: string;
  theme: string;
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  workspace_type: string;
  logo_url?: string;
}

interface AuthState {
  user: User | null;
  tenant: Tenant | null;
  workspaces: Workspace[];
  accessToken: string | null;
  refreshToken: string | null;
  isAuthenticated: boolean;
  setAuth: (data: {
    user: User;
    tenant: Tenant;
    workspaces?: Workspace[];
    accessToken: string;
    refreshToken: string;
  }) => void;
  setWorkspaces: (workspaces: Workspace[]) => void;
  switchWorkspace: (tenantId: string) => Promise<void>;
  updateTenant: (partial: Partial<Tenant>) => void;
  logout: () => void;
      isCobrancaWorkspace: () => boolean;
  isSetorCobrancaWorkspace: () => boolean;
  hasCobrancaAccess: () => boolean;
  hasSetorCobrancaAccess: () => boolean;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      tenant: null,
      workspaces: [],
      accessToken: null,
      refreshToken: null,
      isAuthenticated: false,
      setAuth: (data) => {
        writeAuthTokens(data.accessToken, data.refreshToken, data.user.role === 'admin');
        set({
          user: data.user,
          tenant: data.tenant,
          workspaces: data.workspaces || [],
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
          isAuthenticated: true,
        });
      },
      setWorkspaces: (workspaces) => set({ workspaces }),
      switchWorkspace: async (tenantId) => {
        const { data } = await api.post('/auth/switch-workspace', { tenant_id: tenantId });
        const payload = data.data;
        writeAuthTokens(
          payload.accessToken,
          payload.refreshToken,
          payload.user?.role === 'admin'
        );
        set({
          user: payload.user,
          tenant: payload.tenant,
          workspaces: payload.workspaces || [],
          accessToken: payload.accessToken,
          refreshToken: payload.refreshToken,
        });
      },
      updateTenant: (partial) =>
        set((state) => ({
          tenant: state.tenant ? { ...state.tenant, ...partial } : null,
        })),
      logout: () => {
        clearAuthTokens();
        set({
          user: null,
          tenant: null,
          workspaces: [],
          accessToken: null,
          refreshToken: null,
          isAuthenticated: false,
        });
      },
      isCobrancaWorkspace: () => {
        const tenant = get().tenant;
        return tenant?.slug === 'nexus-2-0';
      },
      isSetorCobrancaWorkspace: () => {
        const tenant = get().tenant;
        return tenant?.slug === 'setor-cobranca';
      },
      hasCobrancaAccess: () => {
        const { tenant, workspaces } = get();
        if (tenant?.slug === 'nexus-2-0' || tenant?.slug === 'setor-cobranca') return true;
        return workspaces.some(
          (w) =>
            w.slug === 'nexus-2-0' ||
            w.slug === 'setor-cobranca' ||
            w.workspace_type === 'cobranca' ||
            w.workspace_type === 'cobranca_setor'
        );
      },
      hasSetorCobrancaAccess: () => {
        const { tenant, workspaces } = get();
        if (tenant?.slug === 'setor-cobranca') return true;
        return workspaces.some(
          (w) => w.slug === 'setor-cobranca' || w.workspace_type === 'cobranca_setor'
        );
      },
    }),
    {
      name: 'crmnexus-auth',
      storage: createJSONStorage(() => authPersistStorage),
    }
  )
);

interface ThemeState {
  theme: 'light' | 'dark';
  sidebarCollapsed: boolean;
  toggleTheme: () => void;
  toggleSidebar: () => void;
}

export const useThemeStore = create<ThemeState>()(
  persist(
    (set, get) => ({
      theme: 'dark',
      sidebarCollapsed: false,
      toggleTheme: () => {
        const newTheme = get().theme === 'light' ? 'dark' : 'light';
        document.documentElement.classList.toggle('dark', newTheme === 'dark');
        set({ theme: newTheme });
      },
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
    }),
    { name: 'crmnexus-theme' }
  )
);
