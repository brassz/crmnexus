import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Search,
  FileText,
  Download,
  Trash2,
  Folder,
  FolderOpen,
  Loader2,
  Pencil,
  Check,
  X,
  Building2,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { formatDate, formatPhone, cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth.store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';

interface ClientDocument {
  id: string;
  name: string;
  file_url: string;
  file_type?: string | null;
  file_size?: number | null;
  created_at: string;
  original_filename?: string | null;
  source?: string | null;
  clients?: {
    id: string;
    name: string;
    phone?: string;
    whatsapp?: string;
  } | null;
  uploader?: {
    id: string;
    name: string;
    email?: string;
  } | null;
}

interface ClientFolder {
  clientId: string;
  clientName: string;
  phone?: string;
  docs: ClientDocument[];
}

function formatBytes(size?: number | null) {
  if (!size || size <= 0) return '—';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function fileKindLabel(doc: ClientDocument) {
  const type = (doc.file_type || '').toLowerCase();
  const name = (doc.name || '').toLowerCase();
  if (type.includes('video') || /\.(mp4|mov|webm|mkv)$/.test(name)) return 'Vídeo';
  if (type.includes('image') || /\.(png|jpe?g|webp|gif)$/.test(name)) return 'Imagem';
  if (type.includes('pdf') || name.endsWith('.pdf')) return 'PDF';
  return 'Arquivo';
}

async function downloadDocument(doc: ClientDocument) {
  const res = await api.get(`/documents/${doc.id}/download`, { responseType: 'blob' });
  const blobUrl = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = doc.name || 'documento';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(blobUrl);
}

export function DocumentacaoPage({
  variant = 'outros',
}: {
  variant?: 'oficial' | 'outros';
}) {
  const isOficial = variant === 'oficial';
  const [search, setSearch] = useState('');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [editingClientId, setEditingClientId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const queryClient = useQueryClient();
  const role = useAuthStore((s) => s.user?.role);
  const canViewAll = role === 'admin' || role === 'manager';

  const { data: documents, isLoading } = useQuery({
    queryKey: ['documents', search, variant],
    queryFn: () =>
      api
        .get('/documents', {
          params: {
            search: search || undefined,
            source: isOficial ? 'nexus_oficial' : 'outros',
          },
        })
        .then((r) => r.data.data as ClientDocument[]),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/documents/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['documents'] });
      toast.success('Documento removido');
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao remover'),
  });

  const renameMutation = useMutation({
    mutationFn: ({ clientId, name }: { clientId: string; name: string }) =>
      api.put(`/clients/${clientId}`, { name }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['documents'] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      setEditingClientId(null);
      toast.success('Nome do cliente atualizado');
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Erro ao renomear cliente'),
  });

  const folders = useMemo(() => {
    const map = new Map<string, ClientFolder>();
    for (const doc of documents || []) {
      const clientId = doc.clients?.id || 'sem-cliente';
      const existing = map.get(clientId);
      if (existing) {
        existing.docs.push(doc);
      } else {
        map.set(clientId, {
          clientId,
          clientName: doc.clients?.name || 'Sem cliente',
          phone: doc.clients?.whatsapp || doc.clients?.phone,
          docs: [doc],
        });
      }
    }
    return [...map.values()].sort((a, b) =>
      a.clientName.localeCompare(b.clientName, 'pt-BR')
    );
  }, [documents]);

  const selectedFolder = folders.find((f) => f.clientId === selectedClientId) || null;

  const startEdit = (clientId: string, currentName: string) => {
    setEditingClientId(clientId);
    setEditName(currentName);
  };

  const cancelEdit = () => {
    setEditingClientId(null);
    setEditName('');
  };

  const saveEdit = (clientId: string) => {
    const name = editName.trim();
    if (name.length < 2) {
      toast.error('Nome deve ter pelo menos 2 caracteres');
      return;
    }
    renameMutation.mutate({ clientId, name });
  };

  const closeModal = () => {
    setSelectedClientId(null);
    cancelEdit();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight">
            {isOficial ? (
              <Building2 className="h-8 w-8 shrink-0 text-primary" />
            ) : (
              <FileText className="h-8 w-8 shrink-0 text-primary" />
            )}
            {isOficial ? 'Documentação PJ' : 'Documentação'}
          </h1>
          <p className="text-muted-foreground">
            {isOficial
              ? canViewAll
                ? 'Pastas do Atendimento Nexus Oficial — você vê todos os documentos arquivados pela equipe'
                : 'Pastas do Atendimento Nexus Oficial — você vê apenas os documentos que arquivou'
              : canViewAll
                ? 'Pastas das demais conexões — você vê todos os documentos arquivados pela equipe'
                : 'Pastas das demais conexões — você vê apenas os documentos que arquivou'}
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar cliente ou arquivo…"
            className="pl-9"
          />
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
          Carregando…
        </div>
      ) : folders.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-3 py-16 text-center">
            <FolderOpen className="h-10 w-10 text-muted-foreground" />
            <div>
              <p className="font-medium">Nenhuma pasta ainda</p>
              <p className="text-sm text-muted-foreground">
                {isOficial
                  ? 'No WhatsApp do Atendimento Nexus Oficial, arquive um documento, imagem ou vídeo do cliente para criar a pasta'
                  : 'No WhatsApp das demais conexões, arquive um documento, imagem ou vídeo do cliente para criar a pasta'}
              </p>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {folders.map((folder) => {
            const isOpen = selectedClientId === folder.clientId;
            return (
              <button
                key={folder.clientId}
                type="button"
                onClick={() => setSelectedClientId(folder.clientId)}
                className={cn(
                  'group flex flex-col items-center gap-2 rounded-xl border bg-card p-4 text-center transition-colors',
                  'hover:border-primary/40 hover:bg-accent/40',
                  isOpen && 'border-primary/50 bg-accent/30'
                )}
              >
                <div className="relative">
                  <Folder
                    className="h-14 w-14 text-amber-500 transition-transform group-hover:scale-105 dark:text-amber-400"
                    fill="currentColor"
                    strokeWidth={1}
                  />
                  <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
                    {folder.docs.length}
                  </span>
                </div>
                <div className="w-full min-w-0">
                  <p className="truncate text-sm font-medium" title={folder.clientName}>
                    {folder.clientName}
                  </p>
                  {folder.phone && (
                    <p className="truncate text-[11px] text-muted-foreground">
                      {formatPhone(folder.phone)}
                    </p>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {selectedFolder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={closeModal}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border bg-background shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b px-5 py-4">
              <div className="min-w-0 flex-1">
                {editingClientId === selectedFolder.clientId ? (
                  <div className="flex max-w-md items-center gap-2">
                    <Input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      autoFocus
                      className="h-9"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') saveEdit(selectedFolder.clientId);
                        if (e.key === 'Escape') cancelEdit();
                      }}
                    />
                    <Button
                      size="icon"
                      className="h-9 w-9 shrink-0"
                      disabled={renameMutation.isPending}
                      onClick={() => saveEdit(selectedFolder.clientId)}
                    >
                      {renameMutation.isPending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Check className="h-4 w-4" />
                      )}
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-9 w-9 shrink-0"
                      onClick={cancelEdit}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ) : (
                  <div className="flex min-w-0 items-center gap-2">
                    <FolderOpen className="h-5 w-5 shrink-0 text-amber-500" />
                    <h2 className="truncate text-lg font-semibold">{selectedFolder.clientName}</h2>
                    {selectedFolder.clientId !== 'sem-cliente' && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
                        title="Editar nome do cliente"
                        onClick={() => startEdit(selectedFolder.clientId, selectedFolder.clientName)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                )}
                {selectedFolder.phone && (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {formatPhone(selectedFolder.phone)}
                  </p>
                )}
                <p className="mt-1 text-xs text-muted-foreground">
                  {selectedFolder.docs.length} arquivo
                  {selectedFolder.docs.length === 1 ? '' : 's'}
                </p>
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="shrink-0 text-muted-foreground hover:text-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <ul className="flex-1 divide-y overflow-y-auto">
              {selectedFolder.docs.length === 0 ? (
                <li className="px-5 py-10 text-center text-sm text-muted-foreground">
                  Pasta vazia
                </li>
              ) : (
                selectedFolder.docs.map((doc) => (
                  <li
                    key={doc.id}
                    className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10">
                        <FileText className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-medium">{doc.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {fileKindLabel(doc)}
                          {' · '}
                          {formatDate(doc.created_at)}
                          {' · '}
                          {formatBytes(doc.file_size)}
                          {canViewAll && doc.uploader?.name
                            ? ` · ${doc.uploader.name}`
                            : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          try {
                            await downloadDocument(doc);
                          } catch {
                            toast.error('Erro ao baixar arquivo');
                          }
                        }}
                      >
                        <Download className="h-3.5 w-3.5" />
                        Baixar
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        disabled={deleteMutation.isPending}
                        onClick={() => {
                          if (confirm(`Remover "${doc.name}"?`)) {
                            deleteMutation.mutate(doc.id);
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </li>
                ))
              )}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
