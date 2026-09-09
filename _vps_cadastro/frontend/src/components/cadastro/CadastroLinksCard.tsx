import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, Copy, ExternalLink, Link2, Loader2, Power, RefreshCw } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth.store';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface CadastroLink {
  empresa_id: string;
  empresa_nome: string;
  brand: string;
  token: string;
  url: string;
  enabled: boolean;
  updated_at: string | null;
}

/**
 * Um link por financeira. O atendente vê apenas as empresas atribuídas ao seu
 * login; o admin vê todas as seis. Trocar ou desativar é ação de admin, porque
 * invalida o link que já foi distribuído aos clientes.
 */
export function CadastroLinksCard() {
  const queryClient = useQueryClient();
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const { data: links, isLoading } = useQuery({
    queryKey: ['cadastro-links'],
    queryFn: () => api.get('/cadastro/links').then((r) => r.data.data as CadastroLink[]),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['cadastro-links'] });
  };
  const onError = (err: { response?: { data?: { error?: string } } }) =>
    toast.error(err.response?.data?.error || 'Não foi possível atualizar o link');

  const rotate = useMutation({
    mutationFn: (empresaId: string) => api.post(`/cadastro/links/${empresaId}/rotate`),
    onSuccess: () => {
      invalidate();
      toast.success('Link novo gerado. O anterior deixou de funcionar.');
    },
    onError,
  });

  const toggle = useMutation({
    mutationFn: ({ empresaId, enabled }: { empresaId: string; enabled: boolean }) =>
      api.patch(`/cadastro/links/${empresaId}`, { enabled }),
    onSuccess: (_res, vars) => {
      invalidate();
      toast.success(vars.enabled ? 'Link reativado' : 'Link desativado');
    },
    onError,
  });

  const copy = async (link: CadastroLink) => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopiedId(link.empresa_id);
      toast.success(`Link da ${link.empresa_nome} copiado`);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      toast.error('Não foi possível copiar. Selecione o link e copie manualmente.');
    }
  };

  if (isLoading) {
    return (
      <div className="flex h-24 items-center justify-center rounded-xl border bg-card">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!links?.length) return null;

  return (
    <div className="rounded-xl border bg-card shadow-sm">
      <div className="flex items-start gap-3 p-5">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Link2 className="h-5 w-5" />
        </div>
        <div>
          <h2 className="font-semibold leading-tight">
            {links.length === 1 && links[0].empresa_id === 'nexus-pj'
              ? 'Link de cadastro Nexus PJ'
              : 'Links de cadastro por empresa'}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {links.length === 1 && links[0].empresa_id === 'nexus-pj'
              ? 'Compartilhe este link com a empresa. A ficha chega neste workspace, pronta para o primeiro contato.'
              : 'Cada financeira tem o seu link. A ficha enviada já chega marcada com a empresa correspondente.'}
          </p>
        </div>
      </div>

      <div className="divide-y border-t">
        {links.map((link) => (
          <div key={link.empresa_id} className="flex flex-col gap-2 p-4 lg:flex-row lg:items-center">
            <div className="w-full shrink-0 lg:w-48">
              <div className="flex items-center gap-2">
                <p className="font-medium">{link.empresa_nome}</p>
                {!link.enabled && (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                    Desativado
                  </span>
                )}
              </div>
              {link.brand && link.brand !== link.empresa_nome && (
                <p className="text-xs text-muted-foreground">{link.brand}</p>
              )}
            </div>

            <input
              readOnly
              value={link.url}
              onFocus={(e) => e.currentTarget.select()}
              className={cn(
                'h-9 min-w-0 flex-1 rounded-lg border border-input bg-muted/40 px-3 font-mono text-xs',
                !link.enabled && 'opacity-50'
              )}
            />

            <div className="flex shrink-0 gap-1">
              <Button size="sm" onClick={() => copy(link)}>
                {copiedId === link.empresa_id ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                Copiar
              </Button>
              <Button size="sm" variant="outline" asChild title="Abrir a ficha">
                <a href={link.url} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </Button>

              {isAdmin && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    title={link.enabled ? 'Desativar link' : 'Reativar link'}
                    onClick={() =>
                      toggle.mutate({ empresaId: link.empresa_id, enabled: !link.enabled })
                    }
                    disabled={toggle.isPending}
                  >
                    <Power className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    title="Gerar link novo"
                    onClick={() => {
                      if (
                        window.confirm(
                          `Gerar um link novo para ${link.empresa_nome}? Quem já recebeu o link antigo não conseguirá mais enviar a ficha.`
                        )
                      ) {
                        rotate.mutate(link.empresa_id);
                      }
                    }}
                    disabled={rotate.isPending}
                  >
                    {rotate.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                  </Button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
