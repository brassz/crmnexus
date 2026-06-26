import { Outlet } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { useThemeStore } from '@/stores/auth.store';
import { cn } from '@/lib/utils';

export function AppLayout() {
  const { sidebarCollapsed } = useThemeStore();

  return (
    <div className="min-h-screen bg-background">
      <Sidebar />
      <main
        className={cn(
          'min-h-screen transition-all duration-300',
          sidebarCollapsed ? 'ml-[72px]' : 'ml-64'
        )}
      >
        <div className="p-6">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
