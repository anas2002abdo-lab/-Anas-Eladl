import sharp from 'sharp';
import { GoogleGenAI } from '@google/genai';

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

async function isolateForegroundWithGemini(normalizedJpeg: Buffer): Promise<Buffer | null> {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash-image',
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: 'image/jpeg',
                data: normalizedJpeg.toString('base64'),
              },
            },
            {
              text: 'Remove the background completely and place the exact product centered on a pure solid white (#FFFFFF) e-commerce studio background. Preserve every detail, shape, color, and label text of the product faithfully without altering or distorting the product.',
            },
          ],
        },
      ],
    });

    const parts = response.candidates?.[0]?.content?.parts || [];
    for (const part of parts) {
      if (part.inlineData?.data && String(part.inlineData.mimeType || '').startsWith('image/')) {
        return Buffer.from(part.inlineData.data, 'base64');
      }
    }
    return null;
  } catch (err) {
    console.warn('[ProductImageAI] Gemini background isolation unavailable, using studio fallback:', err);
    return null;
  }
}

/**
 * Lightweight border flood-fill fallback when Gemini image editing is unavailable:
 * removes uniform outer background pixels connected to the image edges.
 */
async function stripBorderBackgroundFallback(normalizedPng: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(normalizedPng)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height } = info;
  const out = Buffer.from(data);

  // Sample 4 corner pixels to estimate background color
  const cornerOffsets = [
    0,
    (width - 1) * 4,
    (height - 1) * width * 4,
    ((height - 1) * width + (width - 1)) * 4,
  ];
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  for (const off of cornerOffsets) {
    bgR += out[off];
    bgG += out[off + 1];
    bgB += out[off + 2];
  }
  bgR = Math.round(bgR / 4);
  bgG = Math.round(bgG / 4);
  bgB = Math.round(bgB / 4);

  const threshold = 42;
  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  const tryEnqueue = (x: number, y: number) => {
    const idx = y * width + x;
    if (visited[idx]) return;
    const off = idx * 4;
    const dr = Math.abs(out[off] - bgR);
    const dg = Math.abs(out[off + 1] - bgG);
    const db = Math.abs(out[off + 2] - bgB);
    if (dr + dg + db <= threshold * 3 && Math.max(dr, dg, db) <= threshold) {
      visited[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    tryEnqueue(x, 0);
    tryEnqueue(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    tryEnqueue(0, y);
    tryEnqueue(width - 1, y);
  }

  while (head < tail) {
    const idx = queue[head++];
    out[idx * 4 + 3] = 0;
    const x = idx % width;
    const y = (idx - x) / width;
    if (x > 0) tryEnqueue(x - 1, y);
    if (x < width - 1) tryEnqueue(x + 1, y);
    if (y > 0) tryEnqueue(x, y - 1);
    if (y < height - 1) tryEnqueue(x, y + 1);
  }

  return sharp(out, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

/**
 * Isolates the product using Gemini image editing (with lightweight sharp fallback)
 * and places it centered on a pure solid white (#FFFFFF) 800x800 studio background.
 */
export async function processProductImageWhiteBackground(
  imageDataUrl: string,
  mimeTypeHint?: string
): Promise<WhiteBackgroundResult> {
  const startedAt = Date.now();
  const { buffer } = decodeImageInput(imageDataUrl, mimeTypeHint);

  let normalizedJpeg: Buffer;
  let normalizedPng: Buffer;
  try {
    const base = sharp(buffer).rotate().resize({
      width: 1024,
      height: 1024,
      fit: 'inside',
      withoutEnlargement: true,
    });
    normalizedJpeg = await base.clone().jpeg({ quality: 90 }).toBuffer();
    normalizedPng = await base.clone().png().toBuffer();
  } catch {
    throw new ProductImageAiError(
      'الملف المرفوع ليس صورة صالحة. يرجى اختيار صورة واضحة للمنتج.',
      400,
      'INVALID_IMAGE_FILE'
    );
  }

  const aiResult = await isolateForegroundWithGemini(normalizedJpeg);
  const isolatedBuffer = aiResult ?? (await stripBorderBackgroundFallback(normalizedPng));

  try {
    let trimmedFg = isolatedBuffer;
    try {
      const candidate = await sharp(isolatedBuffer)
        .trim({ threshold: 14 })
        .png()
        .toBuffer();
      const meta = await sharp(candidate).metadata();
      if ((meta.width ?? 0) >= 24 && (meta.height ?? 0) >= 24) {
        trimmedFg = candidate;
      }
    } catch {
      // Keep untrimmed image if trim fails (e.g. near-uniform image)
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
      .jpeg({ quality: 86, mozjpeg: true })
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
