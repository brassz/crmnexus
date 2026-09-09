import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  Download,
  ImageIcon,
  Link2,
  Pencil,
  Plus,
  Receipt,
  Trash2,
  Unlink,
  Eye,
  Upload,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth.store';
import { BANNER_ASPECT_CLASS, BANNER_DIMENSIONS_LABEL, validateBannerImage } from '@/lib/branding';
import { cn, formatPhone } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface TenantBranding {
  name: string;
  logo_url: string | null;
  dashboard_banner_url: string | null;
  dashboard_banner_url_light: string | null;
}

interface WhatsAppInstance {
  id: string;
  name: string;
  instance_name: string;
  status: string;
  phone_number?: string;
  integration_type?: string;
  admin_only?: boolean;
  settings?: {
    datacrazy_instance_id?: string;
  };
}

interface DatacrazyRemoteInstance {
  id: string;
  name?: string;
  status?: string;
  provider?: string;
  isActive?: boolean;
  config?: {
    phoneNumber?: string;
    phoneNumberId?: string;
  };
}

interface InfoAssistantSettings {
  enabled: boolean;
  instance_id: string | null;
  allowed_phones: string[];
  digest_hour: number;
}

interface SetorCobrancaSettings {
  due_today_release_hour: number;
  whatsapp_instance_id: string | null;
  auto_dispatch_enabled: boolean;
  last_auto_dispatch_date: string | null;
}

type SettingsTab = 'geral' | 'assistente' | 'downloads' | 'cobranca';

const DESKTOP_SETUP_URL = '/downloads/CRM-Nexus-Setup.exe';
const DESKTOP_SETUP_VERSION = '1.0.3';

function digitsOnlyPhone(value: string) {
  return value.replace(/\D/g, '');
}

