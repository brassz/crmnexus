import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const OCR_LANG = process.env.OCR_LANG || 'por';
const OCR_MAX_PAGES = Number(process.env.OCR_MAX_PAGES || 10);
const OCR_DPI = Number(process.env.OCR_DPI || 150);
const PDF_TEXT_TIMEOUT_MS = Number(process.env.PDF_TEXT_TIMEOUT_MS || 20_000);
const OCR_PAGE_TIMEOUT_MS = Number(process.env.OCR_PAGE_TIMEOUT_MS || 45_000);
const MAX_TEXT_CHARS = Number(process.env.DOC_MAX_TEXT_CHARS || 200_000);

/** Abaixo disso um PDF é tratado como digitalizado (sem camada de texto). */
const PDF_TEXT_MIN_CHARS = 180;

export type ExtractionMethod = 'pdf-text' | 'pdf-ocr' | 'image-ocr' | 'plain' | 'none';

export interface ExtractedText {
  text: string;
  method: ExtractionMethod;
  chars: number;
  pages: number;
  ocr_used: boolean;
  error?: string;
}

const EMPTY: ExtractedText = {
  text: '',
  method: 'none',
  chars: 0,
  pages: 0,
  ocr_used: false,
};

const binaryCache = new Map<string, boolean>();

async function hasBinary(bin: string): Promise<boolean> {
  const cached = binaryCache.get(bin);
  if (cached !== undefined) return cached;
  let ok = false;
  try {
    await execFileAsync('which', [bin], { timeout: 5_000 });
    ok = true;
  } catch {
    ok = false;
  }
  binaryCache.set(bin, ok);
  if (!ok) console.warn('[DocText] binário ausente:', bin);
  return ok;
}

export async function ocrToolingStatus(): Promise<Record<string, boolean>> {
  const [pdftotext, pdftoppm, tesseract] = await Promise.all([
    hasBinary('pdftotext'),
    hasBinary('pdftoppm'),
    hasBinary('tesseract'),
  ]);
  return { pdftotext, pdftoppm, tesseract };
}

function cleanup(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]{2,}/g, '  ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT_CHARS);
}

/** Camada de texto nativa do PDF, preservando colunas (importante para extratos). */
async function pdfTextLayer(file: string): Promise<{ text: string; pages: number }> {
  const { stdout } = await execFileAsync(
    'pdftotext',
    ['-layout', '-enc', 'UTF-8', '-f', '1', '-l', String(OCR_MAX_PAGES), file, '-'],
    { timeout: PDF_TEXT_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 }
  );
  const text = cleanup(stdout || '');
  const pages = (stdout.match(/\f/g)?.length || 0) + 1;
  return { text, pages };
}

async function tesseractOnFile(file: string): Promise<string> {
  const { stdout } = await execFileAsync(
    'tesseract',
    [file, 'stdout', '-l', OCR_LANG, '--psm', '6'],
    { timeout: OCR_PAGE_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 }
  );
  return stdout || '';
}

/** PDF digitalizado: rasteriza cada página e passa OCR. Custa caro em CPU. */
async function pdfOcr(file: string): Promise<{ text: string; pages: number }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfocr-'));
  try {
    await execFileAsync(
      'pdftoppm',
      [
        '-r',
        String(OCR_DPI),
        '-gray',
        '-png',
        '-f',
        '1',
        '-l',
        String(OCR_MAX_PAGES),
        file,
        path.join(dir, 'pg'),
      ],
      { timeout: OCR_PAGE_TIMEOUT_MS * 2, maxBuffer: 8 * 1024 * 1024 }
    );

    const images = fs
      .readdirSync(dir)
      .filter((f) => f.toLowerCase().endsWith('.png'))
      .sort();

    const parts: string[] = [];
    for (const image of images) {
      try {
        parts.push(await tesseractOnFile(path.join(dir, image)));
      } catch (err) {
        console.warn(
          '[DocText] OCR página falhou:',
          image,
          err instanceof Error ? err.message : err
        );
      }
    }
    return { text: cleanup(parts.join('\n')), pages: images.length };
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

function looksBinary(buffer: Buffer): boolean {
  const head = buffer.subarray(0, 512);
  for (const byte of head) {
    if (byte === 0) return true;
  }
  return false;
}

/**
 * Extrai texto de um documento no disco. Ordem: camada de texto do PDF →
 * OCR do PDF rasterizado → OCR de imagem → texto puro.
 */
export async function extractDocumentText(
  file: string,
  mimeType?: string | null
): Promise<ExtractedText> {
  if (!file || !fs.existsSync(file)) {
    return { ...EMPTY, error: 'arquivo inexistente' };
  }

  const lower = file.toLowerCase();
  const mime = (mimeType || '').toLowerCase();
  const isPdf = mime.includes('pdf') || lower.endsWith('.pdf');
  const isImage =
    mime.startsWith('image/') || /\.(png|jpe?g|webp|bmp|tiff?|gif)$/i.test(lower);

  if (isPdf) {
    let layer = { text: '', pages: 0 };
    if (await hasBinary('pdftotext')) {
      try {
        layer = await pdfTextLayer(file);
      } catch (err) {
        console.warn('[DocText] pdftotext falhou:', err instanceof Error ? err.message : err);
      }
    }

    if (layer.text.length >= PDF_TEXT_MIN_CHARS) {
      return {
        text: layer.text,
        method: 'pdf-text',
        chars: layer.text.length,
        pages: layer.pages,
        ocr_used: false,
      };
    }

    if ((await hasBinary('pdftoppm')) && (await hasBinary('tesseract'))) {
      try {
        const ocr = await pdfOcr(file);
        if (ocr.text.length > layer.text.length) {
          return {
            text: ocr.text,
            method: 'pdf-ocr',
            chars: ocr.text.length,
            pages: ocr.pages,
            ocr_used: true,
          };
        }
      } catch (err) {
        console.warn('[DocText] OCR de PDF falhou:', err instanceof Error ? err.message : err);
      }
    }

    return {
      text: layer.text,
      method: layer.text ? 'pdf-text' : 'none',
      chars: layer.text.length,
      pages: layer.pages,
      ocr_used: false,
      error: layer.text ? undefined : 'PDF sem texto e OCR indisponível',
    };
  }

  if (isImage) {
    if (!(await hasBinary('tesseract'))) {
      return { ...EMPTY, error: 'tesseract indisponível' };
    }
    try {
      const text = cleanup(await tesseractOnFile(file));
      return {
        text,
        method: 'image-ocr',
        chars: text.length,
        pages: 1,
        ocr_used: true,
      };
    } catch (err) {
      return { ...EMPTY, error: err instanceof Error ? err.message : 'OCR falhou' };
    }
  }

  try {
    const buffer = fs.readFileSync(file);
    if (looksBinary(buffer)) {
      return { ...EMPTY, error: 'formato não suportado' };
    }
    const text = cleanup(buffer.toString('utf8'));
    return { text, method: 'plain', chars: text.length, pages: 1, ocr_used: false };
  } catch (err) {
    return { ...EMPTY, error: err instanceof Error ? err.message : 'leitura falhou' };
  }
}
