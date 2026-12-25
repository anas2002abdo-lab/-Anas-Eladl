import crypto from 'crypto';

interface ObjectStorageConfig {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl: string;
  region: string;
}

const ALLOWED_IMAGE_MIMES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const DATA_URL_IMAGE_RE = /^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB hard ceiling
const MAX_OFFLOADS_PER_REQUEST = 20;

// Routes that require raw base64 bytes (e.g. Gemini AI analysis / document upload) must not be offloaded before handler runs
const SKIP_OFFLOAD_PATH_PREFIXES = [
  '/api/ai/',
  '/api/cargo/estimate',
  '/api/merchant/onboarding/documents',
];

function getConfig(): ObjectStorageConfig | null {
  const endpoint = String(process.env.R2_ENDPOINT || process.env.S3_ENDPOINT || '')
    .trim()
    .replace(/\/+$/, '');
  const bucket = String(process.env.R2_BUCKET || process.env.S3_BUCKET || '').trim();
  const accessKeyId = String(process.env.R2_ACCESS_KEY_ID || process.env.S3_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = String(process.env.R2_SECRET_ACCESS_KEY || process.env.S3_SECRET_ACCESS_KEY || '').trim();
  const publicBaseUrl = String(process.env.R2_PUBLIC_URL || process.env.S3_PUBLIC_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const region = String(process.env.R2_REGION || process.env.S3_REGION || 'auto').trim() || 'auto';

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey || !publicBaseUrl) {
    return null;
  }

  try {
    const epUrl = new URL(endpoint);
    const pubUrl = new URL(publicBaseUrl);
    if (epUrl.protocol !== 'https:' && epUrl.protocol !== 'http:') return null;
    if (pubUrl.protocol !== 'https:' && pubUrl.protocol !== 'http:') return null;
  } catch {
    return null;
  }

  return { endpoint, bucket, accessKeyId, secretAccessKey, publicBaseUrl, region };
}

export function isObjectStorageConfigured(): boolean {
  return getConfig() !== null;
}

export function isObjectStoragePublicUrl(rawUrl: string): boolean {
  const cfg = getConfig();
  if (!cfg) return false;
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return false;
  return trimmed.startsWith(`${cfg.publicBaseUrl}/`) && !trimmed.includes('..') && !/[\r\n\0\s<>"]/.test(trimmed);
}

function sha256Hex(data: string | Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeS3Path(rawPath: string): string {
  return rawPath
    .split('/')
    .map((segment) => encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join('/');
}

function sanitizeFolder(rawFolder: string): string {
  const cleaned = String(rawFolder || 'uploads')
    .toLowerCase()
    .replace(/[^a-z0-9/_-]/g, '')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (!cleaned || cleaned.includes('..')) return 'uploads';
  return cleaned.slice(0, 80);
}

export async function uploadBufferToObjectStorage(params: {
  buffer: Buffer;
  mimeType: string;
  folder?: string;
}): Promise<string> {
  const cfg = getConfig();
  if (!cfg) {
    throw new Error('Object storage (Cloudflare R2 / S3) is not configured');
  }

  const normalizedMime = params.mimeType.toLowerCase() === 'image/jpg' ? 'image/jpeg' : params.mimeType.toLowerCase();
  const ext = ALLOWED_IMAGE_MIMES[normalizedMime];
  if (!ext) {
    throw new Error('Unsupported image MIME type for object storage');
  }
  if (params.buffer.length === 0 || params.buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error('Image exceeds maximum upload size (10 MB)');
  }

  const now = new Date();
  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const folder = sanitizeFolder(params.folder || 'uploads');
  const contentHash = sha256Hex(params.buffer);
  const rand = crypto.randomBytes(4).toString('hex');
  const objectKey = `${folder}/${yyyy}/${mm}/${contentHash.slice(0, 16)}-${rand}.${ext}`;

  const endpointUrl = new URL(cfg.endpoint);
  const basePathname = endpointUrl.pathname.replace(/\/+$/, '');
  const canonicalUri = `${basePathname}/${encodeS3Path(cfg.bucket)}/${encodeS3Path(objectKey)}`;
  const uploadUrl = `${endpointUrl.origin}${canonicalUri}`;

  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const hostHeader = endpointUrl.host;
  const service = 's3';
  const cacheControl = 'public, max-age=31536000, immutable';

  const canonicalHeaders =
    `cache-control:${cacheControl}\n` +
    `content-type:${normalizedMime}\n` +
    `host:${hostHeader}\n` +
    `x-amz-content-sha256:${contentHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'cache-control;content-type;host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    'PUT',
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    contentHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${cfg.region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, cfg.region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const authorizationHeader =
    `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const response = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Cache-Control': cacheControl,
      'Content-Type': normalizedMime,
      'x-amz-content-sha256': contentHash,
      'x-amz-date': amzDate,
      Authorization: authorizationHeader,
    },
    body: new Uint8Array(params.buffer),
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Object storage upload failed (HTTP ${response.status}): ${errText.slice(0, 200)}`);
  }

  return `${cfg.publicBaseUrl}/${objectKey}`;
}

export async function uploadDataUrlToObjectStorage(dataUrl: string, folder = 'uploads'): Promise<string | null> {
  if (!isObjectStorageConfigured()) return null;
  const trimmed = String(dataUrl || '').trim();
  const match = trimmed.match(DATA_URL_IMAGE_RE);
  if (!match) return null;

  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const b64Clean = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(b64Clean, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) return null;

  return uploadBufferToObjectStorage({ buffer, mimeType, folder });
}

function inferFolderFromPath(reqPath: string): string {
  const p = reqPath.toLowerCase();
  if (p.includes('/product')) return 'products';
  if (p.includes('/banner')) return 'banners';
  if (p.includes('/categor')) return 'categories';
  if (p.includes('/merchant')) return 'merchants';
  if (p.includes('/captain')) return 'captains';
  if (p.includes('/order')) return 'orders';
  if (p.includes('/home-service') || p.includes('/service')) return 'services';
  if (p.includes('/cargo')) return 'cargo';
  if (p.includes('/recipe')) return 'recipes';
  if (p.includes('/market')) return 'market';
  if (p.includes('/payment')) return 'payments';
  return 'media';
}

export function shouldSkipBodyImageOffload(reqPath: string): boolean {
  const lower = String(reqPath || '').toLowerCase();
  return SKIP_OFFLOAD_PATH_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

/**
 * Transparently replaces inline base64 data:image/... strings inside JSON request payloads
 * with short Cloudflare R2 / S3 public URLs when object storage is configured.
 * Falls back safely to the original value if R2 is not configured or an upload fails transiently.
 */
export async function offloadBodyDataUrlsToObjectStorage(body: unknown, reqPath: string): Promise<number> {
  if (!isObjectStorageConfigured() || !body || typeof body !== 'object') return 0;
  if (shouldSkipBodyImageOffload(reqPath)) return 0;

  const folder = inferFolderFromPath(reqPath);
  const state = { count: 0 };

  async function walk(node: unknown, depth: number): Promise<void> {
    if (depth > 6 || state.count >= MAX_OFFLOADS_PER_REQUEST || !node || typeof node !== 'object') {
      return;
    }

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length && state.count < MAX_OFFLOADS_PER_REQUEST; i++) {
        const item = node[i];
        if (typeof item === 'string' && item.length > 256 && item.startsWith('data:image/')) {
          try {
            const uploadedUrl = await uploadDataUrlToObjectStorage(item, folder);
            if (uploadedUrl) {
              node[i] = uploadedUrl;
              state.count += 1;
            }
          } catch (err) {
            console.warn('[ObjectStorage] Inline array image offload skipped:', err instanceof Error ? err.message : err);
          }
        } else if (item && typeof item === 'object') {
          await walk(item, depth + 1);
        }
      }
      return;
    }

    const record = node as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (state.count >= MAX_OFFLOADS_PER_REQUEST) break;
      const val = record[key];
      if (typeof val === 'string' && val.length > 256 && val.startsWith('data:image/')) {
        try {
          const uploadedUrl = await uploadDataUrlToObjectStorage(val, folder);
          if (uploadedUrl) {
            record[key] = uploadedUrl;
            state.count += 1;
          }
        } catch (err) {
          console.warn(`[ObjectStorage] Inline image offload skipped for "${key}":`, err instanceof Error ? err.message : err);
        }
      } else if (val && typeof val === 'object') {
        await walk(val, depth + 1);
      }
    }
  }

  await walk(body, 0);
  return state.count;
}

/**
 * Deletes objects previously uploaded to the configured R2/S3 bucket.
 * Only URLs under the configured public base URL are touched; anything
 * else (external links, data URLs, other buckets) is ignored so a listing
 * purge can never delete someone else's file. Returns how many objects
 * were deleted (404 counts as deleted: the goal state is "gone").
 */
export async function deleteObjectStorageUrls(rawUrls: string[]): Promise<number> {
  const cfg = getConfig();
  if (!cfg) return 0;
  const prefix = `${cfg.publicBaseUrl}/`;
  const keys = new Set<string>();
  for (const raw of rawUrls) {
    const url = String(raw || '').trim();
    if (!url.startsWith(prefix)) continue;
    let key = url.slice(prefix.length).split(/[?#]/)[0];
    try {
      key = key.split('/').map((seg) => decodeURIComponent(seg)).join('/');
    } catch {
      continue;
    }
    if (!key || key.includes('..') || key.startsWith('/') || /[\r\n\0]/.test(key)) continue;
    keys.add(key);
  }
  if (keys.size === 0) return 0;

  const endpointUrl = new URL(cfg.endpoint);
  const basePathname = endpointUrl.pathname.replace(/\/+$/, '');
  const emptyHash = sha256Hex('');
  let deleted = 0;

  for (const objectKey of keys) {
    const now = new Date();
    const canonicalUri = `${basePathname}/${encodeS3Path(cfg.bucket)}/${encodeS3Path(objectKey)}`;
    const deleteUrl = `${endpointUrl.origin}${canonicalUri}`;
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const canonicalHeaders =
      `host:${endpointUrl.host}\n` +
      `x-amz-content-sha256:${emptyHash}\n` +
      `x-amz-date:${amzDate}\n`;
    const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
    const canonicalRequest = ['DELETE', canonicalUri, '', canonicalHeaders, signedHeaders, emptyHash].join('\n');
    const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');
    const kDate = hmacSha256(`AWS4${cfg.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, cfg.region);
    const kService = hmacSha256(kRegion, 's3');
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');
    try {
      const response = await fetch(deleteUrl, {
        method: 'DELETE',
        headers: {
          'x-amz-content-sha256': emptyHash,
          'x-amz-date': amzDate,
          Authorization:
            `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, ` +
            `SignedHeaders=${signedHeaders}, Signature=${signature}`,
        },
        signal: AbortSignal.timeout(15000),
      });
      if (response.ok || response.status === 404) {
        deleted += 1;
      } else {
        console.warn(`[ObjectStorage] Delete failed for "${objectKey}" (HTTP ${response.status})`);
      }
    } catch (err) {
      console.warn(
        `[ObjectStorage] Delete failed for "${objectKey}":`,
        err instanceof Error ? err.message : err
      );
    }
  }
  return deleted;
}
