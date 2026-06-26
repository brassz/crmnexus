import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Zap, MessageSquare, GitBranch, User, Menu, HandMetal, CheckCircle2, ChevronDown, ChevronUp } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface AutomationFlowNode {
  type: string;
  text?: string;
  variable?: string;
  options?: Record<string, string>;
  next?: string;
  invalidNode?: string;
}

interface AutomationFlow {
  startNode: string;
  nodes: Record<string, AutomationFlowNode>;
}

interface Automation {
  id: string;
  name: string;
  description?: string;
  trigger_type: string;
  is_active: boolean;
  execution_count: number;
  flow: AutomationFlow;
  created_at: string;
}

const NODE_ICONS: Record<string, typeof MessageSquare> = {
  message: MessageSquare,
  input: User,
  menu: Menu,
  handoff: HandMetal,
  end: CheckCircle2,
};

const NODE_LABELS: Record<string, string> = {
  message: 'Mensagem',
  input: 'Aguardar resposta',
  menu: 'Menu de opções',
  handoff: 'Transferir para atendente',
  end: 'Fim do fluxo',
};

function FlowPreview({ flow }: { flow: AutomationFlow }) {
  const orderedNodes: { id: string; node: AutomationFlowNode }[] = [];
  const visited = new Set<string>();
  let current: string | undefined = flow.startNode;

  while (current && !visited.has(current)) {
    visited.add(current);
    const node: AutomationFlowNode | undefined = flow.nodes[current];
    if (!node) break;
    orderedNodes.push({ id: current, node });
    if (node.type === 'message') current = node.next;
    else if (node.type === 'input') current = node.next;
    else if (node.type === 'menu') break;
    else if (node.type === 'handoff' || node.type === 'end') break;
    else break;
  }

  const branchNodes = Object.entries(flow.nodes).filter(([id]) => !visited.has(id));

  return (
    <div className="space-y-3">
      {orderedNodes.map(({ id, node }, index) => {
        const Icon = NODE_ICONS[node.type] || GitBranch;
        return (
          <div key={id} className="flex gap-3">
            <div className="flex flex-col items-center">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-bold">
                {index + 1}
              </div>
              {index < orderedNodes.length - 1 && (
                <div className="w-px flex-1 bg-border my-1 min-h-[16px]" />
              )}
            </div>
            <div className="flex-1 pb-2">
              <div className="flex items-center gap-2 mb-1">
                <Icon className="h-4 w-4 text-muted-foreground" />
                <span className="text-sm font-medium">{NODE_LABELS[node.type] || node.type}</span>
                {node.variable && (
                  <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded">
                    {`{${node.variable}}`}
                  </span>
                )}
              </div>
              {node.text && (
                <pre className="text-xs text-muted-foreground whitespace-pre-wrap bg-muted/50 rounded-lg p-3 font-sans leading-relaxed">
                  {node.text}
                </pre>
              )}
              {node.type === 'menu' && node.options && (
                <div className="mt-2 space-y-1">
                  {Object.entries(node.options).map(([key, target]) => (
                    <div key={key} className="text-xs text-muted-foreground flex gap-2">
                      <span className="font-medium text-foreground">{key} →</span>
                      <span>{flow.nodes[target]?.text?.split('\n')[0] || target}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })}

      {branchNodes.length > 0 && (
        <div className="pt-2 border-t">
          <p className="text-xs font-medium text-muted-foreground mb-2">Ramificações do menu</p>
          {branchNodes.map(([id, node]) => {
            const Icon = NODE_ICONS[node.type] || GitBranch;
            return (
              <div key={id} className="flex gap-3 mb-3">
                <Icon className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
                <div className="flex-1">
                  <span className="text-sm font-medium">{NODE_LABELS[node.type]}</span>
                  {node.text && (
                    <pre className="text-xs text-muted-foreground whitespace-pre-wrap bg-muted/50 rounded-lg p-3 mt-1 font-sans leading-relaxed">
                      {node.text}
                    </pre>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Toggle({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        checked ? 'bg-primary' : 'bg-muted',
        disabled && 'opacity-50 cursor-not-allowed'
      )}
    >
      <span
        className={cn(
          'pointer-events-none block h-5 w-5 rounded-full bg-background shadow-lg transition-transform',
          checked ? 'translate-x-5' : 'translate-x-0'
        )}
      />
    </button>
  );
}

function AutomationCard({ automation }: { automation: Automation }) {
  const [expanded, setExpanded] = useState(true);
  const queryClient = useQueryClient();

  const toggleMutation = useMutation({
    mutationFn: (is_active: boolean) =>
      api.patch(`/automations/${automation.id}/toggle`, { is_active }),
    onSuccess: (_, is_active) => {
      queryClient.invalidateQueries({ queryKey: ['automations'] });
      toast.success(is_active ? 'Automação ativada!' : 'Automação desativada');
    },
    onError: () => toast.error('Erro ao alterar automação'),
  });

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary shrink-0">
              <Zap className="h-5 w-5" />
            </div>
            <div>
              <CardTitle className="text-lg">{automation.name}</CardTitle>
              <CardDescription className="mt-1">{automation.description}</CardDescription>
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right hidden sm:block">
              <p className="text-xs text-muted-foreground">
                {automation.is_active ? 'Ativa' : 'Inativa'}
              </p>
              <p className="text-xs text-muted-foreground">
                {automation.execution_count} execuções
              </p>
            </div>
            <Toggle
              checked={automation.is_active}
              disabled={toggleMutation.isPending}
              onChange={(v) => toggleMutation.mutate(v)}
            />
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors mb-4"
        >
          <GitBranch className="h-4 w-4" />
          Visualizar fluxo
          {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>
        {expanded && <FlowPreview flow={automation.flow} />}
      </CardContent>
    </Card>
  );
}

export function AutomationsPage() {
  const { data: automations, isLoading } = useQuery({
    queryKey: ['automations'],
    queryFn: () => api.get('/automations').then((r) => r.data.data as Automation[]),
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Automações</h1>
          <p className="text-muted-foreground">
            Ative fluxos automáticos de atendimento no WhatsApp
          </p>
        </div>
      </div>

      {isLoading ? (
        <Card>
          <CardContent className="p-8 text-center text-muted-foreground">
            Carregando automações...
          </CardContent>
        </Card>
      ) : automations?.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-muted-foreground">
            Nenhuma automação configurada
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {automations?.map((automation) => (
            <AutomationCard key={automation.id} automation={automation} />
          ))}
        </div>
      )}

      <Card className="border-dashed">
        <CardContent className="p-6">
          <p className="text-sm text-muted-foreground">
            <strong className="text-foreground">Como funciona:</strong> ao ativar a automação de boas-vindas,
            todo novo contato no WhatsApp receberá o fluxo automaticamente. Quando o cliente escolher
            falar com um atendente, a conversa ficará pendente para atendimento humano.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
