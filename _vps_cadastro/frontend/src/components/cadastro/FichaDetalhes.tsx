import { useState } from 'react';
import { toast } from 'sonner';
import {
  Download,
  ExternalLink,
  FileText,
  ImageIcon,
  Loader2,
  MapPin,
  MessageCircle,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { formatStoredPhone } from '@/lib/br-masks';
import type { Ficha } from '@/types/cadastro';

const INCOME_LABELS: Record<string, string> = {
  clt: 'CLT (carteira assinada)',
  servidor: 'Servidor público',
  aposentado: 'Aposentado / Pensionista INSS',
  beneficiario: 'Beneficiário (BPC / Bolsa Família)',
  autonomo: 'Autônomo / Informal',
  mei: 'MEI',
  empresario: 'Empresário (CNPJ)',
  outro: 'Outro',
};

const DOC_LABELS: Record<string, string> = {
  identidade_frente: 'RG ou CNH — frente',
  identidade_verso: 'RG ou CNH — verso',
  selfie_documento: 'Selfie com o documento',
  comprovante_residencia: 'Comprovante de residência',
  extrato_bancario: 'Extrato bancário',
  holerite: 'Holerite',
  ctps: 'Carteira de trabalho',
  contracheque: 'Contracheque',
  extrato_beneficio: 'Extrato do benefício',
  cartao_cnpj: 'Cartão CNPJ',
  contrato_social: 'Contrato social',
  endereco_empresa: 'Comprovante de endereço da empresa',
  fotos_local: 'Fotos do local de trabalho',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function brl(value: number | null): string {
  if (value === null || value === undefined) return '—';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
}

function Row({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="flex flex-col gap-0.5 border-b py-2 last:border-b-0 sm:flex-row sm:items-baseline sm:gap-3">
      <span className="w-44 shrink-0 text-xs uppercase tracking-wide text-muted-foreground">
        {label}
      </span>
      <span className="break-words text-sm">{value || '—'}</span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="mb-1 text-sm font-semibold">{title}</h3>
      <div className="rounded-lg border px-3">{children}</div>
    </div>
  );
}

export function FichaDetalhes({
  ficha,
  onClose,
  onContact,
}: {
  ficha: Ficha;
  onClose: () => void;
  onContact: () => void;
}) {
  const [abrindo, setAbrindo] = useState<string | null>(null);

  const mapsUrl =
    ficha.geo_latitude !== null && ficha.geo_longitude !== null
      ? `https://www.google.com/maps/search/?api=1&query=${ficha.geo_latitude},${ficha.geo_longitude}`
      : null;

  const documentos = ficha.documentos || [];

  /**
   * Os arquivos não são servidos estaticamente (contêm RG, holerite e
   * comprovante de residência), então não dá para usar um link direto: é
   * preciso passar pelo cliente autenticado e abrir o blob.
   */
  const abrirDocumento = async (docId: string, baixar: boolean) => {
    setAbrindo(docId);
    try {
      const res = await api.get(`/cadastro/fichas/${ficha.id}/documentos/${docId}`, {
        responseType: 'blob',
      });
      const url = URL.createObjectURL(res.data as Blob);
      if (baixar) {
        const doc = documentos.find((d) => d.id === docId);
        const a = document.createElement('a');
        a.href = url;
        a.download = doc?.nome || 'documento';
        a.click();
      } else {
        window.open(url, '_blank', 'noopener');
      }
      // O blob precisa sobreviver à abertura da aba.
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Não foi possível abrir o documento';
      toast.error(msg);
    } finally {
      setAbrindo(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-xl bg-card shadow-xl sm:rounded-xl">
        <div className="flex items-start justify-between gap-3 border-b p-5">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold leading-tight">
              {ficha.nome_completo}
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {ficha.empresa_nome ? `${ficha.empresa_nome} · ` : ''}recebida em{' '}
              {new Date(ficha.created_at).toLocaleString('pt-BR', {
                dateStyle: 'short',
                timeStyle: 'short',
              })}
            </p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} className="shrink-0">
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          <Section title="Identificação">
            <Row label="CPF" value={ficha.cpf} />
            {ficha.cnpj ? <Row label="CNPJ" value={ficha.cnpj} /> : null}
            <Row label="RG" value={ficha.rg} />
            <Row label="WhatsApp" value={formatStoredPhone(ficha.whatsapp)} />
            <Row label="E-mail" value={ficha.email} />
            <Row label="CEP" value={ficha.cep} />
            <Row label="Endereço" value={ficha.endereco} />
            {ficha.endereco_empresa ? (
              <Row label="Endereço da empresa" value={ficha.endereco_empresa} />
            ) : null}
            {ficha.telefone_empresa ? (
              <Row
                label="Telefone da empresa"
                value={formatStoredPhone(ficha.telefone_empresa)}
              />
            ) : null}
            <Row label="Cidade" value={ficha.cidade} />
          </Section>

          <Section title={ficha.cnpj ? 'Empresa e crédito' : 'Atividade e renda'}>
            <Row
              label={ficha.cnpj ? 'Atividade' : 'Tipo de renda'}
              value={
                ficha.cnpj
                  ? ficha.profissao
                  : ficha.tipo_renda
                    ? INCOME_LABELS[ficha.tipo_renda] || ficha.tipo_renda
                    : null
              }
            />
            {!ficha.cnpj && <Row label="Profissão" value={ficha.profissao} />}
            {!ficha.cnpj && <Row label="Local de trabalho" value={ficha.local_trabalho} />}
            <Row
              label={ficha.cnpj ? 'Tempo de CNPJ' : 'Tempo de atividade'}
              value={ficha.tempo_atividade}
            />
            <Row
              label={ficha.cnpj ? 'Faturamento (faixa)' : 'Renda mensal'}
              value={ficha.cnpj ? ficha.data_pagamento || brl(ficha.renda_mensal) : brl(ficha.renda_mensal)}
            />
            {!ficha.cnpj && <Row label="Data de pagamento" value={ficha.data_pagamento} />}
            <Row label="Chave PIX" value={ficha.chave_pix} />
            <Row label="Valor desejado" value={ficha.valor_desejado} />
            <Row label="Possui avalista" value={ficha.possui_avalista ? 'Sim' : 'Não'} />
          </Section>

          <Section title="Referências">
            <Row label="Redes sociais" value={ficha.redes_sociais} />
            <Row label="Quem indicou" value={ficha.indicado_por} />
            <Row
              label="1º contato"
              value={
                ficha.ref1_nome
                  ? `${ficha.ref1_nome} · ${ficha.ref1_relacao || '—'} · ${formatStoredPhone(
                      ficha.ref1_telefone || ''
                    )}`
                  : null
              }
            />
            <Row
              label="2º contato"
              value={
                ficha.ref2_nome
                  ? `${ficha.ref2_nome} · ${ficha.ref2_relacao || '—'} · ${formatStoredPhone(
                      ficha.ref2_telefone || ''
                    )}`
                  : null
              }
            />
          </Section>

          <div>
            <h3 className="mb-1 flex items-center justify-between text-sm font-semibold">
              <span>Documentos enviados</span>
              <span className="text-xs font-normal text-muted-foreground">
                {documentos.length} arquivo{documentos.length === 1 ? '' : 's'}
                {ficha.documentos_arquivados_em && ' · já na Documentação do cliente'}
              </span>
            </h3>
            <div className="rounded-lg border">
              {documentos.length === 0 ? (
                <p className="px-3 py-4 text-sm text-muted-foreground">
                  Esta ficha foi enviada antes dos anexos passarem a ser exigidos.
                </p>
              ) : (
                <ul className="divide-y">
                  {documentos.map((doc) => (
                    <li key={doc.id} className="flex items-center gap-3 px-3 py-2">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                        {doc.mime === 'application/pdf' ? (
                          <FileText className="h-4 w-4" />
                        ) : (
                          <ImageIcon className="h-4 w-4" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">
                          {DOC_LABELS[doc.tipo] || doc.tipo}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {doc.nome} · {formatBytes(doc.tamanho)}
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Abrir"
                          disabled={abrindo === doc.id}
                          onClick={() => abrirDocumento(doc.id, false)}
                        >
                          {abrindo === doc.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <ExternalLink className="h-4 w-4" />
                          )}
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Baixar"
                          disabled={abrindo === doc.id}
                          onClick={() => abrirDocumento(doc.id, true)}
                        >
                          <Download className="h-4 w-4" />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <Section title="Consentimento e localização">
            <Row
              label="LGPD aceita"
              value={
                ficha.lgpd_aceito
                  ? `Sim${
                      ficha.lgpd_aceito_em
                        ? ` em ${new Date(ficha.lgpd_aceito_em).toLocaleString('pt-BR')}`
                        : ''
                    }`
                  : 'Não'
              }
            />
            <Row
              label="Localização"
              value={
                ficha.geo_latitude !== null && ficha.geo_longitude !== null
                  ? `${ficha.geo_latitude}, ${ficha.geo_longitude}${
                      ficha.geo_precisao_m ? ` (±${Math.round(ficha.geo_precisao_m)} m)` : ''
                    }`
                  : null
              }
            />
            {ficha.contatado && (
              <Row
                label="Contato feito"
                value={[
                  ficha.contatado_em
                    ? new Date(ficha.contatado_em).toLocaleString('pt-BR')
                    : null,
                  ficha.contatado_por,
                  ficha.contatado_template ? `template ${ficha.contatado_template}` : null,
                  ficha.contatado_conexao,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              />
            )}
          </Section>

          {mapsUrl && (
            <Button variant="outline" asChild className="w-full">
              <a href={mapsUrl} target="_blank" rel="noopener noreferrer">
                <MapPin className="h-4 w-4" />
                Abrir localização no mapa
              </a>
            </Button>
          )}

          <p className="flex items-start gap-2 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
            O titular autorizou o tratamento destes dados para análise de crédito. Use apenas
            para essa finalidade.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 border-t p-5">
          <Button variant="ghost" onClick={onClose}>
            Fechar
          </Button>
          <Button onClick={onContact}>
            <MessageCircle className="h-4 w-4" />
            {ficha.contatado ? 'Contatar novamente' : 'Contatar'}
          </Button>
        </div>
      </div>
    </div>
  );
}
