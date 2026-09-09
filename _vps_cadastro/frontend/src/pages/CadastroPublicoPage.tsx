import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import axios from 'axios';
import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BriefcaseBusiness,
  CheckCircle2,
  ChevronDown,
  FileCheck2,
  FileText,
  ImageIcon,
  Loader2,
  MapPin,
  Paperclip,
  Send,
  ShieldCheck,
  Trash2,
  UserRound,
  Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import {
  isValidCnpj,
  isValidCpf,
  isValidEmail,
  isValidPhone,
  maskBrl,
  maskCep,
  maskCnpj,
  maskCpf,
  maskPhone,
} from '@/lib/br-masks';

/**
 * Ficha pública, acessada pelo link da empresa. Não usa o client `api` de
 * propósito: aquele injeta token e redireciona para /login em 401, o que
 * quebraria a página para quem não tem conta.
 */
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001/api';
const publicApi = axios.create({
  baseURL: API_URL,
  headers: { 'Content-Type': 'application/json' },
});

/**
 * Etapas nomeadas: a de documentos entra depois da renda, porque a lista de
 * documentos depende do tipo de renda declarado.
 */
const STEP_PESSOAL = 1;
const STEP_RENDA = 2;
const STEP_DOCUMENTOS = 3;
const STEP_REFERENCIAS = 4;
const STEP_SEGURANCA = 5;
const TOTAL_STEPS = 6;

interface DocumentoRequisito {
  tipo: string;
  label: string;
  ajuda: string;
  multiplo: boolean;
  max: number;
}

interface DocumentoAnexo {
  id: string;
  tipo: string;
  nome: string;
  mime: string;
  tamanho: number;
}

interface OptionsPayload {
  tipos_renda: Array<{ value: string; label: string }>;
  tempos_atividade: string[];
  relacoes_referencia: string[];
  documentos: Record<string, DocumentoRequisito[]>;
  upload_max_bytes: number;
  cidades?: string[];
  cidades_label?: string;
  tempos_cnpj?: string[];
  faturamento?: Array<{ value: string; label: string }>;
  valores?: Array<{ value: string; label: string }>;
}

interface Reference {
  nome: string;
  relacao: string;
  telefone: string;
}

interface FormState {
  nome_completo: string;
  cpf: string;
  cnpj: string;
  rg: string;
  telefone: string;
  cep: string;
  endereco: string;
  endereco_empresa: string;
  telefone_empresa: string;
  cidade: string;
  email: string;
  tipo_renda: string;
  profissao: string;
  local_trabalho: string;
  tempo_atividade: string;
  renda_mensal: string;
  faturamento: string;
  data_pagamento: string;
  chave_pix: string;
  valor_desejado: string;
  possui_avalista: boolean;
  redes_sociais: string;
  indicado_por: string;
  referencias: [Reference, Reference];
}

const EMPTY_REFERENCE: Reference = { nome: '', relacao: '', telefone: '' };

const INITIAL_FORM: FormState = {
  nome_completo: '',
  cpf: '',
  cnpj: '',
  rg: '',
  telefone: '',
  cep: '',
  endereco: '',
  endereco_empresa: '',
  telefone_empresa: '',
  cidade: '',
  email: '',
  tipo_renda: '',
  profissao: '',
  local_trabalho: '',
  tempo_atividade: '',
  renda_mensal: '',
  faturamento: '',
  data_pagamento: '',
  chave_pix: '',
  valor_desejado: '',
  possui_avalista: false,
  redes_sociais: '',
  indicado_por: '',
  referencias: [{ ...EMPTY_REFERENCE }, { ...EMPTY_REFERENCE }],
};

type Errors = Record<string, string>;

interface Geo {
  latitude: number;
  longitude: number;
  accuracy?: number;
}

/* ------------------------------------------------------------------ */
/* Peças de UI                                                         */
/* ------------------------------------------------------------------ */

function Field({
  label,
  required,
  hint,
  error,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-foreground">
        {label} {required && <span className="text-destructive">*</span>}
      </Label>
      {children}
      {hint && !error && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && (
        <p className="flex items-center gap-1 text-xs font-medium text-destructive">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          {error}
        </p>
      )}
    </div>
  );
}

function Select({
  value,
  onChange,
  children,
  invalid,
}: {
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
  invalid?: boolean;
}) {
  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          'h-10 w-full appearance-none rounded-lg border bg-transparent px-3 pr-9 text-sm',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          invalid ? 'border-destructive' : 'border-input'
        )}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-muted-foreground" />
    </div>
  );
}