function BrandingUploadCard({
  title,
  description,
  previewUrl,
  aspectClass,
  emptyLabel,
  onUpload,
  onRemove,
  uploading,
  removing,
  disabled,
  dimensionHint,
  validateFile,
}: {
  title: string;
  description: string;
  previewUrl: string | null;
  aspectClass: string;
  emptyLabel: string;
  onUpload: (file: File) => void;
  onRemove: () => void;
  uploading: boolean;
  removing: boolean;
  disabled: boolean;
  dimensionHint?: string;
  validateFile?: (file: File) => Promise<string | null>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div
          className={`relative overflow-hidden rounded-xl border border-dashed bg-muted/40 ${aspectClass}`}
        >
          {previewUrl ? (
            <img src={previewUrl} alt={title} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-muted-foreground">
              <ImageIcon className="h-10 w-10 opacity-50" />
              <p className="text-sm">{emptyLabel}</p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            disabled={disabled || uploading}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              if (validateFile) {
                const error = await validateFile(file);
                if (error) {
                  toast.error(error);
                  return;
                }
              }
              onUpload(file);
            }}
          />
          <Button
            type="button"
            variant="outline"
            disabled={disabled || uploading}
            onClick={() => inputRef.current?.click()}
          >
            <Upload className="mr-2 h-4 w-4" />
            {uploading ? 'Enviando...' : 'Anexar imagem'}
          </Button>
          {previewUrl && (
            <Button
              type="button"
              variant="ghost"
              className="text-destructive hover:text-destructive"
              disabled={disabled || removing}
              onClick={onRemove}
            >
              <Trash2 className="mr-2 h-4 w-4" />
              {removing ? 'Removendo...' : 'Remover'}
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          PNG, JPG, WEBP ou GIF · máximo 5 MB
          {dimensionHint ? ` · ${dimensionHint}` : ''}
        </p>
      </CardContent>
    </Card>
  );
}

function channelLabel(inst: WhatsAppInstance) {
  if (inst.integration_type === 'datacrazy') return 'Datacrazy';
  if (inst.integration_type === 'whatsapp-cloud') return 'Cloud API';
  return 'WhatsApp';
}

export function SettingsPage() {
  const queryClient = useQueryClient();
  const { user, tenant, updateTenant, isSetorCobrancaWorkspace } = useAuthStore();
  const isAdmin = user?.role === 'admin';
  const isSetor = isSetorCobrancaWorkspace();
  const canUseDatacrazy =
    isAdmin &&
    (tenant?.slug === 'nexus' ||
      tenant?.slug === 'nexus-2-0' ||
      tenant?.slug === 'setor-cobranca');
  const [tab, setTab] = useState<SettingsTab>(isSetor ? 'cobranca' : 'geral');
  const [logoVersion, setLogoVersion] = useState(0);
  const [bannerDarkVersion, setBannerDarkVersion] = useState(0);
  const [bannerLightVersion, setBannerLightVersion] = useState(0);
  const [datacrazySearch, setDatacrazySearch] = useState('');
  const [datacrazySearchDebounced, setDatacrazySearchDebounced] = useState('');
  const [renameTarget, setRenameTarget] = useState<WhatsAppInstance | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [templatesTarget, setTemplatesTarget] = useState<WhatsAppInstance | null>(null);
  const [assistantEnabled, setAssistantEnabled] = useState(true);
  const [assistantInstanceId, setAssistantInstanceId] = useState('');
  const [assistantPhones, setAssistantPhones] = useState<string[]>([]);
  const [assistantDigestHour, setAssistantDigestHour] = useState(8);
  const [newPhone, setNewPhone] = useState('');
  const [assistantLoaded, setAssistantLoaded] = useState(false);
  const [setorReleaseHour, setSetorReleaseHour] = useState(18);
  const [setorInstanceId, setSetorInstanceId] = useState('');
  const [setorAutoDispatch, setSetorAutoDispatch] = useState(true);
  const [setorLoaded, setSetorLoaded] = useState(false);

  const { data: branding, isLoading } = useQuery({
    queryKey: ['settings-branding'],
    queryFn: () => api.get('/settings/branding').then((r) => r.data.data as TenantBranding),
  });

  const { data: instances, isLoading: loadingInstances } = useQuery({
    queryKey: ['whatsapp-instances'],
    queryFn: () => api.get('/whatsapp/instances').then((r) => r.data.data as WhatsAppInstance[]),
    enabled: isAdmin,
  });

  const { data: instanceTemplates, isFetching: loadingTemplates } = useQuery({
    queryKey: ['whatsapp-instance-templates', templatesTarget?.id],
    queryFn: () =>
      api
        .get('/whatsapp/templates', {
          params: { instance_id: templatesTarget?.id, all: '0' },
        })
        .then(
          (r) =>
            r.data.data as Array<{
              name: string;
              language: string;
              status?: string;
              category?: string;
              preview?: string;
            }>
        ),
    enabled: Boolean(templatesTarget?.id),
  });

  const confirmRemoveInstance = (inst: WhatsAppInstance, kind: 'unlink' | 'delete') => {
    const extra =
      inst.integration_type === 'datacrazy'
        ? ' A Datacrazy permanece na conta; só sai deste workspace. Conversas locais serão apagadas.'
        : inst.integration_type === 'whatsapp-cloud'
          ? ' A Cloud API sai deste workspace. Conversas locais serão apagadas.'
          : ' Conversas e mensagens locais desta conexão serão apagadas.';
    const title = kind === 'unlink' ? 'Deslinkar' : 'Excluir';
    if (window.confirm(`${title} a conexão "${inst.name}"?${extra}`)) {
      deleteInstanceMutation.mutate(inst.id);
    }
  };

  const { data: infoAssistant, isLoading: loadingAssistant } = useQuery({
    queryKey: ['settings-info-assistant'],
    queryFn: () =>
      api.get('/settings/info-assistant').then((r) => r.data.data as InfoAssistantSettings),
    enabled: isAdmin,
  });

  const { data: setorSettings, isLoading: loadingSetor } = useQuery({
    queryKey: ['settings-setor-cobranca'],
    queryFn: () =>
      api.get('/settings/setor-cobranca').then((r) => r.data.data as SetorCobrancaSettings),
    enabled: isAdmin && isSetor,
  });

  useEffect(() => {
    setAssistantLoaded(false);
    setSetorLoaded(false);
  }, [tenant?.id]);

  useEffect(() => {
    if (!infoAssistant || assistantLoaded) return;
    setAssistantEnabled(infoAssistant.enabled !== false);
    setAssistantInstanceId(infoAssistant.instance_id || '');
    setAssistantPhones(infoAssistant.allowed_phones || []);
    setAssistantDigestHour(
      typeof infoAssistant.digest_hour === 'number' ? infoAssistant.digest_hour : 8
    );
    setAssistantLoaded(true);
  }, [infoAssistant, assistantLoaded]);

  useEffect(() => {
    if (!setorSettings || setorLoaded) return;
    setSetorReleaseHour(setorSettings.due_today_release_hour ?? 18);
    setSetorInstanceId(setorSettings.whatsapp_instance_id || '');
    setSetorAutoDispatch(setorSettings.auto_dispatch_enabled !== false);
    setSetorLoaded(true);
  }, [setorSettings, setorLoaded]);

  const { data: datacrazyRemoteInstances, isFetching: isFetchingDatacrazy } = useQuery({
    queryKey: ['datacrazy-remote-instances', datacrazySearchDebounced],
    queryFn: () =>
      api
        .get('/whatsapp/datacrazy/instances', {
          params: datacrazySearchDebounced ? { search: datacrazySearchDebounced } : undefined,
        })
        .then((r) => r.data.data as DatacrazyRemoteInstance[]),
    enabled: canUseDatacrazy,
  });

  useEffect(() => {
    if (!canUseDatacrazy) return;
    const t = window.setTimeout(() => setDatacrazySearchDebounced(datacrazySearch.trim()), 300);
    return () => window.clearTimeout(t);
  }, [datacrazySearch, canUseDatacrazy]);

  const linkedDatacrazyIds = useMemo(() => {
    const set = new Set<string>();
    for (const inst of instances || []) {
      const id = inst.settings?.datacrazy_instance_id;
      if (typeof id === 'string' && id) set.add(id);
    }
    return set;
  }, [instances]);

  const localInstanceByDatacrazyId = useMemo(() => {
    const map = new Map<string, WhatsAppInstance>();
    for (const inst of instances || []) {
      const id = inst.settings?.datacrazy_instance_id;
      if (typeof id === 'string' && id) map.set(id, inst);
    }
    return map;
  }, [instances]);

  const syncTenant = (data: TenantBranding) => {
    updateTenant({
      logo_url: data.logo_url || undefined,
      dashboard_banner_url: data.dashboard_banner_url || undefined,
      dashboard_banner_url_light: data.dashboard_banner_url_light || undefined,
    });
    queryClient.setQueryData(['settings-branding'], data);
  };

  const uploadLogo = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append('file', file);
      const { data } = await api.post('/settings/branding/logo', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      return data.data as TenantBranding;
    },
    onSuccess: (data) => {
      syncTenant(data);
      setLogoVersion((v) => v + 1);
      toast.success('Logo atualizada');
    },
    onError: (err: { response?: { data?: { error?: string } } }) => {
      toast.error(err.response?.data?.error || 'Erro ao enviar logo');
    },
  });

  const uploadBannerDark = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append('file', file);
      const { data } = await api.post('/settings/branding/banner', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      return data.data as TenantBranding;
    },
    onSuccess: (data) => {
      syncTenant(data);
      setBannerDarkVersion((v) => v + 1);
      toast.success('Banner do modo escuro atualizado');
    },
    onError: (err: { response?: { data?: { error?: string } } }) => {
      toast.error(err.response?.data?.error || 'Erro ao enviar banner');
    },
  });

  const uploadBannerLight = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append('file', file);
      const { data } = await api.post('/settings/branding/banner-light', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      return data.data as TenantBranding;
    },
    onSuccess: (data) => {
      syncTenant(data);
      setBannerLightVersion((v) => v + 1);
      toast.success('Banner do modo claro atualizado');
    },
    onError: (err: { response?: { data?: { error?: string } } }) => {
      toast.error(err.response?.data?.error || 'Erro ao enviar banner');
    },
  });

  const removeLogo = useMutation({
    mutationFn: () => api.delete('/settings/branding/logo').then((r) => r.data.data as TenantBranding),
    onSuccess: (data) => {
      syncTenant(data);
      setLogoVersion((v) => v + 1);
      toast.success('Logo removida');
    },
    onError: () => toast.error('Erro ao remover logo'),
  });

  const removeBannerDark = useMutation({
    mutationFn: () => api.delete('/settings/branding/banner').then((r) => r.data.data as TenantBranding),
    onSuccess: (data) => {
      syncTenant(data);
      setBannerDarkVersion((v) => v + 1);
      toast.success('Banner do modo escuro removido');
    },
    onError: () => toast.error('Erro ao remover banner'),
  });

  const removeBannerLight = useMutation({
    mutationFn: () =>
      api.delete('/settings/branding/banner-light').then((r) => r.data.data as TenantBranding),
    onSuccess: (data) => {
      syncTenant(data);
      setBannerLightVersion((v) => v + 1);
      toast.success('Banner do modo claro removido');
    },
    onError: () => toast.error('Erro ao remover banner'),
  });

  const linkDatacrazyMutation = useMutation({
    mutationFn: (payload: { datacrazy_instance_id: string; name?: string }) =>
      api.post('/whatsapp/instances/link-datacrazy', payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
      toast.success('Conexão Datacrazy linkada');
    },
    onError: (err: { response?: { data?: { error?: string } } }) => {
      toast.error(err.response?.data?.error || 'Erro ao linkar Datacrazy');
    },
  });

  const deleteInstanceMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/whatsapp/instances/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
      queryClient.invalidateQueries({ queryKey: ['whatsapp-conversations'] });
      toast.success('Conexão excluída deste workspace');
    },
    onError: (err: { response?: { data?: { error?: string } } }) => {
      toast.error(err.response?.data?.error || 'Erro ao excluir conexão');
    },
  });

  const renameInstanceMutation = useMutation({
    mutationFn: (payload: { id: string; name: string }) =>
      api.patch(`/whatsapp/instances/${payload.id}`, { name: payload.name }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
      setRenameTarget(null);
      setRenameValue('');
      toast.success('Nome da conexão atualizado');
    },
    onError: (err: { response?: { data?: { error?: string } } }) => {
      toast.error(err.response?.data?.error || 'Erro ao renomear conexão');
    },
  });

  const saveAssistantMutation = useMutation({
    mutationFn: () =>
      api
        .put('/settings/info-assistant', {
          enabled: assistantEnabled,
          instance_id: assistantInstanceId || null,
          allowed_phones: assistantPhones,
          digest_hour: assistantDigestHour,
        })
        .then((r) => r.data.data as InfoAssistantSettings),
    onSuccess: (data) => {
      queryClient.setQueryData(['settings-info-assistant'], data);
      setAssistantEnabled(data.enabled !== false);
      setAssistantInstanceId(data.instance_id || '');
      setAssistantPhones(data.allowed_phones || []);
      setAssistantDigestHour(typeof data.digest_hour === 'number' ? data.digest_hour : 8);
      toast.success('Assistente de consultas atualizado');
    },
    onError: (err: { response?: { data?: { error?: string } } }) => {
      toast.error(err.response?.data?.error || 'Erro ao salvar assistente');
    },
  });

  const saveSetorMutation = useMutation({
    mutationFn: () =>
      api
        .put('/settings/setor-cobranca', {
          due_today_release_hour: setorReleaseHour,
          whatsapp_instance_id: setorInstanceId || null,
          auto_dispatch_enabled: setorAutoDispatch,
        })
        .then((r) => r.data.data as SetorCobrancaSettings),
    onSuccess: (data) => {
      queryClient.setQueryData(['settings-setor-cobranca'], data);
      queryClient.invalidateQueries({ queryKey: ['setor-cobranca-status'] });
      setSetorReleaseHour(data.due_today_release_hour ?? 18);
      setSetorInstanceId(data.whatsapp_instance_id || '');
      setSetorAutoDispatch(data.auto_dispatch_enabled !== false);
      toast.success('Configurações de Cobrança salvas');
    },
    onError: (err: { response?: { data?: { error?: string } } }) => {
      toast.error(err.response?.data?.error || 'Erro ao salvar Cobrança');
    },
  });

  const openRename = (inst: WhatsAppInstance) => {
    setRenameTarget(inst);
    setRenameValue(inst.name);
  };

  const addAssistantPhone = () => {
    const digits = digitsOnlyPhone(newPhone);
    if (digits.length < 10) {
      toast.error('Informe um telefone válido com DDD (ex: 54991643580)');
      return;
    }
    if (assistantPhones.some((p) => digitsOnlyPhone(p) === digits)) {
      toast.error('Este número já está na lista');
      return;
    }
    setAssistantPhones((prev) => [...prev, digits]);
    setNewPhone('');
  };

  const removeAssistantPhone = (phone: string) => {
    setAssistantPhones((prev) => prev.filter((p) => p !== phone));
  };

  const logoUrl = branding?.logo_url ? `${branding.logo_url}?v=${logoVersion}` : null;
  const bannerDarkUrl = branding?.dashboard_banner_url
    ? `${branding.dashboard_banner_url}?v=${bannerDarkVersion}`
    : null;
  const bannerLightUrl = branding?.dashboard_banner_url_light
    ? `${branding.dashboard_banner_url_light}?v=${bannerLightVersion}`
    : null;

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Configurações</h1>
        <p className="text-muted-foreground">
          Identidade visual, conexões e assistente de consultas de {tenant?.name || 'sua empresa'}
        </p>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-border pb-1">
        <button
          type="button"
          onClick={() => setTab('geral')}
          className={cn(
            'rounded-t-md px-4 py-2 text-sm font-medium transition-colors',
            tab === 'geral'
              ? 'border-b-2 border-primary text-foreground'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          Geral
        </button>
        <button
          type="button"
          onClick={() => setTab('assistente')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-t-md px-4 py-2 text-sm font-medium transition-colors',
            tab === 'assistente'
              ? 'border-b-2 border-primary text-foreground'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          <Bot className="h-4 w-4" />
          Assistente de consultas
        </button>
        <button
          type="button"
          onClick={() => setTab('downloads')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-t-md px-4 py-2 text-sm font-medium transition-colors',
            tab === 'downloads'
              ? 'border-b-2 border-primary text-foreground'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          <Download className="h-4 w-4" />
          Downloads
        </button>
        {isSetor && (
          <button
            type="button"
            onClick={() => setTab('cobranca')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-t-md px-4 py-2 text-sm font-medium transition-colors',
              tab === 'cobranca'
                ? 'border-b-2 border-primary text-foreground'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <Receipt className="h-4 w-4" />
            Cobrança
          </button>
        )}
      </div>

      {!isAdmin && (
        <Card className="border-amber-500/30 bg-amber-500/5">
          <CardContent className="p-4 text-sm text-muted-foreground">
            Apenas administradores podem alterar logo, banner, conexões e o assistente. Você pode
            visualizar as imagens atuais abaixo.
          </CardContent>
        </Card>
      )}

      {tab === 'cobranca' && isSetor && (
        <section className="space-y-4">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">Setor Cobrança</h2>
            <p className="text-sm text-muted-foreground">
              Horário de liberação da lista “vence hoje”, disparo automático e conexão WhatsApp de
              envio.
            </p>
          </div>
          {!isAdmin ? (
            <Card>
              <CardContent className="p-4 text-sm text-muted-foreground">
                Somente administradores podem configurar o setor.
              </CardContent>
            </Card>
          ) : loadingSetor ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : (
            <Card>
              <CardContent className="space-y-4 pt-6">
                <div className="space-y-2">
                  <Label htmlFor="setor-release-hour">Liberação “vence hoje” (hora BR)</Label>
                  <Input
                    id="setor-release-hour"
                    type="number"
                    min={0}
                    max={23}
                    value={setorReleaseHour}
                    onChange={(e) => setSetorReleaseHour(Number(e.target.value))}
                  />
                  <p className="text-xs text-muted-foreground">
                    Padrão 18h. Controla a lista na UI e o disparo automático.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="setor-instance">Conexão WhatsApp de envio</Label>
                  <select
                    id="setor-instance"
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                    value={setorInstanceId}
                    onChange={(e) => setSetorInstanceId(e.target.value)}
                  >
                    <option value="">Selecione…</option>
                    {(instances || []).map((inst) => (
                      <option key={inst.id} value={inst.id}>
                        {inst.name} ({inst.status})
                      </option>
                    ))}
                  </select>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={setorAutoDispatch}
                    onChange={(e) => setSetorAutoDispatch(e.target.checked)}
                  />
                  Disparo automático ao liberar a lista do dia
                </label>
                {setorSettings?.last_auto_dispatch_date && (
                  <p className="text-xs text-muted-foreground">
                    Último disparo automático: {setorSettings.last_auto_dispatch_date}
                  </p>
                )}
                <Button
                  onClick={() => saveSetorMutation.mutate()}
                  disabled={saveSetorMutation.isPending}
                >
                  {saveSetorMutation.isPending ? 'Salvando…' : 'Salvar Cobrança'}
                </Button>
              </CardContent>
            </Card>
          )}
        </section>
      )}

      {tab === 'assistente' && (
        <section className="space-y-4">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">Assistente de consultas</h2>
            <p className="text-sm text-muted-foreground">
              Escolha a conexão WhatsApp do bot e os números autorizados. O assistente consulta
              clientes e também executa ações (cobranças no Nexus 2.0, criar usuário e atribuir
              conexões), com confirmação de horário.
            </p>
          </div>

          {!isAdmin ? (
            <Card>
              <CardContent className="p-4 text-sm text-muted-foreground">
                Somente administradores podem configurar o assistente.
              </CardContent>
            </Card>
          ) : loadingAssistant ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Bot de consultas</CardTitle>
                <CardDescription>
                  Mensagens dos números liberados na conexão escolhida são entendidas pelo Ollama
                  e podem consultar clientes ou executar funções no CRM.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <label className="flex cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-border"
                    checked={assistantEnabled}
                    onChange={(e) => setAssistantEnabled(e.target.checked)}
                  />
                  <span className="text-sm font-medium">Assistente ativo</span>
                </label>

                <div className="space-y-2">
                  <Label htmlFor="assistant-instance">Conexão do bot</Label>
                  <select
                    id="assistant-instance"
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    value={assistantInstanceId}
                    onChange={(e) => setAssistantInstanceId(e.target.value)}
                    disabled={loadingInstances}
                  >
                    <option value="">Selecione uma conexão…</option>
                    {(instances || []).map((inst) => (
                      <option key={inst.id} value={inst.id}>
                        {inst.name}
                        {inst.phone_number ? ` (${formatPhone(inst.phone_number)})` : ''}
                        {inst.status !== 'connected' ? ` — ${inst.status}` : ''}
                      </option>
                    ))}
                  </select>
                  <p className="text-xs text-muted-foreground">
                    Só esta conexão responde às consultas do assistente e envia o aviso diário.
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="assistant-digest-hour">Horário do aviso diário (Brasília)</Label>
                  <select
                    id="assistant-digest-hour"
                    className="flex h-10 w-full max-w-xs rounded-md border border-input bg-background px-3 py-2 text-sm"
                    value={assistantDigestHour}
                    onChange={(e) => setAssistantDigestHour(Number(e.target.value))}
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, '0')}:00
                      </option>
                    ))}
                  </select>
                  <p className="text-xs text-muted-foreground">
                    Todo dia neste horário o bot envia aos números autorizados a lista de
                    empréstimos que vencem hoje sem pagamento, perguntando se deseja iniciar as
                    cobranças (1 = sim, 2 = não).
                  </p>
                </div>

                <div className="space-y-3">
                  <Label>Números autorizados a consultar</Label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                      value={newPhone}
                      onChange={(e) => setNewPhone(e.target.value)}
                      placeholder="Ex: 54991643580"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addAssistantPhone();
                        }
                      }}
                    />
                    <Button type="button" variant="outline" onClick={addAssistantPhone}>
                      <Plus className="mr-1.5 h-4 w-4" />
                      Adicionar
                    </Button>
                  </div>

                  {assistantPhones.length === 0 ? (
                    <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
                      Nenhum número liberado. Adicione ao menos um para o bot responder.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {assistantPhones.map((phone) => (
                        <li
                          key={phone}
                          className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2"
                        >
                          <span className="text-sm font-medium">{formatPhone(phone)}</span>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 text-destructive hover:text-destructive"
                            onClick={() => removeAssistantPhone(phone)}
                          >
                            <X className="h-4 w-4" />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <Button
                  type="button"
                  disabled={saveAssistantMutation.isPending}
                  onClick={() => {
                    if (assistantEnabled && !assistantInstanceId) {
                      toast.error('Selecione a conexão do bot');
                      return;
                    }
                    saveAssistantMutation.mutate();
                  }}
                >
                  {saveAssistantMutation.isPending ? 'Salvando…' : 'Salvar assistente'}
                </Button>
              </CardContent>
            </Card>
          )}
        </section>
      )}

      {tab === 'downloads' && (
        <section className="space-y-4">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">Downloads</h2>
            <p className="text-sm text-muted-foreground">
              Aplicativos e instaladores do CRM Nexus para usar no computador.
            </p>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">CRM Nexus Desktop</CardTitle>
              <CardDescription>
                Instalador Windows (versão {DESKTOP_SETUP_VERSION}). Abre o CRM em{' '}
                gestaonexuscrm.online com as mesmas funções do navegador.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-sm text-muted-foreground">
                <p>Arquivo: CRM-Nexus-Setup.exe</p>
                <p>Sistema: Windows 10/11 (64 bits)</p>
              </div>
              <Button asChild>
                <a href={DESKTOP_SETUP_URL} download="CRM-Nexus-Setup.exe">
                  <Download className="mr-2 h-4 w-4" />
                  Baixar instalador
                </a>
              </Button>
            </CardContent>
          </Card>
        </section>
      )}

      {tab === 'geral' && (
        <>
      {/* Conexões WhatsApp */}
      <section className="space-y-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Conexões WhatsApp</h2>
          <p className="text-sm text-muted-foreground">
            Conexões ativas neste workspace. Em NEXUS e Nexus 2.0 você também pode linkar
            conexões do Datacrazy.
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Neste workspace</CardTitle>
            <CardDescription>Instâncias disponíveis na aba WhatsApp</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {loadingInstances && (
              <p className="text-sm text-muted-foreground">Carregando conexões…</p>
            )}
            {!loadingInstances && (!instances || instances.length === 0) && (
              <p className="text-sm text-muted-foreground">Nenhuma conexão neste workspace.</p>
            )}
            {instances?.map((inst) => (
              <div
                key={inst.id}
                className="flex items-center gap-3 rounded-lg border border-border px-3 py-2.5"
              >
                {inst.status === 'connected' ? (
                  <Wifi className="h-4 w-4 shrink-0 text-emerald-500" />
                ) : (
                  <WifiOff className="h-4 w-4 shrink-0 text-destructive" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{inst.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {channelLabel(inst)}
                    {inst.phone_number ? ` · ${formatPhone(inst.phone_number)}` : ''}
                    {` · ${inst.status.replace('_', ' ')}`}
                    {inst.admin_only ? ' · Admin' : ''}
                  </p>
                </div>
                {isAdmin && (
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      title="Ver templates aprovados"
                      onClick={() => setTemplatesTarget(inst)}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      title="Editar nome"
                      onClick={() => openRename(inst)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    {(inst.integration_type === 'datacrazy' ||
                      inst.integration_type === 'whatsapp-cloud') && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        title="Deslinkar"
                        disabled={deleteInstanceMutation.isPending}
                        onClick={() => confirmRemoveInstance(inst, 'unlink')}
                      >
                        <Unlink className="h-4 w-4" />
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="text-destructive hover:text-destructive"
                      title="Excluir"
                      disabled={deleteInstanceMutation.isPending}
                      onClick={() => confirmRemoveInstance(inst, 'delete')}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>

        {canUseDatacrazy && (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Conexões Datacrazy</CardTitle>
              <CardDescription>
                Todas as conexões da sua conta Datacrazy. Linke as que quiser usar neste workspace.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <Input
                type="search"
                value={datacrazySearch}
                onChange={(e) => setDatacrazySearch(e.target.value)}
                placeholder="Buscar conexão por nome…"
              />
              <div className="max-h-96 space-y-1 overflow-y-auto">
                {isFetchingDatacrazy && (
                  <p className="px-1 py-3 text-sm text-muted-foreground">Carregando conexões…</p>
                )}
                {!isFetchingDatacrazy &&
                  (!datacrazyRemoteInstances || datacrazyRemoteInstances.length === 0) && (
                    <p className="px-1 py-3 text-sm text-muted-foreground">
                      Nenhuma conexão encontrada no Datacrazy.
                    </p>
                  )}
                {datacrazyRemoteInstances?.map((inst) => {
                  const phone =
                    typeof inst.config?.phoneNumber === 'string' ? inst.config.phoneNumber : '';
                  const linked = linkedDatacrazyIds.has(inst.id);
                  const localInstance = localInstanceByDatacrazyId.get(inst.id);
                  const connected = inst.status === 'CONNECTED' || inst.isActive;
                  return (
                    <div
                      key={inst.id}
                      className="flex items-center gap-3 rounded-lg border border-border px-3 py-2.5"
                    >
                      <Wifi
                        className={cn(
                          'h-4 w-4 shrink-0',
                          connected ? 'text-emerald-500' : 'text-destructive'
                        )}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{inst.name || inst.id}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {phone ? `${phone} · ` : ''}
                          {inst.provider || 'WhatsApp'} · {inst.status || '—'}
                          {linked ? ' · Linkada' : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {linked && localInstance && (
                          <>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              title="Ver templates aprovados"
                              onClick={() => setTemplatesTarget(localInstance)}
                            >
                              <Eye className="h-4 w-4" />
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              title="Editar nome"
                              onClick={() => openRename(localInstance)}
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              title="Deslinkar"
                              disabled={deleteInstanceMutation.isPending}
                              onClick={() => confirmRemoveInstance(localInstance, 'unlink')}
                            >
                              <Unlink className="h-4 w-4" />
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="text-destructive hover:text-destructive"
                              title="Excluir"
                              disabled={deleteInstanceMutation.isPending}
                              onClick={() => confirmRemoveInstance(localInstance, 'delete')}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant={linked ? 'outline' : 'default'}
                          disabled={linkDatacrazyMutation.isPending}
                          onClick={() =>
                            linkDatacrazyMutation.mutate({
                              datacrazy_instance_id: inst.id,
                              name: inst.name || 'Atendimento Datacrazy',
                            })
                          }
                        >
                          <Link2 className="mr-1.5 h-3.5 w-3.5" />
                          {linked ? 'Atualizar' : 'Linkar'}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}
      </section>

      {/* Identidade visual */}
      <section className="space-y-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Identidade visual</h2>
          <p className="text-sm text-muted-foreground">Logo e banners do dashboard</p>
        </div>

        {isLoading ? (
          <p className="text-muted-foreground">Carregando...</p>
        ) : (
          <div className="grid gap-6 lg:grid-cols-2 xl:grid-cols-3">
            <BrandingUploadCard
              title="Logo da empresa"
              description="Aparece na barra lateral do sistema. Recomendado: 512×512 px."
              previewUrl={logoUrl}
              aspectClass="h-40"
              emptyLabel="Nenhuma logo anexada"
              onUpload={(file) => uploadLogo.mutate(file)}
              onRemove={() => removeLogo.mutate()}
              uploading={uploadLogo.isPending}
              removing={removeLogo.isPending}
              disabled={!isAdmin}
            />
            <BrandingUploadCard
              title="Banner — modo claro"
              description={`Exibido no dashboard com tema claro. Dimensão obrigatória: ${BANNER_DIMENSIONS_LABEL} px.`}
              previewUrl={bannerLightUrl}
              aspectClass={`${BANNER_ASPECT_CLASS} w-full max-w-full`}
              emptyLabel="Nenhum banner para modo claro"
              onUpload={(file) => uploadBannerLight.mutate(file)}
              onRemove={() => removeBannerLight.mutate()}
              uploading={uploadBannerLight.isPending}
              removing={removeBannerLight.isPending}
              disabled={!isAdmin}
              dimensionHint={`Dimensões: ${BANNER_DIMENSIONS_LABEL} px`}
              validateFile={validateBannerImage}
            />
            <BrandingUploadCard
              title="Banner — modo escuro"
              description={`Exibido no dashboard com tema escuro. Dimensão obrigatória: ${BANNER_DIMENSIONS_LABEL} px.`}
              previewUrl={bannerDarkUrl}
              aspectClass={`${BANNER_ASPECT_CLASS} w-full max-w-full`}
              emptyLabel="Nenhum banner para modo escuro"
              onUpload={(file) => uploadBannerDark.mutate(file)}
              onRemove={() => removeBannerDark.mutate()}
              uploading={uploadBannerDark.isPending}
              removing={removeBannerDark.isPending}
              disabled={!isAdmin}
              dimensionHint={`Dimensões: ${BANNER_DIMENSIONS_LABEL} px`}
              validateFile={validateBannerImage}
            />
          </div>
        )}
      </section>
        </>
      )}

      {templatesTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-lg border border-border bg-background p-5 shadow-xl">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold">Templates aprovados</h3>
                <p className="text-sm text-muted-foreground">{templatesTarget.name}</p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setTemplatesTarget(null)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="max-h-80 space-y-2 overflow-y-auto">
              {loadingTemplates && (
                <p className="text-sm text-muted-foreground">Carregando templates…</p>
              )}
              {!loadingTemplates && (!instanceTemplates || instanceTemplates.length === 0) && (
                <p className="text-sm text-muted-foreground">
                  Nenhum template aprovado encontrado nesta conexão.
                </p>
              )}
              {instanceTemplates?.map((tpl) => (
                <div
                  key={`${tpl.name}-${tpl.language}`}
                  className="rounded-md border border-border px-3 py-2"
                >
                  <p className="text-sm font-medium">{tpl.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {tpl.language}
                    {tpl.category ? ` · ${tpl.category}` : ''}
                    {tpl.status ? ` · ${tpl.status}` : ''}
                  </p>
                  {tpl.preview ? (
                    <p className="mt-1 line-clamp-3 text-xs text-muted-foreground">{tpl.preview}</p>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {renameTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-lg border border-border bg-background p-5 shadow-xl">
            <h3 className="text-lg font-semibold">Editar nome da conexão</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Esse nome aparece no seletor do WhatsApp.
            </p>
            <form
              className="mt-4 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                const name = renameValue.trim();
                if (!name) {
                  toast.error('Informe um nome');
                  return;
                }
                renameInstanceMutation.mutate({ id: renameTarget.id, name });
              }}
            >
              <Input
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                placeholder="Nome da conexão"
                autoFocus
                maxLength={80}
              />
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => {
                    setRenameTarget(null);
                    setRenameValue('');
                  }}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  className="flex-1"
                  disabled={renameInstanceMutation.isPending || !renameValue.trim()}
                >
                  {renameInstanceMutation.isPending ? 'Salvando…' : 'Salvar'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
