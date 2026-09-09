import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  UserPlus,
  UsersRound,
  Wifi,
  WifiOff,
  Pencil,
  Trash2,
  X,
  Check,
  Loader2,
  Plus,
  QrCode,
  Smartphone,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { useAuthStore, type UserRole } from '@/stores/auth.store';

interface WhatsAppInstance {
  id: string;
  name: string;
  instance_name: string;
  phone_number?: string;
  status: string;
  integration_type?: string;
}

interface Employee {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: UserRole;
  is_active: boolean;
  instance_ids: string[];
  workspace_ids: string[];
  cobranca_company_ids?: string[];
  created_at: string;
}

interface CobrancaCompanyOption {
  id: string;
  label: string;
  cities?: string[];
}

const COBRANCA_COMPANY_OPTIONS: CobrancaCompanyOption[] = [
  { id: 'empresa1', label: 'NOVIX CRED', cities: ['Patrocínio', 'Itirapuã', 'Claraval', 'Ribeirão Corrente', 'Cristais Paulista', 'Franca'] },
  { id: 'empresa2', label: 'LITORAL CRED', cities: ['Praia Grande', 'São Vicente', 'Santos', 'Guarujá', 'Cubatão', 'Mongaguá', 'Itanhaém', 'Peruíbe'] },
  { id: 'empresa3', label: 'MOGIANA CRED' },
  { id: 'empresa4', label: 'IMPERATRIZ CRED' },
  { id: 'empresa5', label: 'UNAICRED' },
  { id: 'empresa6', label: 'MOGIANA' },
];

interface AssignableWorkspace {
  id: string;
  name: string;
  slug: string;
  workspace_type: string;
}

const ROLE_LABELS: Record<string, string> = {
  admin: 'Administrador',
  attendant: 'Atendente',
  manager: 'Gerente',
  financial: 'Financeiro',
  marketing: 'Marketing',
};

const DEFAULT_FORM = {
  name: '',
  email: '',
  password: '',
  phone: '',
  role: 'attendant' as UserRole,
  instance_ids: [] as string[],
  workspace_ids: [] as string[],
  cobranca_company_ids: [] as string[],
  is_active: true,
};

