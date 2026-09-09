import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  TIPOS_DOCUMENTO_VALIDOS,
  UPLOAD_MAX_ARQUIVOS,
  extensaoDe,
} from '../../shared/constants/cadastro-documentos.js';

/**
 * Arquivos das fichas de cadastro.
 *
 * Ficam dentro de `uploads/` porque é o único diretório com volume persistente,
 * mas o subdiretório `fichas/` é bloqueado no servidor estático (ver server.ts):
 * são RG, holerite e comprovante de residência de gente que ainda nem é cliente,
 * então só saem por rota autenticada.
 *
 * Enquanto o cliente preenche a ficha, os arquivos vivem em um rascunho
 * identificado por um UUID que o navegador guarda junto com o formulário. No
 * envio, o rascunho vira a pasta definitiva da ficha.
 */

export interface DocumentoFicha {
  id: string;
  tipo: string;
  nome: string;
  mime: string;
  tamanho: number;
  /** Nome do arquivo em disco, relativo à pasta da ficha. */
  arquivo: string;
  enviado_em: string;
}

const RASCUNHO_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const MANIFESTO = 'manifesto.json';

function raiz(): string {
  return path.join(process.cwd(), 'uploads', 'fichas');
}

export function pastaRascunho(rascunhoId: string): string {
  if (!RASCUNHO_ID.test(rascunhoId)) throw new Error('Rascunho inválido');
  return path.join(raiz(), '_rascunhos', rascunhoId);
}

export function pastaFicha(empresaId: string, fichaId: string): string {
  // Ambos vêm de fonte confiável, mas o basename evita qualquer travessia.
  return path.join(raiz(), path.basename(empresaId), path.basename(fichaId));
}

/**
 * O manifesto é a fonte da verdade do rascunho: assim o cliente não decide
 * quais arquivos existem, ele só envia e remove.
 */
function lerManifesto(dir: string): DocumentoFicha[] {
  try {
    const raw = fs.readFileSync(path.join(dir, MANIFESTO), 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DocumentoFicha[]) : [];
  } catch {
    return [];
  }
}

function gravarManifesto(dir: string, docs: DocumentoFicha[]): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, MANIFESTO), JSON.stringify(docs, null, 2), 'utf8');
}

export function listarRascunho(rascunhoId: string): DocumentoFicha[] {
  return lerManifesto(pastaRascunho(rascunhoId));
}

export function salvarNoRascunho(
  rascunhoId: string,
  arquivo: { originalname: string; mimetype: string; buffer: Buffer },
  tipo: string
): DocumentoFicha {
  if (!TIPOS_DOCUMENTO_VALIDOS.has(tipo)) {
    throw new Error('Tipo de documento desconhecido');
  }

  const dir = pastaRascunho(rascunhoId);
  const docs = lerManifesto(dir);
  if (docs.length >= UPLOAD_MAX_ARQUIVOS) {
    throw new Error(`Limite de ${UPLOAD_MAX_ARQUIVOS} arquivos por ficha atingido`);
  }

  const id = crypto.randomUUID();
  const nomeEmDisco = `${id}${extensaoDe(arquivo.originalname, arquivo.mimetype)}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, nomeEmDisco), arquivo.buffer);

  const doc: DocumentoFicha = {
    id,
    tipo,
    nome: path.basename(arquivo.originalname).slice(0, 120) || nomeEmDisco,
    mime: arquivo.mimetype,
    tamanho: arquivo.buffer.length,
    arquivo: nomeEmDisco,
    enviado_em: new Date().toISOString(),
  };

  docs.push(doc);
  gravarManifesto(dir, docs);
  return doc;
}

export function removerDoRascunho(rascunhoId: string, docId: string): boolean {
  const dir = pastaRascunho(rascunhoId);
  const docs = lerManifesto(dir);
  const alvo = docs.find((d) => d.id === docId);
  if (!alvo) return false;

  try {
    fs.unlinkSync(path.join(dir, alvo.arquivo));
  } catch {
    /* arquivo já sumiu: seguir e limpar o manifesto */
  }
  gravarManifesto(
    dir,
    docs.filter((d) => d.id !== docId)
  );
  return true;
}

/**
 * Promove o rascunho à pasta definitiva da ficha. Devolve o índice que vai
 * para a coluna `documentos`.
 */
export function efetivarRascunho(
  rascunhoId: string,
  empresaId: string,
  fichaId: string
): DocumentoFicha[] {
  const origem = pastaRascunho(rascunhoId);
  const docs = lerManifesto(origem);
  if (!docs.length) return [];

  const destino = pastaFicha(empresaId, fichaId);
  fs.mkdirSync(destino, { recursive: true });

  const movidos: DocumentoFicha[] = [];
  for (const doc of docs) {
    const de = path.join(origem, doc.arquivo);
    const para = path.join(destino, doc.arquivo);
    try {
      fs.renameSync(de, para);
    } catch {
      // rename falha entre dispositivos diferentes; copiar resolve.
      try {
        fs.copyFileSync(de, para);
        fs.unlinkSync(de);
      } catch {
        continue; // arquivo perdido: não entra no índice
      }
    }
    movidos.push(doc);
  }

  try {
    fs.rmSync(origem, { recursive: true, force: true });
  } catch {
    /* a limpeza periódica pega o resto */
  }

  return movidos;
}

export function caminhoDoDocumento(
  empresaId: string,
  fichaId: string,
  doc: DocumentoFicha
): string {
  return path.join(pastaFicha(empresaId, fichaId), path.basename(doc.arquivo));
}

/**
 * Remove rascunhos que ninguém finalizou. Sem isso, cada formulário abandonado
 * depois de mandar as fotos deixa arquivos com dados pessoais no disco.
 */
export function limparRascunhosAntigos(horas = 48): { pastas: number; bytes: number } {
  const base = path.join(raiz(), '_rascunhos');
  let pastas = 0;
  let bytes = 0;

  let entradas: string[];
  try {
    entradas = fs.readdirSync(base);
  } catch {
    return { pastas, bytes };
  }

  const limite = Date.now() - horas * 60 * 60 * 1000;
  for (const entrada of entradas) {
    const dir = path.join(base, entrada);
    try {
      const stat = fs.statSync(dir);
      if (!stat.isDirectory() || stat.mtimeMs >= limite) continue;
      for (const arquivo of fs.readdirSync(dir)) {
        try {
          bytes += fs.statSync(path.join(dir, arquivo)).size;
        } catch {
          /* ignore */
        }
      }
      fs.rmSync(dir, { recursive: true, force: true });
      pastas += 1;
    } catch {
      /* ignore */
    }
  }

  return { pastas, bytes };
}
