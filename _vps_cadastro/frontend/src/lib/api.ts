import axios from 'axios';
import { useAuthStore } from '@/stores/auth.store';
import { clearAuthTokens, readAuthToken, writeAuthTokens } from '@/lib/auth-storage';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001/api';

export const api = axios.create({
  baseURL: API_URL,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use((config) => {
  const token = readAuthToken('accessToken');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

type RefreshResult = {
  accessToken: string;
  refreshToken: string;
  tenant?: unknown;
  workspaces?: unknown[];
};

/** Evita múltiplos /auth/refresh em paralelo (2ª chamada invalida o token e desloga). */
let refreshInFlight: Promise<RefreshResult> | null = null;

function clearAuthAndRedirect() {
  clearAuthTokens();
  try {
    useAuthStore.getState().logout();
  } catch {
    // ignore
  }
  if (!window.location.pathname.startsWith('/login')) {
    window.location.href = '/login';
  }
}

export async function refreshSession(): Promise<RefreshResult> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const refreshToken = readAuthToken('refreshToken');
    if (!refreshToken) {
      throw new Error('Sem refresh token');
    }

    const { data } = await axios.post(`${API_URL}/auth/refresh`, { refreshToken });
    const payload = data.data as RefreshResult;
    const isAdmin = useAuthStore.getState().user?.role === 'admin';
    writeAuthTokens(payload.accessToken, payload.refreshToken, isAdmin);

    useAuthStore.setState((state) => ({
      ...state,
      accessToken: payload.accessToken,
      refreshToken: payload.refreshToken,
      isAuthenticated: true,
      ...(payload.tenant ? { tenant: payload.tenant as typeof state.tenant } : {}),
      ...(payload.workspaces
        ? { workspaces: payload.workspaces as typeof state.workspaces }
        : {}),
    }));

    return payload;
  })().finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;
    if (error.response?.status === 401 && original && !original._retry) {
      original._retry = true;
      const refreshToken = readAuthToken('refreshToken');
      if (refreshToken) {
        try {
          const tokens = await refreshSession();
          original.headers = original.headers || {};
          original.headers.Authorization = `Bearer ${tokens.accessToken}`;
          return api(original);
        } catch {
          clearAuthAndRedirect();
        }
      } else {
        clearAuthAndRedirect();
      }
    }
    return Promise.reject(error);
  }
);