function StepHeader({
  icon: Icon,
  title,
  subtitle,
}: {
  icon: typeof UserRound;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="mb-6 flex items-start gap-3">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Icon className="h-5 w-5" />
      </div>
      <div>
        <h2 className="text-lg font-semibold leading-tight">{title}</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>
      </div>
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="border-b pb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
      {children}
    </h3>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Um cartão de envio por documento exigido. */
function DocumentoCard({
  requisito,
  anexos,
  enviando,
  erro,
  onEnviar,
  onRemover,
}: {
  requisito: DocumentoRequisito;
  anexos: DocumentoAnexo[];
  enviando: boolean;
  erro?: string;
  onEnviar: (file: File) => void;
  onRemover: (docId: string) => void;
}) {
  const completo = anexos.length > 0;
  const podeAdicionar = anexos.length < (requisito.multiplo ? requisito.max : 1);
  const inputId = `doc-${requisito.tipo}`;

  return (
    <div
      className={cn(
        'rounded-lg border p-4 transition-colors',
        completo ? 'border-emerald-300 bg-emerald-50/40 dark:bg-emerald-950/20' : 'bg-card'
      )}
    >
      <div className="flex items-start gap-3">
        <div
          className={cn(
            'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
            completo ? 'bg-emerald-100 text-emerald-700' : 'bg-muted text-muted-foreground'
          )}
        >
          {completo ? <FileCheck2 className="h-4 w-4" /> : <Paperclip className="h-4 w-4" />}
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">
            {requisito.label} <span className="text-destructive">*</span>
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">{requisito.ajuda}</p>

          {anexos.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {anexos.map((anexo) => (
                <li
                  key={anexo.id}
                  className="flex items-center gap-2 rounded-md bg-background/80 px-2 py-1.5 text-xs"
                >
                  {anexo.mime === 'application/pdf' ? (
                    <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <ImageIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 flex-1 truncate">{anexo.nome}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {formatBytes(anexo.tamanho)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemover(anexo.id)}
                    className="shrink-0 rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    aria-label={`Remover ${anexo.nome}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {podeAdicionar && (
            <div className="mt-3">
              <input
                id={inputId}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onEnviar(file);
                  // Permite reenviar o mesmo arquivo depois de remover.
                  e.target.value = '';
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={enviando}
                onClick={() => document.getElementById(inputId)?.click()}
              >
                {enviando ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Paperclip className="h-3.5 w-3.5" />
                )}
                {enviando
                  ? 'Enviando…'
                  : anexos.length
                    ? 'Adicionar outro'
                    : 'Escolher arquivo ou foto'}
              </Button>
            </div>
          )}

          {erro && (
            <p className="mt-2 flex items-start gap-1 text-xs font-medium text-destructive">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {erro}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Página                                                              */
/* ------------------------------------------------------------------ */

export function CadastroPublicoPage() {
  const { token = '' } = useParams();
  const storageKey = `cadastro:draft:${token}`;

  const [step, setStep] = useState(1);
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [errors, setErrors] = useState<Errors>({});
  const [lgpdAccepted, setLgpdAccepted] = useState(false);
  const [lgpdOpen, setLgpdOpen] = useState(false);
  const [geo, setGeo] = useState<Geo | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [geoLoading, setGeoLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);

  // Os arquivos sobem enquanto a ficha é preenchida e ficam guardados num
  // rascunho no servidor; o id abaixo é o que liga um ao outro.
  const [rascunhoId] = useState<string>(() => {
    try {
      const guardado = localStorage.getItem(`cadastro:rascunho:${token}`);
      if (guardado) return guardado;
    } catch {
      /* modo privativo */
    }
    const novo =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now().toString(16)}-0000-4000-8000-${Math.random().toString(16).slice(2, 14)}`;
    try {
      localStorage.setItem(`cadastro:rascunho:${token}`, novo);
    } catch {
      /* segue sem persistir */
    }
    return novo;
  });
  const [anexos, setAnexos] = useState<DocumentoAnexo[]>([]);
  const [enviandoTipo, setEnviandoTipo] = useState<string | null>(null);
  const [erroDoc, setErroDoc] = useState<Record<string, string>>({});

  const { data, isLoading, isError } = useQuery({
    queryKey: ['cadastro-publico', token],
    queryFn: async () => {
      const res = await publicApi.get(`/cadastro/publico/${token}`);
      return res.data.data as {
        empresa_id: string;
        empresa_nome: string;
        logo_url: string | null;
        modalidade: 'pj' | 'pf';
        opcoes: OptionsPayload;
      };
    },
    retry: false,
    enabled: Boolean(token),
  });

  const empresaNome = data?.empresa_nome || '';
  const options = data?.opcoes;
  const isPj = data?.modalidade === 'pj' || data?.empresa_id === 'nexus-pj';

  /* --- rascunho local: o cliente pode sair e voltar sem recomeçar --- */
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { form?: FormState; step?: number };
        if (parsed.form) {
          setForm({ ...INITIAL_FORM, ...parsed.form });
          setRestored(true);
        }
        if (parsed.step && parsed.step >= 1 && parsed.step < TOTAL_STEPS) setStep(parsed.step);
      }
    } catch {
      // rascunho corrompido: começa limpo
    }
  }, [storageKey]);

  useEffect(() => {
    if (step >= TOTAL_STEPS) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ form, step }));
    } catch {
      // sem espaço / modo privativo: seguir sem autosave
    }
  }, [form, step, storageKey]);

  /* --- documentos já enviados neste rascunho --- */
  useEffect(() => {
    if (!token || !rascunhoId) return;
    let ativo = true;
    publicApi
      .get(`/cadastro/publico/${token}/documentos/${rascunhoId}`)
      .then((res) => {
        if (ativo) setAnexos((res.data.data || []) as DocumentoAnexo[]);
      })
      .catch(() => {
        /* rascunho ainda não existe: começa vazio */
      });
    return () => {
      ativo = false;
    };
  }, [token, rascunhoId]);

  useEffect(() => {
    if (!isPj) return;
    setForm((prev) =>
      prev.tipo_renda === 'empresario' ? prev : { ...prev, tipo_renda: 'empresario' }
    );
  }, [isPj]);

  const exigidos = useMemo<DocumentoRequisito[]>(() => {
    if (!options) return [];
    if (isPj) return options.documentos.pj || [];
    if (!form.tipo_renda) return [];
    return options.documentos[form.tipo_renda] || [];
  }, [isPj, form.tipo_renda, options]);

  const enviarDocumento = useCallback(
    async (tipo: string, file: File) => {
      setEnviandoTipo(tipo);
      setErroDoc((prev) => {
        const next = { ...prev };
        delete next[tipo];
        return next;
      });

      try {
        const body = new FormData();
        body.append('arquivo', file);
        body.append('tipo', tipo);
        const res = await publicApi.post(
          `/cadastro/publico/${token}/documentos/${rascunhoId}`,
          body,
          { headers: { 'Content-Type': 'multipart/form-data' } }
        );
        setAnexos((prev) => [...prev, res.data.data as DocumentoAnexo]);
        setErrors((prev) => {
          const next = { ...prev };
          delete next.documentos;
          return next;
        });
      } catch (err) {
        const response = axios.isAxiosError(err) ? err.response : undefined;
        setErroDoc((prev) => ({
          ...prev,
          [tipo]:
            response?.data?.error || 'Não foi possível enviar este arquivo. Tente novamente.',
        }));
      } finally {
        setEnviandoTipo(null);
      }
    },
    [token, rascunhoId]
  );

  const removerDocumento = useCallback(
    async (docId: string) => {
      // Some da tela na hora; se o servidor recusar, volta.
      const anterior = anexos;
      setAnexos((prev) => prev.filter((a) => a.id !== docId));
      try {
        await publicApi.delete(`/cadastro/publico/${token}/documentos/${rascunhoId}/${docId}`);
      } catch (err) {
        // 404 significa que já não existia: manter fora da lista.
        const status = axios.isAxiosError(err) ? err.response?.status : undefined;
        if (status !== 404) setAnexos(anterior);
      }
    },
    [anexos, token, rascunhoId]
  );

  const set = useCallback(<K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => {
      if (!prev[key as string]) return prev;
      const next = { ...prev };
      delete next[key as string];
      return next;
    });
  }, []);

  const setReference = useCallback((index: 0 | 1, key: keyof Reference, value: string) => {
    setForm((prev) => {
      const referencias = [...prev.referencias] as [Reference, Reference];
      referencias[index] = { ...referencias[index], [key]: value };
      return { ...prev, referencias };
    });
    setErrors((prev) => {
      const field = `ref${index + 1}_${key}`;
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }, []);

  const requestGeo = useCallback(() => {
    if (!navigator.geolocation) {
      setGeoError('Este navegador não permite compartilhar a localização.');
      return;
    }
    setGeoLoading(true);
    setGeoError(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setGeo({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
        });
        setGeoLoading(false);
      },
      (err) => {
        setGeoLoading(false);
        setGeoError(
          err.code === err.PERMISSION_DENIED
            ? 'Permissão negada. Autorize a localização nas configurações do navegador e tente de novo.'
            : 'Não conseguimos obter sua localização. Verifique o sinal e tente de novo.'
        );
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
    );
  }, []);

  /* --- validação por etapa --- */
  const validateStep = useCallback(
    (target: number): boolean => {
      const next: Errors = {};

      if (target === 1) {
        if (form.nome_completo.trim().split(/\s+/).length < 2) {
          next.nome_completo = 'Informe nome e sobrenome';
        }
        if (!isValidCpf(form.cpf)) next.cpf = 'CPF inválido';
        if (!isValidPhone(form.telefone)) next.telefone = 'Informe DDD e número';
        if (form.endereco.trim().length < 8) {
          next.endereco = 'Informe rua, número e bairro';
        }
        if (isPj) {
          if (!options?.cidades?.includes(form.cidade)) {
            next.cidade = 'Selecione a cidade da empresa';
          }
          if (!isValidEmail(form.email)) next.email = 'Informe um e-mail válido';
        } else {
          if (form.cidade.trim().length < 2) next.cidade = 'Informe a cidade';
          if (form.email && !isValidEmail(form.email)) next.email = 'E-mail inválido';
        }
        if (form.cep && form.cep.replace(/\D/g, '').length !== 8) next.cep = 'CEP incompleto';
      }

      if (target === STEP_RENDA) {
        if (isPj) {
          if (!isValidCnpj(form.cnpj)) next.cnpj = 'CNPJ inválido';
          if (form.profissao.trim().length < 2) {
            next.profissao = 'Informe a atividade da empresa';
          }
          if (!form.tempo_atividade) {
            next.tempo_atividade = 'Informe há quanto tempo o CNPJ está ativo';
          }
          if (!form.faturamento) next.faturamento = 'Informe a média de faturamento';
          if (form.endereco_empresa.trim().length < 8) {
            next.endereco_empresa = 'Informe o endereço da empresa';
          }
          if (!isValidPhone(form.telefone_empresa)) {
            next.telefone_empresa = 'Telefone da empresa inválido';
          }
          if (!form.valor_desejado) next.valor_desejado = 'Escolha o valor do crédito';
          if (form.valor_desejado === '2000' && !form.possui_avalista) {
            next.possui_avalista = 'O crédito de R$ 2.000 exige avalista';
          }
        } else {
          if (!form.tipo_renda) next.tipo_renda = 'Selecione o tipo de renda';
          if (!form.valor_desejado) next.valor_desejado = 'Informe o valor desejado';
        }
      }

      if (target === STEP_DOCUMENTOS) {
        const enviados = new Set(anexos.map((a) => a.tipo));
        const faltando = exigidos.filter((req) => !enviados.has(req.tipo));
        if (faltando.length) {
          next.documentos =
            faltando.length === 1
              ? `Falta enviar: ${faltando[0].label}`
              : `Faltam ${faltando.length} documentos. Confira os itens marcados abaixo.`;
        }
      }

      if (target === STEP_REFERENCIAS) {
        if (form.redes_sociais.trim().length < 2) {
          next.redes_sociais = 'Informe seus perfis ou escreva "Não uso"';
        }
        if (form.indicado_por.trim().length < 2) {
          next.indicado_por = 'Informe quem indicou ou escreva "Ninguém"';
        }
        form.referencias.forEach((ref, i) => {
          if (ref.nome.trim().split(/\s+/).length < 2) {
            next[`ref${i + 1}_nome`] = 'Informe o nome completo';
          }
          if (!ref.relacao) next[`ref${i + 1}_relacao`] = 'Selecione a relação';
          if (!isValidPhone(ref.telefone)) next[`ref${i + 1}_telefone`] = 'Telefone inválido';
        });
        const [a, b] = form.referencias;
        if (
          isValidPhone(a.telefone) &&
          a.telefone.replace(/\D/g, '') === b.telefone.replace(/\D/g, '')
        ) {
          next.ref2_telefone = 'Use duas pessoas diferentes';
        }
      }

      if (target === STEP_SEGURANCA) {
        if (!lgpdAccepted) next.lgpd = 'É necessário aceitar o tratamento dos dados';
        if (!geo) next.geo = 'Confirme sua localização para enviar a ficha';
      }

      setErrors(next);
      return Object.keys(next).length === 0;
    },
    [form, geo, lgpdAccepted, anexos, exigidos, isPj, options]
  );

  const goNext = useCallback(() => {
    if (!validateStep(step)) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setStep((s) => Math.min(s + 1, TOTAL_STEPS));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [step, validateStep]);

  const goBack = useCallback(() => {
    setErrors({});
    setStep((s) => Math.max(s - 1, 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const submit = useCallback(async () => {
    if (!validateStep(STEP_SEGURANCA)) return;
    setSubmitting(true);
    setSubmitError(null);

    try {
      await publicApi.post(`/cadastro/publico/${token}`, {
        ...form,
        tipo_renda: isPj ? 'empresario' : form.tipo_renda,
        possui_avalista: isPj
          ? form.valor_desejado === '2000' || form.possui_avalista
          : form.possui_avalista,
        cpf: form.cpf,
        telefone: form.telefone,
        referencias: form.referencias,
        lgpd_aceito: true,
        geo_latitude: geo!.latitude,
        geo_longitude: geo!.longitude,
        geo_precisao_m: geo!.accuracy,
        rascunho_id: rascunhoId,
      });

      try {
        localStorage.removeItem(storageKey);
        localStorage.removeItem(`cadastro:rascunho:${token}`);
      } catch {
        // ignora
      }
      setStep(TOTAL_STEPS);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      const response = axios.isAxiosError(err) ? err.response : undefined;
      const details = response?.data?.details as Record<string, string[]> | undefined;
      if (details) {
        const mapped: Errors = {};
        for (const [field, messages] of Object.entries(details)) {
          if (messages?.[0]) mapped[field] = messages[0];
        }
        setErrors(mapped);
      }
      setSubmitError(
        response?.data?.error || 'Não foi possível enviar a ficha. Tente novamente em instantes.'
      );
    } finally {
      setSubmitting(false);
    }
  }, [form, geo, rascunhoId, storageKey, token, validateStep, isPj]);

  const progress = useMemo(() => Math.round((step / TOTAL_STEPS) * 100), [step]);

  /* --- estados de carregamento / link inválido --- */
  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-muted/30">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (isError || !options) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-muted/30 p-6">
        <div className="w-full max-w-md rounded-xl border bg-card p-8 text-center shadow-sm">
          <AlertCircle className="mx-auto mb-4 h-10 w-10 text-destructive" />
          <h1 className="text-lg font-semibold">Link indisponível</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Este link de cadastro não existe mais ou foi desativado. Peça um link novo para a
            empresa que atendeu você.
          </p>
        </div>
      </div>
    );
  }

  const isThanks = step === TOTAL_STEPS;

  return (
    <div className="min-h-screen bg-muted/30 pb-16">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-5 py-4">
          {data?.logo_url ? (
            <img
              src={data.logo_url}
              alt={empresaNome}
              className="h-9 w-9 rounded-lg object-cover"
            />
          ) : (
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-sm font-bold text-primary">
              {empresaNome.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{empresaNome}</p>
            <p className="text-xs text-muted-foreground">
              {isPj ? 'Ficha de cadastro PJ' : 'Ficha de cadastro'}
            </p>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-5">
        {!isThanks && (
          <div className="pt-6">
            <h1 className="text-xl font-semibold">
              {isPj ? 'Ficha de cadastro PJ' : 'Ficha de cadastro'}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {isPj
                ? 'Canal exclusivo para pessoa jurídica (CNPJ). Preencha os dados da empresa para solicitar a análise de crédito.'
                : 'Preencha seus dados para solicitar a análise de crédito.'}
            </p>
            <p className="mt-3 rounded-lg bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
              Seu progresso é salvo automaticamente neste aparelho — pode voltar depois sem
              recomeçar.
              {restored && (
                <span className="font-medium text-primary"> Recuperamos o que você já preencheu.</span>
              )}
            </p>

            <div className="mt-5">
              <div className="flex items-center justify-between text-xs font-medium">
                <span>
                  Etapa {step} de {TOTAL_STEPS}
                </span>
                <span className="text-muted-foreground">{progress}%</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-border">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-300"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          </div>
        )}

        <div className="mt-6 rounded-xl border bg-card p-5 shadow-sm sm:p-6">
          {/* ---------------- Etapa 1: dados pessoais ---------------- */}
          {step === STEP_PESSOAL && (
            <>
              <StepHeader
                icon={UserRound}
                title={isPj ? 'Dados do responsável' : 'Vamos começar com você'}
                subtitle={
                  isPj
                    ? 'Informe os dados de quem responde pela empresa, como aparecem nos documentos.'
                    : 'Use seus dados como aparecem nos documentos. Leva cerca de dois minutos.'
                }
              />
              <div className="space-y-4">
                <Field label="Nome completo" required error={errors.nome_completo}>
                  <Input
                    value={form.nome_completo}
                    onChange={(e) => set('nome_completo', e.target.value)}
                    placeholder="Seu nome completo"
                    autoComplete="name"
                  />
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="CPF" required error={errors.cpf}>
                    <Input
                      value={form.cpf}
                      onChange={(e) => set('cpf', maskCpf(e.target.value))}
                      placeholder="000.000.000-00"
                      inputMode="numeric"
                    />
                  </Field>
                  <Field label="RG" hint="Opcional" error={errors.rg}>
                    <Input
                      value={form.rg}
                      onChange={(e) => set('rg', e.target.value)}
                      placeholder="Opcional"
                    />
                  </Field>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Telefone / WhatsApp" required error={errors.telefone}>
                    <Input
                      value={form.telefone}
                      onChange={(e) => set('telefone', maskPhone(e.target.value))}
                      placeholder="(11) 99999-9999"
                      inputMode="tel"
                      autoComplete="tel"
                    />
                  </Field>
                  <Field label="CEP" error={errors.cep}>
                    <Input
                      value={form.cep}
                      onChange={(e) => set('cep', maskCep(e.target.value))}
                      placeholder="00000-000"
                      inputMode="numeric"
                      autoComplete="postal-code"
                    />
                  </Field>
                </div>

                <Field label="Endereço completo" required error={errors.endereco}>
                  <Input
                    value={form.endereco}
                    onChange={(e) => set('endereco', e.target.value)}
                    placeholder="Rua, número, complemento e bairro"
                    autoComplete="street-address"
                  />
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label={isPj ? 'Cidade da empresa' : 'Cidade'}
                    required
                    hint={isPj ? options.cidades_label : undefined}
                    error={errors.cidade}
                  >
                    {isPj && options.cidades?.length ? (
                      <Select
                        value={form.cidade}
                        onChange={(v) => set('cidade', v)}
                        invalid={Boolean(errors.cidade)}
                      >
                        <option value="">Selecione…</option>
                        {options.cidades.map((cidade) => (
                          <option key={cidade} value={cidade}>
                            {cidade}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <Input
                        value={form.cidade}
                        onChange={(e) => set('cidade', e.target.value)}
                        placeholder="Cidade onde você mora"
                      />
                    )}
                  </Field>
                  <Field label="E-mail" required={isPj} error={errors.email}>
                    <Input
                      value={form.email}
                      onChange={(e) => set('email', e.target.value)}
                      placeholder="voce@email.com"
                      inputMode="email"
                      autoComplete="email"
                    />
                  </Field>
                </div>
              </div>
            </>
          )}

          {/* ---------------- Etapa 2: atividade e renda / empresa ---------------- */}
          {step === STEP_RENDA && isPj && (
            <>
              <StepHeader
                icon={BriefcaseBusiness}
                title="Dados da empresa"
                subtitle="CNPJ, atividade, faturamento e o valor de crédito que você precisa."
              />
              <div className="space-y-5">
                <SectionTitle>A empresa</SectionTitle>

                <Field label="CNPJ" required error={errors.cnpj}>
                  <Input
                    value={form.cnpj}
                    onChange={(e) => set('cnpj', maskCnpj(e.target.value))}
                    placeholder="00.000.000/0000-00"
                    inputMode="numeric"
                  />
                </Field>

                <Field label="Atividade da empresa" required error={errors.profissao}>
                  <Input
                    value={form.profissao}
                    onChange={(e) => set('profissao', e.target.value)}
                    placeholder="Ex: Comércio, Prestação de serviços…"
                  />
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label="Tempo de CNPJ ativo"
                    required
                    error={errors.tempo_atividade}
                  >
                    <Select
                      value={form.tempo_atividade}
                      onChange={(v) => set('tempo_atividade', v)}
                      invalid={Boolean(errors.tempo_atividade)}
                    >
                      <option value="">Selecione…</option>
                      {(options.tempos_cnpj || []).map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field
                    label="Média de faturamento mensal"
                    required
                    error={errors.faturamento}
                  >
                    <Select
                      value={form.faturamento}
                      onChange={(v) => set('faturamento', v)}
                      invalid={Boolean(errors.faturamento)}
                    >
                      <option value="">Selecione…</option>
                      {(options.faturamento || []).map((f) => (
                        <option key={f.value} value={f.value}>
                          {f.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>

                <Field
                  label="Endereço completo da empresa"
                  required
                  error={errors.endereco_empresa}
                >
                  <Input
                    value={form.endereco_empresa}
                    onChange={(e) => set('endereco_empresa', e.target.value)}
                    placeholder="Rua, número, complemento e bairro"
                  />
                </Field>

                <Field
                  label="Telefone da empresa"
                  required
                  error={errors.telefone_empresa}
                >
                  <Input
                    value={form.telefone_empresa}
                    onChange={(e) => set('telefone_empresa', maskPhone(e.target.value))}
                    placeholder="(16) 99999-9999"
                    inputMode="tel"
                  />
                </Field>

                <Field
                  label="Chave PIX"
                  hint="CPF, CNPJ, telefone, e-mail ou aleatória"
                  error={errors.chave_pix}
                >
                  <Input
                    value={form.chave_pix}
                    onChange={(e) => set('chave_pix', e.target.value)}
                    placeholder="CPF, CNPJ, telefone, e-mail ou aleatória"
                  />
                </Field>

                <SectionTitle>Crédito</SectionTitle>

                <Field label="Valor desejado" required error={errors.valor_desejado}>
                  <Select
                    value={form.valor_desejado}
                    onChange={(v) => {
                      set('valor_desejado', v);
                      set('possui_avalista', v === '2000');
                    }}
                    invalid={Boolean(errors.valor_desejado)}
                  >
                    <option value="">Selecione…</option>
                    {(options.valores || []).map((v) => (
                      <option key={v.value} value={v.value}>
                        {v.label}
                      </option>
                    ))}
                  </Select>
                </Field>

                {form.valor_desejado === '2000' && (
                  <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                    O crédito de R$ 2.000 exige avalista (pessoa física ou jurídica). Nossa
                    equipe pedirá os documentos do avalista no WhatsApp após o envio da ficha.
                  </p>
                )}
              </div>
            </>
          )}

          {step === STEP_RENDA && !isPj && (
            <>
              <StepHeader
                icon={BriefcaseBusiness}
                title="Conte como você trabalha"
                subtitle="As próximas perguntas e documentos mudam conforme o seu tipo de renda."
              />
              <div className="space-y-5">
                <SectionTitle>Sua atividade</SectionTitle>

                <Field
                  label="Tipo de renda"
                  required
                  hint="Nos ajuda a entender de onde vem sua renda."
                  error={errors.tipo_renda}
                >
                  <Select
                    value={form.tipo_renda}
                    onChange={(v) => set('tipo_renda', v)}
                    invalid={Boolean(errors.tipo_renda)}
                  >
                    <option value="">Selecione…</option>
                    {options.tipos_renda.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </Select>
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Profissão" error={errors.profissao}>
                    <Input
                      value={form.profissao}
                      onChange={(e) => set('profissao', e.target.value)}
                      placeholder="Ex: Diarista, Pedreiro…"
                    />
                  </Field>
                  <Field label="Local de trabalho" error={errors.local_trabalho}>
                    <Input
                      value={form.local_trabalho}
                      onChange={(e) => set('local_trabalho', e.target.value)}
                      placeholder="Empresa ou autônomo"
                    />
                  </Field>
                </div>

                <Field label="Tempo de atividade" error={errors.tempo_atividade}>
                  <Select
                    value={form.tempo_atividade}
                    onChange={(v) => set('tempo_atividade', v)}
                  >
                    <option value="">Selecione…</option>
                    {options.tempos_atividade.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </Select>
                </Field>

                <SectionTitle>Renda e pagamento</SectionTitle>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Renda mensal" error={errors.renda_mensal}>
                    <Input
                      value={form.renda_mensal}
                      onChange={(e) => set('renda_mensal', maskBrl(e.target.value))}
                      placeholder="R$ 0,00"
                      inputMode="numeric"
                    />
                  </Field>
                  <Field label="Data de pagamento" error={errors.data_pagamento}>
                    <Input
                      value={form.data_pagamento}
                      onChange={(e) => set('data_pagamento', e.target.value)}
                      placeholder="Ex: dia 5, todo dia 15…"
                    />
                  </Field>
                </div>

                <Field
                  label="Chave PIX"
                  hint="CPF, telefone, e-mail ou aleatória"
                  error={errors.chave_pix}
                >
                  <Input
                    value={form.chave_pix}
                    onChange={(e) => set('chave_pix', e.target.value)}
                    placeholder="CPF, telefone, e-mail ou aleatória"
                  />
                </Field>

                <SectionTitle>O que você precisa</SectionTitle>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Valor desejado" required error={errors.valor_desejado}>
                    <Input
                      value={form.valor_desejado}
                      onChange={(e) => set('valor_desejado', maskBrl(e.target.value))}
                      placeholder="R$ 0,00"
                      inputMode="numeric"
                    />
                  </Field>
                  <Field label="Possui avalista?">
                    <Select
                      value={form.possui_avalista ? 'sim' : 'nao'}
                      onChange={(v) => set('possui_avalista', v === 'sim')}
                    >
                      <option value="nao">Não</option>
                      <option value="sim">Sim</option>
                    </Select>
                  </Field>
                </div>
              </div>
            </>
          )}

          {/* ---------------- Etapa 3: documentos ---------------- */}
          {step === STEP_DOCUMENTOS && (
            <>
              <StepHeader
                icon={Paperclip}
                title="Envie seus documentos"
                subtitle={
                  isPj
                    ? 'Documentos da empresa e do responsável, alinhados ao atendimento Nexus PJ.'
                    : 'A lista abaixo já está ajustada ao tipo de renda que você informou.'
                }
              />
              <div className="space-y-4">
                <div className="rounded-lg bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
                  Pode fotografar com o celular. Aceitamos JPG, PNG e PDF de até{' '}
                  {Math.round((options.upload_max_bytes || 0) / 1024 / 1024)} MB por arquivo. Cada
                  documento é enviado na hora — se precisar parar, é só voltar depois pelo mesmo
                  link.
                </div>

                {errors.documentos && (
                  <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{errors.documentos}</span>
                  </div>
                )}

                {exigidos.map((requisito) => (
                  <DocumentoCard
                    key={requisito.tipo}
                    requisito={requisito}
                    anexos={anexos.filter((a) => a.tipo === requisito.tipo)}
                    enviando={enviandoTipo === requisito.tipo}
                    erro={erroDoc[requisito.tipo]}
                    onEnviar={(file) => enviarDocumento(requisito.tipo, file)}
                    onRemover={removerDocumento}
                  />
                ))}

                <p className="text-center text-xs text-muted-foreground">
                  {anexos.length} de {exigidos.length} documentos enviados
                </p>
              </div>
            </>
          )}

          {/* ---------------- Etapa 4: referências ---------------- */}
          {step === STEP_REFERENCIAS && (
            <>
              <StepHeader
                icon={Users}
                title="Complete suas referências"
                subtitle="Redes sociais, indicação e duas pessoas que possam confirmar seus dados."
              />
              <div className="space-y-5">
                <Field
                  label="Redes sociais"
                  required
                  hint='Informe os perfis que você usa. Se não tiver redes sociais, escreva "Não uso".'
                  error={errors.redes_sociais}
                >
                  <Input
                    value={form.redes_sociais}
                    onChange={(e) => set('redes_sociais', e.target.value)}
                    placeholder="Ex.: Instagram @seunome, Facebook Seu Nome — ou “Não uso”"
                  />
                </Field>

                <Field label="Quem indicou você?" required error={errors.indicado_por}>
                  <Input
                    value={form.indicado_por}
                    onChange={(e) => set('indicado_por', e.target.value)}
                    placeholder="Nome da pessoa — ou “Ninguém”"
                  />
                </Field>

                <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                  Escolha duas pessoas adultas que conheçam você e avise antes de indicar o contato
                  delas.
                </div>

                {([0, 1] as const).map((index) => (
                  <div key={index} className="space-y-4 rounded-lg border p-4">
                    <SectionTitle>
                      {index === 0 ? 'Primeiro contato' : 'Segundo contato'}
                    </SectionTitle>

                    <Field
                      label="Nome completo"
                      required
                      error={errors[`ref${index + 1}_nome`]}
                    >
                      <Input
                        value={form.referencias[index].nome}
                        onChange={(e) => setReference(index, 'nome', e.target.value)}
                        placeholder="Nome do contato"
                      />
                    </Field>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field
                        label="Relação com você"
                        required
                        error={errors[`ref${index + 1}_relacao`]}
                      >
                        <Select
                          value={form.referencias[index].relacao}
                          onChange={(v) => setReference(index, 'relacao', v)}
                          invalid={Boolean(errors[`ref${index + 1}_relacao`])}
                        >
                          <option value="">Selecione…</option>
                          {options.relacoes_referencia.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </Select>
                      </Field>

                      <Field
                        label="Telefone / WhatsApp"
                        required
                        error={errors[`ref${index + 1}_telefone`]}
                      >
                        <Input
                          value={form.referencias[index].telefone}
                          onChange={(e) =>
                            setReference(index, 'telefone', maskPhone(e.target.value))
                          }
                          placeholder="(11) 99999-9999"
                          inputMode="tel"
                        />
                      </Field>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* ---------------- Etapa 5: segurança ---------------- */}
          {step === STEP_SEGURANCA && (
            <>
              <StepHeader
                icon={ShieldCheck}
                title="Revise a privacidade e confirme sua localização"
                subtitle="Reunimos as duas confirmações em uma única etapa."
              />
              <div className="space-y-5">
                <div className="rounded-lg border p-4">
                  <h3 className="text-sm font-semibold">Como seus dados serão usados</h3>
                  <p className="mt-2 text-sm text-muted-foreground">
                    A {empresaNome} coletará e tratará os dados pessoais e documentos que você
                    fornecer nesta ficha — incluindo nome, CPF, RG, contato, endereço, localização
                    (GPS), dados profissionais e bancários, redes sociais e contatos de referência.
                  </p>

                  <button
                    type="button"
                    onClick={() => setLgpdOpen((v) => !v)}
                    className="mt-2 text-sm font-medium text-primary underline-offset-4 hover:underline"
                  >
                    {lgpdOpen ? 'Ocultar detalhes da LGPD' : 'Leia os detalhes da LGPD'}
                  </button>

                  {lgpdOpen && (
                    <div className="mt-3 space-y-2 border-t pt-3 text-xs leading-relaxed text-muted-foreground">
                      <p>
                        <strong>Finalidade.</strong> Os dados são usados exclusivamente para
                        analisar sua solicitação de crédito, confirmar sua identidade e entrar em
                        contato sobre o resultado.
                      </p>
                      <p>
                        <strong>Base legal.</strong> O tratamento ocorre com base no seu
                        consentimento e na execução de procedimentos preliminares relacionados a
                        contrato, conforme o art. 7º da Lei 13.709/2018.
                      </p>
                      <p>
                        <strong>Compartilhamento.</strong> Seus dados podem ser compartilhados com
                        bureaus de crédito e parceiros necessários à análise, sempre limitados a
                        essa finalidade.
                      </p>
                      <p>
                        <strong>Seus direitos.</strong> Você pode solicitar a qualquer momento
                        acesso, correção, portabilidade ou exclusão dos seus dados, além de
                        revogar este consentimento, entrando em contato com a {empresaNome}.
                      </p>
                      <p>
                        <strong>Retenção.</strong> Os dados são mantidos pelo prazo necessário à
                        análise e às obrigações legais aplicáveis.
                      </p>
                    </div>
                  )}

                  <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-lg bg-muted/50 p-3">
                    <input
                      type="checkbox"
                      checked={lgpdAccepted}
                      onChange={(e) => {
                        setLgpdAccepted(e.target.checked);
                        setErrors((prev) => {
                          const next = { ...prev };
                          delete next.lgpd;
                          return next;
                        });
                      }}
                      className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--primary)]"
                    />
                    <span className="text-sm">
                      Li e concordo com o tratamento dos meus dados pessoais para fins de análise
                      de crédito, nos termos acima.
                    </span>
                  </label>
                  {errors.lgpd && (
                    <p className="mt-2 flex items-center gap-1 text-xs font-medium text-destructive">
                      <AlertCircle className="h-3.5 w-3.5" />
                      {errors.lgpd}
                    </p>
                  )}
                </div>

                <div className="rounded-lg border p-4">
                  <h3 className="text-sm font-semibold">Confirme sua localização</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Compartilhe sua localização atual para confirmar o endereço informado. Ela é
                    obrigatória para enviar a ficha.
                  </p>

                  {geo ? (
                    <div className="mt-3 flex items-start gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                      <div>
                        <p className="font-medium">Localização confirmada</p>
                        <p className="text-xs opacity-80">
                          {geo.latitude.toFixed(5)}, {geo.longitude.toFixed(5)}
                          {geo.accuracy ? ` · precisão de ${Math.round(geo.accuracy)} m` : ''}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={requestGeo}
                      disabled={geoLoading}
                      className="mt-3 w-full"
                    >
                      {geoLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <MapPin className="h-4 w-4" />
                      )}
                      {geoLoading ? 'Obtendo localização…' : 'Compartilhar minha localização'}
                    </Button>
                  )}

                  {(geoError || errors.geo) && (
                    <p className="mt-2 flex items-start gap-1 text-xs font-medium text-destructive">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      {geoError || errors.geo}
                    </p>
                  )}
                </div>

                {submitError && (
                  <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{submitError}</span>
                  </div>
                )}

                {Object.keys(errors).some((k) => !['lgpd', 'geo'].includes(k)) && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                    Alguns campos das etapas anteriores precisam de ajuste. Volte e confira os
                    itens destacados.
                  </div>
                )}
              </div>
            </>
          )}

          {/* ---------------- Etapa 6: agradecimento ---------------- */}
          {isThanks && (
            <div className="py-6 text-center">
              <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                <CheckCircle2 className="h-8 w-8" />
              </div>
              <h2 className="text-xl font-semibold">Ficha enviada com sucesso</h2>
              <p className="mx-auto mt-3 max-w-md text-sm text-muted-foreground">
                Obrigado, {form.nome_completo.split(/\s+/)[0] || 'tudo certo'}! Recebemos seus
                dados e nossa equipe entrará em contato pelo WhatsApp informado para dar
                continuidade à análise.
              </p>
              <p className="mt-4 text-xs text-muted-foreground">
                Você já pode fechar esta página.
              </p>
            </div>
          )}

          {/* ---------------- Navegação ---------------- */}
          {!isThanks && (
            <div className="mt-8 flex items-center justify-between gap-3 border-t pt-5">
              <Button
                type="button"
                variant="ghost"
                onClick={goBack}
                disabled={step === 1 || submitting}
              >
                <ArrowLeft className="h-4 w-4" />
                Voltar
              </Button>

              {step < STEP_SEGURANCA ? (
                <Button type="button" onClick={goNext}>
                  Continuar
                  <ArrowRight className="h-4 w-4" />
                </Button>
              ) : (
                <Button type="button" onClick={submit} disabled={submitting}>
                  {submitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  {submitting ? 'Enviando…' : 'Enviar ficha'}
                </Button>
              )}
            </div>
          )}
        </div>

        {!isThanks && (
          <p className="mt-4 text-center text-xs text-muted-foreground">
            Seus dados são enviados de forma segura para {empresaNome}.
          </p>
        )}
      </main>
    </div>
  );
}
