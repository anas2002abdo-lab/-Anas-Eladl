import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { removeBackground, type Config } from '@imgly/background-removal-node';

const require = createRequire(import.meta.url);

export class ProductImageAiError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 500, code = 'IMAGE_BG_REMOVAL_FAILED') {
    super(message);
    this.name = 'ProductImageAiError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const MAX_INPUT_BYTES = 10 * 1024 * 1024; // 10 MB
const ALLOWED_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/heic',
  'image/heif',
]);

function resolveLocalModelPublicPath(): string {
  try {
    const pkgJsonPath = require.resolve('@imgly/background-removal-node/package.json');
    const distDir = path.join(path.dirname(pkgJsonPath), 'dist');
    const url = pathToFileURL(distDir).href;
    return url.endsWith('/') ? url : `${url}/`;
  } catch {
    const fallbackDir = path.resolve(process.cwd(), 'node_modules/@imgly/background-removal-node/dist');
    const url = pathToFileURL(fallbackDir).href;
    return url.endsWith('/') ? url : `${url}/`;
  }
}

function decodeImageInput(rawInput: string, fallbackMime?: string): { buffer: Buffer; mimeType: string } {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    throw new ProductImageAiError('يرجى اختيار أو التقاط صورة للمنتج أولًا.', 400, 'EMPTY_IMAGE');
  }

  let mimeType = (fallbackMime || 'image/jpeg').trim().toLowerCase();
  let base64Part = trimmed;

  const dataUrlMatch = /^data:([^;,]+);base64,(.+)$/is.exec(trimmed);
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1].trim().toLowerCase();
    base64Part = dataUrlMatch[2].replace(/\s+/g, '');
  } else if (/^https?:\/\//i.test(trimmed)) {
    throw new ProductImageAiError(
      'يُسمح برفع صورة من الجهاز أو التقاطها بالكاميرا فقط، ولا يُسمح بروابط الصور.',
      400,
      'URL_NOT_ALLOWED'
    );
  } else {
    base64Part = trimmed.replace(/\s+/g, '');
  }

  if (!ALLOWED_MIMES.has(mimeType)) {
    throw new ProductImageAiError(
      'صيغة الصورة غير مدعومة. يرجى اختيار صورة بصيغة JPG أو PNG أو WebP.',
      400,
      'UNSUPPORTED_IMAGE_FORMAT'
    );
  }

  const buffer = Buffer.from(base64Part, 'base64');
  if (!buffer.length) {
    throw new ProductImageAiError('تعذر قراءة بيانات الصورة المرفوعة.', 400, 'INVALID_BASE64');
  }
  if (buffer.length > MAX_INPUT_BYTES) {
    throw new ProductImageAiError('حجم الصورة كبير جدًا (الحد الأقصى 10 ميجابايت).', 413, 'IMAGE_TOO_LARGE');
  }

  return { buffer, mimeType };
}

export interface WhiteBackgroundResult {
  image_url: string;
  mime_type: string;
  width: number;
  height: number;
  bytes: number;
  ms: number;
}

/**
 * Uses the local ONNX ISNet AI foreground segmentation model (@imgly/background-removal-node)
 * to cleanly isolate the product and place it centered on a pure solid white (#FFFFFF) studio background.
 */
export async function processProductImageWhiteBackground(
  imageDataUrl: string,
  mimeTypeHint?: string
): Promise<WhiteBackgroundResult> {
  const startedAt = Date.now();
  const { buffer } = decodeImageInput(imageDataUrl, mimeTypeHint);

  let normalizedPng: Buffer;
  try {
    normalizedPng = await sharp(buffer)
      .rotate()
      .resize({
        width: 1024,
        height: 1024,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .png()
      .toBuffer();
  } catch (err) {
    throw new ProductImageAiError(
      'الملف المرفوع ليس صورة صالحة. يرجى اختيار صورة واضحة للمنتج.',
      400,
      'INVALID_IMAGE_FILE'
    );
  }

  const config: Config = {
    publicPath: resolveLocalModelPublicPath(),
    model: 'small',
    output: {
      format: 'image/png',
      quality: 0.95,
    },
  };

  let foregroundPng: Buffer;
  try {
    const inputBlob = new Blob([new Uint8Array(normalizedPng)], { type: 'image/png' });
    const resultBlob = await removeBackground(inputBlob, config);
    const arrayBuf = await resultBlob.arrayBuffer();
    foregroundPng = Buffer.from(arrayBuf);
  } catch (err) {
    console.error('[ProductImageAI] Background removal failed:', err);
    throw new ProductImageAiError(
      'تعذر حذف خلفية الصورة بالذكاء الاصطناعي حاليًا. يرجى المحاولة مرة أخرى بصورة أوضح.',
      502,
      'BG_REMOVAL_MODEL_ERROR'
    );
  }

  try {
    // Trim transparent margins around the isolated product so it sits nicely centered
    let trimmedFg = foregroundPng;
    try {
      const candidate = await sharp(foregroundPng)
        .trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 10 })
        .png()
        .toBuffer();
      const meta = await sharp(candidate).metadata();
      if ((meta.width ?? 0) >= 24 && (meta.height ?? 0) >= 24) {
        trimmedFg = candidate;
      }
    } catch {
      // Keep untrimmed foreground if trim fails (e.g. near-uniform image)
    }

    const canvasSize = 800;
    const innerMax = 680; // Clean studio whitespace padding (~7.5% on each side)

    const fittedFg = await sharp(trimmedFg)
      .resize({
        width: innerMax,
        height: innerMax,
        fit: 'inside',
        withoutEnlargement: false,
      })
      .png()
      .toBuffer();

    const finalJpeg = await sharp({
      create: {
        width: canvasSize,
        height: canvasSize,
        channels: 4,
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      },
    })
      .composite([{ input: fittedFg, gravity: 'centre' }])
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .jpeg({ quality: 88, mozjpeg: true })
      .toBuffer();

    const dataUrl = `data:image/jpeg;base64,${finalJpeg.toString('base64')}`;

    return {
      image_url: dataUrl,
      mime_type: 'image/jpeg',
      width: canvasSize,
      height: canvasSize,
      bytes: finalJpeg.length,
      ms: Date.now() - startedAt,
    };
  } catch (err) {
    console.error('[ProductImageAI] White canvas compositing failed:', err);
    throw new ProductImageAiError(
      'تعذر تجهيز الصورة بالخلفية البيضاء. يرجى المحاولة مرة أخرى.',
      500,
      'WHITE_BG_COMPOSITE_ERROR'
    );
  }
}