export function AssignmentsPage() {
  const queryClient = useQueryClient();
  const currentUserId = useAuthStore((s) => s.user?.id);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(DEFAULT_FORM);
  const [deletePrompt, setDeletePrompt] = useState<Employee | null>(null);

  const [showInstanceForm, setShowInstanceForm] = useState(false);
  const [instanceName, setInstanceName] = useState('');
  const [instanceSlug, setInstanceSlug] = useState('');
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [reconnectPrompt, setReconnectPrompt] = useState<WhatsAppInstance | null>(null);

  const { data: employees, isLoading } = useQuery({
    queryKey: ['employees'],
    queryFn: () => api.get('/users').then((r) => r.data.data as Employee[]),
  });

  const { data: assignableWorkspaces } = useQuery({
    queryKey: ['assignable-workspaces'],
    queryFn: () =>
      api.get('/users/assignable-workspaces').then((r) => r.data.data as AssignableWorkspace[]),
  });

  const { data: instances, isLoading: loadingInstances } = useQuery({
    queryKey: ['whatsapp-instances'],
    queryFn: () => api.get('/whatsapp/instances').then((r) => r.data.data as WhatsAppInstance[]),
  });

  const workspaceMap = useMemo(() => {
    const map = new Map<string, AssignableWorkspace>();
    for (const w of assignableWorkspaces || []) map.set(w.id, w);
    return map;
  }, [assignableWorkspaces]);

  const instanceMap = useMemo(() => {
    const map = new Map<string, WhatsAppInstance>();
    for (const inst of instances || []) map.set(inst.id, inst);
    return map;
  }, [instances]);

  const resetForm = () => {
    setForm(DEFAULT_FORM);
    setEditingId(null);
    setShowForm(false);
  };

  const openCreate = () => {
    const defaultWorkspaces = (assignableWorkspaces || []).map((w) => w.id);
    setForm({ ...DEFAULT_FORM, workspace_ids: defaultWorkspaces });
    setEditingId(null);
    setShowForm(true);
  };

  const openEdit = (employee: Employee) => {
    setEditingId(employee.id);
    setForm({
      name: employee.name,
      email: employee.email,
      password: '',
      phone: employee.phone || '',
      role: employee.role,
      instance_ids: employee.instance_ids || [],
      workspace_ids: employee.workspace_ids?.length
        ? employee.workspace_ids
        : (assignableWorkspaces || []).map((w) => w.id),
      cobranca_company_ids: employee.cobranca_company_ids || [],
      is_active: employee.is_active,
    });
    setShowForm(true);
  };

  // Ao abrir "Novo", pré-seleciona todos os workspaces quando a lista carregar
  useEffect(() => {
    if (!showForm || editingId || !assignableWorkspaces?.length) return;
    setForm((prev) => {
      if (prev.workspace_ids.length) return prev;
      return { ...prev, workspace_ids: assignableWorkspaces.map((w) => w.id) };
    });
  }, [showForm, editingId, assignableWorkspaces]);

  const openInstanceForm = () => {
    setInstanceName('');
    setInstanceSlug('');
    setShowInstanceForm(true);
  };

  const createMutation = useMutation({
    mutationFn: () =>
      api.post('/users', {
        name: form.name,
        email: form.email,
        password: form.password,
        phone: form.phone || undefined,
        role: form.role,
        instance_ids: form.instance_ids,
        workspace_ids: form.workspace_ids,
        cobranca_company_ids: form.cobranca_company_ids,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['employees'] });
      toast.success('Funcionário criado! Já pode fazer login com e-mail e senha.');
      resetForm();
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao criar funcionário'),
  });

  const updateMutation = useMutation({
    mutationFn: () =>
      api.patch(`/users/${editingId}`, {
        name: form.name,
        phone: form.phone || null,
        role: form.role,
        is_active: form.is_active,
        instance_ids: form.instance_ids,
        workspace_ids: form.workspace_ids,
        cobranca_company_ids: form.cobranca_company_ids,
        ...(form.password ? { password: form.password } : {}),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['employees'] });
      toast.success('Funcionário atualizado!');
      resetForm();
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao atualizar funcionário'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/users/${id}`),
    onSuccess: (_res, id) => {
      queryClient.invalidateQueries({ queryKey: ['employees'] });
      setDeletePrompt(null);
      if (editingId === id) resetForm();
      toast.success('Funcionário excluído!');
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao excluir funcionário'),
  });

  const createInstanceMutation = useMutation({
    mutationFn: (data: { name: string; instance_name: string }) =>
      api.post('/whatsapp/instances', data),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
      setShowInstanceForm(false);
      setInstanceName('');
      setInstanceSlug('');
      if (res.data.data?.qr_code) setQrCode(res.data.data.qr_code);
      toast.success('Conexão criada! Escaneie o QR Code.');
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao criar conexão'),
  });

  const refreshQrMutation = useMutation({
    mutationFn: (id: string) => api.get(`/whatsapp/instances/${id}/qrcode`),
    onSuccess: (res) => {
      setReconnectPrompt(null);
      if (res.data.data?.qr_code) {
        setQrCode(res.data.data.qr_code);
        toast.success('QR Code gerado! Escaneie no celular.');
      } else {
        toast.error('Não foi possível obter o QR Code. Tente novamente.');
      }
      queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
    },
    onError: (err: { response?: { data?: { error?: string } } }) => {
      setReconnectPrompt(null);
      toast.error(err.response?.data?.error || 'Erro ao gerar QR Code');
    },
  });

  const toggleInstance = (instanceId: string) => {
    setForm((prev) => {
      const has = prev.instance_ids.includes(instanceId);
      return {
        ...prev,
        instance_ids: has
          ? prev.instance_ids.filter((id) => id !== instanceId)
          : [...prev.instance_ids, instanceId],
      };
    });
  };

  const toggleWorkspace = (workspaceId: string) => {
    setForm((prev) => {
      const has = prev.workspace_ids.includes(workspaceId);
      return {
        ...prev,
        workspace_ids: has
          ? prev.workspace_ids.filter((id) => id !== workspaceId)
          : [...prev.workspace_ids, workspaceId],
      };
    });
  };

  const toggleCobrancaCompany = (companyId: string) => {
    setForm((prev) => {
      const has = prev.cobranca_company_ids.includes(companyId);
      return {
        ...prev,
        cobranca_company_ids: has
          ? prev.cobranca_company_ids.filter((id) => id !== companyId)
          : [...prev.cobranca_company_ids, companyId],
      };
    });
  };

  const hasSetorWorkspace = useMemo(() => {
    return (assignableWorkspaces || []).some(
      (ws) =>
        form.workspace_ids.includes(ws.id) &&
        (ws.slug === 'setor-cobranca' || ws.workspace_type === 'cobranca_setor')
    );
  }, [assignableWorkspaces, form.workspace_ids]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.email.trim()) {
      toast.error('Nome e e-mail são obrigatórios');
      return;
    }
    if (!editingId && form.password.length < 8) {
      toast.error('Senha deve ter no mínimo 8 caracteres');
      return;
    }
    if (editingId && form.password && form.password.length < 8) {
      toast.error('Nova senha deve ter no mínimo 8 caracteres');
      return;
    }
    if (!form.workspace_ids.length) {
      toast.error('Selecione ao menos um workspace (Nexus CRM, Nexus 2.0 e/ou Cobrança)');
      return;
    }
    if (editingId) updateMutation.mutate();
    else createMutation.mutate();
  };

  const saving = createMutation.isPending || updateMutation.isPending;
  const staff = employees || [];
  const isAdminRole = form.role === 'admin';
  const connectionList = instances || [];

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Atribuições</h1>
          <p className="text-muted-foreground">
            Crie logins, escolha o acesso (Nexus CRM / Nexus 2.0 / Cobrança) e atribua conexões
            WhatsApp
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={openInstanceForm}>
            <Plus className="h-4 w-4 mr-2" />
            Nova conexão
          </Button>
          <Button onClick={openCreate}>
            <UserPlus className="h-4 w-4 mr-2" />
            Novo funcionário
          </Button>
        </div>
      </div>

      {/* Conexões WhatsApp */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Conexões WhatsApp</h2>
            <p className="text-sm text-muted-foreground">
              Mesmo fluxo da aba WhatsApp: criar, escanear QR e reconectar
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={openInstanceForm}>
            <Smartphone className="h-4 w-4 mr-2" />
            Criar conexão
          </Button>
        </div>

        {loadingInstances ? (
          <Card>
            <CardContent className="p-6 text-center text-muted-foreground text-sm">
              Carregando conexões...
            </CardContent>
          </Card>
        ) : connectionList.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="flex flex-col items-center justify-center gap-3 p-8 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-muted">
                <Smartphone className="h-5 w-5 text-muted-foreground" />
              </div>
              <div>
                <p className="font-medium">Nenhuma conexão criada</p>
                <p className="text-sm text-muted-foreground mt-1">
                  Crie uma conexão e escaneie o QR Code no celular.
                </p>
              </div>
              <Button onClick={openInstanceForm}>
                <Plus className="h-4 w-4 mr-2" />
                Nova conexão
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {connectionList.map((inst) => {
              const connected = inst.status === 'connected';
              return (
                <Card key={inst.id}>
                  <CardContent className="p-4 flex items-start gap-3">
                    <div
                      className={cn(
                        'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full',
                        connected ? 'bg-emerald-500/15' : 'bg-muted'
                      )}
                    >
                      {connected ? (
                        <Wifi className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <WifiOff className="h-4 w-4 text-muted-foreground" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium truncate">{inst.name}</p>
                      <p className="text-xs text-muted-foreground truncate">
                        {inst.phone_number || inst.instance_name}
                        {inst.integration_type === 'whatsapp-cloud' ? ' · Cloud' : ''}
                      </p>
                      <p
                        className={cn(
                          'mt-1 text-xs font-medium',
                          connected ? 'text-emerald-600' : 'text-amber-600'
                        )}
                      >
                        {connected ? 'Conectado' : 'Desconectado'}
                      </p>
                    </div>
                    {!connected && inst.integration_type !== 'whatsapp-cloud' && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="shrink-0"
                        onClick={() => setReconnectPrompt(inst)}
                        title="Gerar QR Code"
                      >
                        <QrCode className="h-4 w-4" />
                      </Button>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {/* Formulário funcionário */}
      {showForm && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <CardTitle className="text-lg">
                  {editingId ? 'Editar funcionário' : 'Novo funcionário'}
                </CardTitle>
                <CardDescription>
                  O funcionário poderá fazer login com e-mail e senha. Defina cargo, workspaces
                  (Nexus CRM / Nexus 2.0 / Cobrança) e conexões WhatsApp.
                </CardDescription>
              </div>
              <Button variant="ghost" size="icon" onClick={resetForm}>
                <X className="h-4 w-4" />
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Nome</Label>
                  <Input
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    required
                    placeholder="Nome do funcionário"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>E-mail (login)</Label>
                  <Input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                    required
                    disabled={Boolean(editingId)}
                    placeholder="funcionario@empresa.com"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>{editingId ? 'Nova senha (opcional)' : 'Senha'}</Label>
                  <Input
                    type="password"
                    value={form.password}
                    onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                    required={!editingId}
                    placeholder="Mínimo 8 caracteres"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Telefone</Label>
                  <Input
                    value={form.phone}
                    onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                    placeholder="Opcional"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Cargo</Label>
                  <select
                    value={form.role}
                    onChange={(e) => setForm((f) => ({ ...f, role: e.target.value as UserRole }))}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  >
                    {Object.entries(ROLE_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                {editingId && (
                  <div className="space-y-1.5">
                    <Label>Status</Label>
                    <select
                      value={form.is_active ? 'active' : 'inactive'}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, is_active: e.target.value === 'active' }))
                      }
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    >
                      <option value="active">Ativo</option>
                      <option value="inactive">Desativado</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <Label>Acesso aos workspaces</Label>
                <p className="text-xs text-muted-foreground">
                  Escolha Nexus CRM, Nexus 2.0 e/ou o workspace Cobrança (setor).
                </p>
                {!assignableWorkspaces?.length ? (
                  <p className="text-sm text-muted-foreground rounded-lg border border-dashed p-3">
                    Carregando workspaces…
                  </p>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {assignableWorkspaces.map((ws) => {
                      const selected = form.workspace_ids.includes(ws.id);
                      const isSetor =
                        ws.slug === 'setor-cobranca' || ws.workspace_type === 'cobranca_setor';
                      const isCobranca =
                        isSetor ||
                        ws.slug === 'nexus-2-0' ||
                        ws.workspace_type === 'cobranca';
                      return (
                        <button
                          key={ws.id}
                          type="button"
                          onClick={() => toggleWorkspace(ws.id)}
                          className={cn(
                            'flex items-start gap-3 rounded-lg border p-3 text-left transition-colors',
                            selected
                              ? 'border-primary bg-primary/5'
                              : 'border-border hover:bg-muted/50'
                          )}
                        >
                          <span
                            className={cn(
                              'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border',
                              selected
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-muted-foreground/40'
                            )}
                          >
                            {selected && <Check className="h-3.5 w-3.5" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium">{ws.name}</span>
                            <span className="mt-0.5 block text-xs text-muted-foreground">
                              {isSetor
                                ? 'Setor Cobrança — vencidos / vence hoje'
                                : isCobranca
                                  ? 'Cobranças / empréstimos (Nexus 2.0)'
                                  : 'Atendimento / CRM'}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {hasSetorWorkspace && (
                <div className="space-y-2">
                  <Label>Empresas do setor Cobrança</Label>
                  <p className="text-xs text-muted-foreground">
                    O login só vê clientes das empresas marcadas, separados por cidade (rotas).
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {COBRANCA_COMPANY_OPTIONS.map((co) => {
                      const selected = form.cobranca_company_ids.includes(co.id);
                      return (
                        <button
                          key={co.id}
                          type="button"
                          onClick={() => toggleCobrancaCompany(co.id)}
                          className={cn(
                            'flex items-start gap-3 rounded-lg border p-3 text-left transition-colors',
                            selected
                              ? 'border-emerald-500 bg-emerald-500/5'
                              : 'border-border hover:bg-muted/50'
                          )}
                        >
                          <span
                            className={cn(
                              'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border',
                              selected
                                ? 'border-emerald-500 bg-emerald-500 text-white'
                                : 'border-muted-foreground/40'
                            )}
                          >
                            {selected && <Check className="h-3.5 w-3.5" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium">{co.label}</span>
                            {co.cities?.length ? (
                              <span className="mt-0.5 block text-xs text-muted-foreground">
                                {co.cities.join(' · ')}
                              </span>
                            ) : (
                              <span className="mt-0.5 block text-xs text-muted-foreground">
                                Sem rotas de cidade definidas
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label>Conexões WhatsApp atribuídas</Label>
                  {!isAdminRole && (
                    <Button type="button" size="sm" variant="ghost" onClick={openInstanceForm}>
                      <Plus className="h-3.5 w-3.5 mr-1" />
                      Nova conexão
                    </Button>
                  )}
                </div>
                {isAdminRole ? (
                  <p className="text-sm text-muted-foreground rounded-lg border border-dashed p-3">
                    Administradores têm acesso automático a <strong>todas</strong> as conexões.
                    Não é necessário atribuir individualmente.
                  </p>
                ) : !instances?.length ? (
                  <div className="rounded-lg border border-dashed p-4 text-center space-y-2">
                    <p className="text-sm text-muted-foreground">
                      Nenhuma conexão criada ainda.
                    </p>
                    <Button type="button" size="sm" onClick={openInstanceForm}>
                      <Plus className="h-4 w-4 mr-1" />
                      Criar conexão
                    </Button>
                  </div>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {instances.map((inst) => {
                      const selected = form.instance_ids.includes(inst.id);
                      return (
                        <button
                          key={inst.id}
                          type="button"
                          onClick={() => toggleInstance(inst.id)}
                          className={cn(
                            'flex items-start gap-3 rounded-lg border p-3 text-left transition-colors',
                            selected
                              ? 'border-primary bg-primary/5'
                              : 'border-border hover:bg-muted/50'
                          )}
                        >
                          <span
                            className={cn(
                              'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border',
                              selected
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-muted-foreground/40'
                            )}
                          >
                            {selected && <Check className="h-3.5 w-3.5" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5 text-sm font-medium">
                              {inst.status === 'connected' ? (
                                <Wifi className="h-3.5 w-3.5 text-emerald-500" />
                              ) : (
                                <WifiOff className="h-3.5 w-3.5 text-muted-foreground" />
                              )}
                              <span className="truncate">{inst.name}</span>
                            </span>
                            <span className="mt-0.5 block text-xs text-muted-foreground truncate">
                              {inst.phone_number || inst.instance_name}
                              {inst.integration_type === 'whatsapp-cloud' ? ' · Cloud' : ''}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex gap-2 justify-end">
                <Button type="button" variant="outline" onClick={resetForm}>
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Salvando...
                    </>
                  ) : editingId ? (
                    'Salvar alterações'
                  ) : (
                    'Criar funcionário'
                  )}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Funcionários */}
      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold">Funcionários</h2>
          <p className="text-sm text-muted-foreground">
            Logins e quais conexões cada pessoa pode usar
          </p>
        </div>

        {isLoading ? (
          <Card>
            <CardContent className="p-8 text-center text-muted-foreground">
              Carregando funcionários...
            </CardContent>
          </Card>
        ) : staff.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="flex flex-col items-center justify-center gap-3 p-10 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                <UsersRound className="h-6 w-6 text-muted-foreground" />
              </div>
              <div>
                <p className="font-medium">Nenhum funcionário cadastrado</p>
                <p className="text-sm text-muted-foreground mt-1">
                  Crie um login (e-mail/senha), escolha Nexus CRM, Nexus 2.0 e/ou Cobrança, e atribua conexões.
                </p>
              </div>
              <Button onClick={openCreate}>
                <UserPlus className="h-4 w-4 mr-2" />
                Novo funcionário
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {staff.map((employee) => (
              <Card key={employee.id} className={!employee.is_active ? 'opacity-70' : undefined}>
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <CardTitle className="text-base truncate">{employee.name}</CardTitle>
                      <CardDescription className="truncate">{employee.email}</CardDescription>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => openEdit(employee)}
                        title="Editar"
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      {employee.id !== currentUserId && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-destructive hover:text-destructive"
                          onClick={() => setDeletePrompt(employee)}
                          title="Excluir"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full bg-muted px-2.5 py-1">
                      {ROLE_LABELS[employee.role] || employee.role}
                    </span>
                    <span
                      className={cn(
                        'rounded-full px-2.5 py-1',
                        employee.is_active
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                          : 'bg-destructive/10 text-destructive'
                      )}
                    >
                      {employee.is_active ? 'Ativo' : 'Desativado'}
                    </span>
                    {(employee.workspace_ids || []).map((wid) => {
                      const ws = workspaceMap.get(wid);
                      return (
                        <span
                          key={wid}
                          className="rounded-full bg-sky-500/10 px-2.5 py-1 text-sky-700 dark:text-sky-300"
                        >
                          {ws?.name || 'Workspace'}
                        </span>
                      );
                    })}
                  </div>
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1.5">
                      {employee.role === 'admin'
                        ? 'Conexões'
                        : `Conexões (${employee.instance_ids?.length || 0})`}
                    </p>
                    {employee.role === 'admin' ? (
                      <p className="text-xs text-muted-foreground">Acesso a todas as conexões</p>
                    ) : !employee.instance_ids?.length ? (
                      <p className="text-xs text-muted-foreground">Nenhuma conexão atribuída</p>
                    ) : (
                      <ul className="space-y-1">
                        {employee.instance_ids.map((id) => {
                          const inst = instanceMap.get(id);
                          return (
                            <li
                              key={id}
                              className="flex items-center gap-2 text-sm truncate"
                            >
                              {inst?.status === 'connected' ? (
                                <Wifi className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                              ) : (
                                <WifiOff className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                              )}
                              <span className="truncate">{inst?.name || id}</span>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Modal — nova conexão */}
      {showInstanceForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-lg bg-background border p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-medium">Nova conexão WhatsApp</h3>
              <button
                type="button"
                onClick={() => setShowInstanceForm(false)}
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!instanceName.trim() || !instanceSlug.trim()) {
                  toast.error('Preencha nome e identificador');
                  return;
                }
                createInstanceMutation.mutate({
                  name: instanceName.trim(),
                  instance_name: instanceSlug.trim(),
                });
              }}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <Label>Nome da conexão</Label>
                <Input
                  value={instanceName}
                  onChange={(e) => setInstanceName(e.target.value)}
                  required
                  placeholder="Atendimento Principal"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Identificador</Label>
                <Input
                  value={instanceSlug}
                  onChange={(e) =>
                    setInstanceSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))
                  }
                  required
                  placeholder="atendimento-1"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setShowInstanceForm(false)}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  className="flex-1"
                  disabled={createInstanceMutation.isPending}
                >
                  {createInstanceMutation.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Criando...
                    </>
                  ) : (
                    'Criar'
                  )}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal — confirmar exclusão */}
      {deletePrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-lg bg-background border p-6 shadow-xl">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-medium">Excluir funcionário</h3>
                <p className="mt-2 text-sm text-muted-foreground">
                  Remover o acesso de{' '}
                  <span className="font-medium text-foreground">{deletePrompt.name}</span> (
                  {deletePrompt.email})? Esta ação não pode ser desfeita.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeletePrompt(null)}
                className="shrink-0 text-muted-foreground hover:text-foreground"
                disabled={deleteMutation.isPending}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                onClick={() => setDeletePrompt(null)}
                disabled={deleteMutation.isPending}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="destructive"
                className="flex-1"
                disabled={deleteMutation.isPending}
                onClick={() => {
                  if (!deletePrompt || deleteMutation.isPending) return;
                  deleteMutation.mutate(deletePrompt.id);
                }}
              >
                {deleteMutation.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Excluindo...
                  </>
                ) : (
                  'Excluir'
                )}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Modal — confirmar QR */}
      {reconnectPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-lg bg-background border p-6 shadow-xl">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-medium">Reconectar WhatsApp</h3>
                <p className="mt-2 text-sm text-muted-foreground">
                  A conexão <span className="font-medium text-foreground">{reconnectPrompt.name}</span>{' '}
                  está desconectada. Deseja gerar um novo QR Code?
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReconnectPrompt(null)}
                className="shrink-0 text-muted-foreground hover:text-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                onClick={() => setReconnectPrompt(null)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                className="flex-1"
                disabled={refreshQrMutation.isPending}
                onClick={() => {
                  if (!reconnectPrompt || refreshQrMutation.isPending) return;
                  refreshQrMutation.mutate(reconnectPrompt.id);
                }}
              >
                {refreshQrMutation.isPending ? 'Gerando...' : 'Gerar QR Code'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Modal — QR Code */}
      {qrCode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-lg bg-background border p-6 text-center shadow-xl">
            <h3 className="mb-2 text-lg font-medium">Conectar WhatsApp</h3>
            <p className="mb-4 text-sm text-muted-foreground">
              Abra o WhatsApp no celular → Dispositivos conectados → Conectar dispositivo
            </p>
            <img
              src={qrCode.startsWith('data:') ? qrCode : `data:image/png;base64,${qrCode}`}
              alt="QR Code"
              className="mx-auto mb-4 h-64 w-64"
            />
            <Button onClick={() => setQrCode(null)}>Fechar</Button>
          </div>
        </div>
      )}
    </div>
  );
}
