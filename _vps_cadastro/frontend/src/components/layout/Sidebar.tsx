import { NavLink, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  Kanban,
  MessageCircle,
  Calendar,
  Zap,
  BarChart3,
  Settings,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Moon,
  Sun,
  Receipt,
  UserCog,
  FileText,
  Building2,
  MapPinned,
  ClipboardList,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuthStore, useThemeStore } from '@/stores/auth.store';
import { Button } from '@/components/ui/button';
import { CompanySelector } from './CompanySelector';
import { TenantLogo } from '@/components/branding/TenantLogo';

type NavItem = {
  to: string;
  icon: typeof LayoutDashboard;
  label: string;
  adminOnly?: boolean;
  /** Extra paths that should keep this item highlighted */
  matchPaths?: string[];
  end?: boolean;
};

const crmNavItems: NavItem[] = [
  { to: '/dashboard', icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/clients', icon: Users, label: 'Clientes' },
  { to: '/leads', icon: Kanban, label: 'Leads' },
  { to: '/fichas', icon: ClipboardList, label: 'Fichas' },
  { to: '/whatsapp', icon: MessageCircle, label: 'WhatsApp' },
  { to: '/documentacao/oficial', icon: Building2, label: 'Documentação PJ' },
  { to: '/documentacao', icon: FileText, label: 'Documentação', end: true },
  { to: '/atribuicoes', icon: UserCog, label: 'Atribuições', adminOnly: true },
  { to: '/calendar', icon: Calendar, label: 'Agenda' },
  { to: '/automations', icon: Zap, label: 'Automações', adminOnly: true },
  { to: '/reports', icon: BarChart3, label: 'Relatórios' },
  { to: '/settings', icon: Settings, label: 'Configurações', adminOnly: true },
];

const cobrancaNavItems: NavItem[] = [
  { to: '/dashboard', icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/cobrancas', icon: Receipt, label: 'Empréstimos' },
  { to: '/fichas', icon: ClipboardList, label: 'Fichas' },
  { to: '/whatsapp', icon: MessageCircle, label: 'WhatsApp' },
  { to: '/documentacao/oficial', icon: Building2, label: 'Documentação PJ' },
  { to: '/documentacao', icon: FileText, label: 'Documentação', end: true },
  { to: '/atribuicoes', icon: UserCog, label: 'Atribuições', adminOnly: true },
  { to: '/calendar', icon: Calendar, label: 'Agenda' },
  { to: '/automations', icon: Zap, label: 'Automações', adminOnly: true },
  { to: '/reports', icon: BarChart3, label: 'Relatórios' },
  { to: '/settings', icon: Settings, label: 'Configurações', adminOnly: true },
];

const setorCobrancaNavItems: NavItem[] = [
  { to: '/dashboard', icon: LayoutDashboard, label: 'Início' },
  {
    to: '/setor/vencidos',
    icon: Receipt,
    label: 'Vencidos',
    matchPaths: ['/setor/vence-hoje'],
  },
  { to: '/setor/rotas', icon: MapPinned, label: 'Rotas' },
  { to: '/whatsapp', icon: MessageCircle, label: 'WhatsApp' },
  { to: '/atribuicoes', icon: UserCog, label: 'Atribuições', adminOnly: true },
  { to: '/settings', icon: Settings, label: 'Configurações', adminOnly: true },
];

export function Sidebar() {
  const location = useLocation();
  const { sidebarCollapsed, toggleSidebar, theme, toggleTheme } = useThemeStore();
  const { user, tenant, logout, isCobrancaWorkspace, isSetorCobrancaWorkspace } = useAuthStore();
  const isAdmin = user?.role === 'admin';
  const navItems = (
    isSetorCobrancaWorkspace()
      ? setorCobrancaNavItems
      : isCobrancaWorkspace()
        ? cobrancaNavItems
        : crmNavItems
  ).filter((item) => !item.adminOnly || isAdmin);

  return (
    <aside
      className={cn(
        'fixed left-0 top-0 z-40 flex h-screen flex-col bg-sidebar text-sidebar-foreground transition-all duration-300',
        sidebarCollapsed ? 'w-[72px]' : 'w-64'
      )}
    >
      <div className="flex h-16 items-center justify-between border-b border-white/10 px-4">
        {!sidebarCollapsed && (
          <div className="flex items-center gap-2">
            <TenantLogo
              name={tenant?.name}
              logoUrl={tenant?.logo_url}
              slug={tenant?.slug}
            />
            <div className="truncate">
              <p className="text-sm font-semibold truncate">{tenant?.name || 'CRM Nexus'}</p>
            </div>
          </div>
        )}
        {sidebarCollapsed && (
          <TenantLogo
            className="mx-auto"
            name={tenant?.name}
            logoUrl={tenant?.logo_url}
            slug={tenant?.slug}
          />
        )}
        <Button variant="ghost" size="icon" onClick={toggleSidebar} className="text-sidebar-foreground hover:bg-sidebar-accent">
          {sidebarCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </Button>
      </div>

      <nav className="flex-1 overflow-y-auto p-3 space-y-1">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => {
              const matchedExtra = item.matchPaths?.some((p) => location.pathname === p);
              const active = isActive || Boolean(matchedExtra);
              return cn(
                'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-all duration-200',
                active
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground'
              );
            }}
          >
            <item.icon className="h-5 w-5 shrink-0" />
            {!sidebarCollapsed && <span>{item.label}</span>}
          </NavLink>
        ))}
      </nav>

      <div className="border-t border-white/10 p-3 space-y-1">
        <CompanySelector collapsed={sidebarCollapsed} dropUp />

        {!sidebarCollapsed && user && (
          <div className="flex items-center gap-3 rounded-lg px-3 py-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/20 text-xs font-semibold">
              {user.name.charAt(0).toUpperCase()}
            </div>
            <div className="flex-1 truncate">
              <p className="text-sm font-medium truncate">{user.name}</p>
              <p className="text-xs text-sidebar-foreground/50 truncate">{user.role}</p>
            </div>
          </div>
        )}

        <Button
          variant="ghost"
          size={sidebarCollapsed ? 'icon' : 'default'}
          onClick={toggleTheme}
          className="w-full justify-start text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
        >
          {theme === 'light' ? <Moon className="h-5 w-5" /> : <Sun className="h-5 w-5" />}
          {!sidebarCollapsed && <span>{theme === 'light' ? 'Modo Escuro' : 'Modo Claro'}</span>}
        </Button>
        <Button
          variant="ghost"
          size={sidebarCollapsed ? 'icon' : 'default'}
          onClick={logout}
          className="w-full justify-start text-sidebar-foreground/70 hover:bg-destructive/20 hover:text-destructive"
        >
          <LogOut className="h-5 w-5" />
          {!sidebarCollapsed && <span>Sair</span>}
        </Button>
      </div>
    </aside>
  );
}
