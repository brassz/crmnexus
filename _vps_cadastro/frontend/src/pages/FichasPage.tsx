import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  ClipboardList,
  Clock,
  Loader2,
  MessageCircle,
  RotateCcw,
  Search,
} from 'lucide-react';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { formatStoredPhone } from '@/lib/br-masks';
import { useAuthStore } from '@/stores/auth.store';
import { CadastroLinksCard } from '@/components/cadastro/CadastroLinksCard';
import { ContatarFichaDialog } from '@/components/cadastro/ContatarFichaDialog';
import { FichaDetalhes } from '@/components/cadastro/FichaDetalhes';
import type { Empresa, Ficha, FichaListResponse } from '@/types/cadastro';

type StatusFilter = 'todos' | 'pendentes' | 'contatados';

const FILTERS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'todos', label: 'Todas' },
  { value: 'pendentes', label: 'Aguardando contato' },
  { value: 'contatados', label: 'Contatadas' },
];

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return 'agora';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} d`;
  return new Date(iso).toLocaleDateString('pt-BR');
}

export function FichasPage() {
  const queryClient = useQueryClient();
  const tenantSlug = useAuthStore((s) => s.tenant?.slug);
  const isNexusPj = tenantSlug === 'nexus-2-0';

  const [empresaId, setEmpresaId] = useState<string>('todas');
  const [status, setStatus] = useState<StatusFilter>('todos');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState<Ficha | null>(null);
  const [contacting, setContacting] = useState<Ficha | null>(null);

  // Empresas atribuídas ao login (admin recebe todas as seis).
  const {
    data: empresas,
    isLoading: loadingEmpresas,
    isError: empresasError,
    error: empresasErrorObj,
    refetch: refetchEmpresas,
  } = useQuery({
    queryKey: ['cadastro-empresas'],
    queryFn: () => api.get('/cadastro/empresas').then((r) => r.data.data as Empresa[]),
  });

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['cadastro-fichas', empresaId, status, search],
    queryFn: () =>
      api
        .get('/cadastro/fichas', { params: { empresa_id: empresaId, status, search } })
        .then((r) => r.data.data as FichaListResponse),
    enabled: Boolean(empresas?.length),
    refetchInterval: 60000,
  });

  const undo = useMutation({
    mutationFn: (ficha: Ficha) =>
      api.patch(`/cadastro/fichas/${ficha.id}`, { contatado: false }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cadastro-fichas'] });
      queryClient.invalidateQueries({ queryKey: ['cadastro-empresas'] });
      toast.success('Ficha voltou para “aguardando contato”');
    },
    onError: (err: { response?: { data?: { error?: string } } }) =>
      toast.error(err.response?.data?.error || 'Não foi possível atualizar a ficha'),
  });

  const items = useMemo(() => data?.items || [], [data]);
  const totals = useMemo(() => {
    const list = empresas || [];
    return {
      total: list.reduce((sum, e) => sum + e.total, 0),
      pendentes: list.reduce((sum, e) => sum + e.pendentes, 0),
    };
  }, [empresas]);

  const errorMessage =
    (error as { response?: { data?: { error?: string } } })?.response?.data?.error ||
    'Não foi possível carregar as fichas.';

  if (loadingEmpresas) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  // Falha de configuração do banco de fichas cai aqui: sem isso, o painel
  // vazio pareceria "nenhuma empresa atribuída".
  if (empresasError) {
    const msg =
      (empresasErrorObj as { response?: { data?: { error?: string } } })?.response?.data
        ?.error || 'Não foi possível carregar as empresas.';
    return (
      <div className="p-6">
        <h1 className="text-2xl font-semibold">Fichas de cadastro</h1>
        <div className="mt-6 rounded-xl border border-destructive/40 bg-destructive/5 p-6">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
            <div>
              <p className="font-medium text-destructive">{msg}</p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => refetchEmpresas()}
              >
                Tentar novamente
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Sem empresa atribuída não há nada a mostrar — e mostrar tudo neste caso
  // anularia o sentido da atribuição.
  if (!empresas?.length) {
    return (
      <div className="p-6">
        <h1 className="text-2xl font-semibold">Fichas de cadastro</h1>
        <div className="mt-6 rounded-xl border bg-card p-10 text-center">
          <Building2 className="mx-auto mb-3 h-10 w-10 text-muted-foreground/50" />
          <p className="font-medium">Nenhuma empresa atribuída ao seu login</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            Peça a um administrador para liberar as empresas que você atende em
            Atribuições. Cada empresa tem o seu próprio link de cadastro e as suas fichas.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold">Fichas de cadastro</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {isNexusPj
            ? 'Fichas PJ enviadas pelo link do Nexus PJ. Faça o primeiro contato por um template aprovado.'
            : 'Fichas enviadas pelos clientes pelo link de cada financeira. Faça o primeiro contato por um template aprovado.'}
        </p>
      </div>

      <CadastroLinksCard />

      {!isNexusPj && (
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setEmpresaId('todas')}
          className={cn(
            'rounded-lg border px-3 py-2 text-left transition-colors',
            empresaId === 'todas' ? 'border-primary bg-primary/5' : 'bg-card hover:bg-accent'
          )}
        >
          <span className="block text-sm font-medium">Todas as empresas</span>
          <span className="text-xs text-muted-foreground">
            {totals.total} fichas · {totals.pendentes} aguardando
          </span>
        </button>

        {empresas.map((empresa) => (
          <button
            key={empresa.id}
            type="button"
            onClick={() => setEmpresaId(empresa.id)}
            className={cn(
              'rounded-lg border px-3 py-2 text-left transition-colors',
              empresaId === empresa.id
                ? 'border-primary bg-primary/5'
                : 'bg-card hover:bg-accent'
            )}
          >
            <span className="block text-sm font-medium">{empresa.label}</span>
            <span className="text-xs text-muted-foreground">
              {empresa.total} fichas
              {empresa.pendentes > 0 && (
                <span className="font-medium text-amber-600"> · {empresa.pendentes} aguardando</span>
              )}
            </span>
          </button>
        ))}
      </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border bg-card p-4">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <ClipboardList className="h-4 w-4" />
            Fichas listadas
          </div>
          <p className="mt-1 text-2xl font-semibold">{data?.total ?? '—'}</p>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Clock className="h-4 w-4" />
            Aguardando contato
          </div>
          <p className="mt-1 text-2xl font-semibold text-amber-600">{data?.pendentes ?? '—'}</p>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <CheckCircle2 className="h-4 w-4" />
            Já contatadas
          </div>
          <p className="mt-1 text-2xl font-semibold text-emerald-600">
            {data ? data.total - data.pendentes : '—'}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1 rounded-lg border bg-card p-1">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setStatus(f.value)}
              className={cn(
                'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                status === f.value
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-accent'
              )}
            >
              {f.label}
            </button>
          ))}
        </div>

        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch(searchInput.trim());
          }}
        >
          <div className="relative">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={isNexusPj ? 'Nome, CNPJ, telefone ou cidade' : 'Nome, CPF, telefone ou cidade'}
              className="w-full pl-9 sm:w-72"
            />
          </div>
          <Button type="submit" variant="outline">
            Buscar
          </Button>
        </form>
      </div>

      {isLoading ? (
        <div className="flex h-40 items-center justify-center rounded-xl border bg-card">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : isError ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/5 p-6">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
            <div>
              <p className="font-medium text-destructive">{errorMessage}</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => refetch()}>
                Tentar novamente
              </Button>
            </div>
          </div>
        </div>
      ) : !items.length ? (
        <div className="rounded-xl border bg-card p-10 text-center">
          <ClipboardList className="mx-auto mb-3 h-10 w-10 text-muted-foreground/50" />
          <p className="font-medium">Nenhuma ficha por aqui</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {search || status !== 'todos'
              ? 'Ajuste os filtros para ver outras fichas.'
              : 'Compartilhe o link da empresa para começar a receber fichas.'}
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <div className="divide-y">
            {items.map((ficha) => (
              <div
                key={ficha.id}
                className="flex flex-col gap-3 p-4 transition-colors hover:bg-accent/40 sm:flex-row sm:items-center"
              >
                <button
                  type="button"
                  onClick={() => setDetail(ficha)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-medium">{ficha.nome_completo}</p>
                    {/* Na visão "todas", a empresa precisa ficar explícita. */}
                    {empresaId === 'todas' && ficha.empresa_nome && (
                      <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                        {ficha.empresa_nome}
                      </span>
                    )}
                    {ficha.contatado ? (
                      <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                        Contatada
                      </span>
                    ) : (
                      <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                        Aguardando
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-sm text-muted-foreground">
                    {formatStoredPhone(ficha.whatsapp)} · {ficha.cidade}
                    {ficha.cnpj ? ` · ${ficha.cnpj}` : ''} · quer {ficha.valor_desejado}
                  </p>
                </button>

                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    {relativeTime(ficha.created_at)}
                  </span>
                  {ficha.contatado && (
                    <Button
                      variant="ghost"
                      size="icon"
                      title="Marcar como não contatada"
                      onClick={() => undo.mutate(ficha)}
                      disabled={undo.isPending}
                    >
                      <RotateCcw className="h-4 w-4" />
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant={ficha.contatado ? 'outline' : 'default'}
                    onClick={() => setContacting(ficha)}
                  >
                    <MessageCircle className="h-4 w-4" />
                    Contatar
                  </Button>
                </div>
              </div>
            ))}
          </div>

          {isFetching && (
            <div className="border-t px-4 py-2 text-xs text-muted-foreground">Atualizando…</div>
          )}
        </div>
      )}

      {detail && (
        <FichaDetalhes
          ficha={detail}
          onClose={() => setDetail(null)}
          onContact={() => {
            setContacting(detail);
            setDetail(null);
          }}
        />
      )}

      {contacting && (
        <ContatarFichaDialog ficha={contacting} onClose={() => setContacting(null)} />
      )}
    </div>
  );
}
