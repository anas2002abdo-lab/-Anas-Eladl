import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';
import sharp from 'sharp';

// The exact logo file Anas sent (1080x1224 JPEG), stored base64 so it can
// travel through the text-only GitHub snapshot push byte for byte.
const OFFICIAL_LOGO_B64 = 'public/assets/brand/otlobha-logo-anas.b64';
const ICON_VERSION = 'transparent-logo-big-2';

// The official logo ships on a white background. Remove only the white
// connected to the image edges (flood fill), feather the boundary and
// un-blend it from white so no white halo remains on dark tab bars.
// Enclosed white details that are part of the artwork stay untouched.
async function transparentOfficialLogo(): Promise<Buffer> {
  const source = Buffer.from(fs.readFileSync(OFFICIAL_LOGO_B64, 'utf8').replace(/\s/g, ''), 'base64');
  const {data, info} = await sharp(source).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  const {width, height} = info;
  const px = new Uint8ClampedArray(data);
  const candidate = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
    const mn = Math.min(r, g, b), mx = Math.max(r, g, b);
    candidate[i] = mn > 188 && mx - mn < 52 ? 1 : 0;
  }
  const background = new Uint8Array(width * height);
  const queue: number[] = [];
  const seed = (i: number) => { if (candidate[i] && !background[i]) { background[i] = 1; queue.push(i); } };
  for (let x = 0; x < width; x++) { seed(x); seed((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { seed(y * width); seed(y * width + width - 1); }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head], x = i % width, y = (i / width) | 0;
    if (x > 0) seed(i - 1);
    if (x < width - 1) seed(i + 1);
    if (y > 0) seed(i - width);
    if (y < height - 1) seed(i + width);
  }
  const alpha = new Uint8Array(width * height).fill(255);
  for (let i = 0; i < width * height; i++) {
    if (!background[i]) continue;
    const mn = Math.min(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
    alpha[i] = Math.max(0, Math.min(255, Math.round(((240 - mn) * 255) / 52)));
  }
  // Erode alpha by one pixel to drop the JPEG fringe around the artwork.
  const eroded = new Uint8Array(alpha);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let m = 255;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && nx < width && ny >= 0 && ny < height) m = Math.min(m, alpha[ny * width + nx]);
        }
      }
      eroded[y * width + x] = m;
    }
  }
  for (let i = 0; i < width * height; i++) {
    const a = eroded[i];
    px[i * 4 + 3] = a;
    if (a > 0 && a < 255) {
      const f = a / 255;
      for (let c = 0; c < 3; c++) {
        px[i * 4 + c] = Math.max(0, Math.min(255, Math.round((px[i * 4 + c] - (1 - f) * 255) / f)));
      }
    }
  }
  // Trim the empty margin around the artwork (alpha bounding box) so the
  // logo fills the icon instead of floating small in the middle. Only
  // fully transparent border is removed; no part of the logo is cropped.
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (px[(y * width + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const pad = 4;
  const left = Math.max(0, minX - pad), top = Math.max(0, minY - pad);
  const trimWidth = Math.min(width - left, maxX - minX + 1 + pad * 2);
  const trimHeight = Math.min(height - top, maxY - minY + 1 + pad * 2);
  return sharp(Buffer.from(px.buffer), {raw: {width, height, channels: 4}})
    .extract({left, top, width: trimWidth, height: trimHeight})
    .png()
    .toBuffer();
}

function icoFromPngs(pngs: {size: number; data: Buffer}[]): Buffer {
  const header = Buffer.alloc(6 + pngs.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  let offset = header.length;
  pngs.forEach(({size, data}, index) => {
    const at = 6 + index * 16;
    header.writeUInt8(size >= 256 ? 0 : size, at);
    header.writeUInt8(size >= 256 ? 0 : size, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(data.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...pngs.map(({data}) => data)]);
}

// Regenerate every site icon from the official logo at build time so the
// tab / PWA / share icons always show the real transparent logo instead of
// the generic placeholder artwork that used to sit in public/.
function officialLogoIcons() {
  return {
    name: 'official-logo-icons',
    apply: 'build' as const,
    async closeBundle() {
      const distDir = path.resolve(__dirname, 'dist');
      const iconsDir = path.join(distDir, 'icons');
      fs.mkdirSync(iconsDir, {recursive: true});
      const logo = await transparentOfficialLogo();
      // Fill the icon: scale the trimmed logo to the largest size that fits
      // with only a hairline safe margin, centered on transparency.
      // Maskable icons keep the platform safe zone so masks never crop it.
      const png = async (size: number, marginRatio = 0.015) => {
        const margin = Math.round(size * marginRatio);
        const inner = size - margin * 2;
        const scaled = await sharp(logo)
          .resize(inner, inner, {fit: 'inside', background: {r: 0, g: 0, b: 0, alpha: 0}})
          .png()
          .toBuffer();
        const meta = await sharp(scaled).metadata();
        return sharp({create: {width: size, height: size, channels: 4, background: {r: 0, g: 0, b: 0, alpha: 0}}})
          .composite([{input: scaled, left: Math.round((size - (meta.width || inner)) / 2), top: Math.round((size - (meta.height || inner)) / 2)}])
          .png()
          .toBuffer();
      };
      const write = async (file: string, data: Buffer) => fs.writeFileSync(file, data);
      await write(path.join(iconsDir, 'otlobha-logo-transparent.png'), logo);
      const favicons: {size: number; data: Buffer}[] = [];
      for (const size of [16, 32, 48, 96, 144]) {
        const data = await png(size);
        favicons.push({size, data});
        await write(path.join(iconsDir, `favicon-${size}x${size}.png`), data);
      }
      const ico = icoFromPngs(favicons);
      await write(path.join(iconsDir, 'favicon.ico'), ico);
      await write(path.join(distDir, 'favicon.ico'), ico);
      const apple = await png(180);
      await write(path.join(iconsDir, 'apple-touch-icon.png'), apple);
      await write(path.join(distDir, 'apple-touch-icon.png'), apple);
      for (const [name, size, marginRatio] of [['pwa-192x192.png', 192, 0.015], ['pwa-512x512.png', 512, 0.015], ['pwa-maskable-512x512.png', 512, 0.1]] as const) {
        const data = await png(size, marginRatio);
        await write(path.join(iconsDir, name), data);
        await write(path.join(distDir, name), data);
      }
      const ogLogo = await sharp(logo)
        .resize(1160, 606, {fit: 'inside', background: {r: 0, g: 0, b: 0, alpha: 0}})
        .png()
        .toBuffer();
      const ogMeta = await sharp(ogLogo).metadata();
      const og = await sharp({create: {width: 1200, height: 630, channels: 4, background: {r: 0, g: 0, b: 0, alpha: 0}}})
        .composite([{input: ogLogo, left: Math.round((1200 - (ogMeta.width || 606)) / 2), top: Math.round((630 - (ogMeta.height || 606)) / 2)}])
        .png()
        .toBuffer();
      await write(path.join(iconsDir, 'og-image.png'), og);
      // Small header logo: the same official artwork resized to the size
      // it is actually displayed at (44-48px, 3x for retina), instead of
      // shipping the 93KB original for a thumbnail slot.
      const headerLogoSource = path.resolve(
        __dirname,
        'public/assets/aistudio/Picsart_25-11-19_14-05-26-471_82d5a262.jpg',
      );
      if (fs.existsSync(headerLogoSource)) {
        const brandDir = path.join(distDir, 'assets/brand');
        fs.mkdirSync(brandDir, {recursive: true});
        const headerLogo = await sharp(headerLogoSource)
          .resize(144, 144, {fit: 'inside'})
          .webp({quality: 85})
          .toBuffer();
        await write(path.join(brandDir, 'otlobha-logo-header.webp'), headerLogo);
      }
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      officialLogoIcons(),
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        // Only tiny assets are precached. The large PWA icons stay in the
        // manifest (fetched by the browser only if the user installs the
        // site) instead of downloading ~600KB in the background on the
        // first visit of every customer.
        includeAssets: ['icons/favicon-32x32.png', 'manifest-merchant.webmanifest'],
        manifest: {
          id: '/',
          name: 'اطلبها – Otlobha Super App',
          short_name: 'اطلبها',
          description: 'منصة خدمات متكاملة للتجارة المحلية والتوصيل والصيدليات والنقل الذكي والطرود بالمنزلة.',
          theme_color: '#A92224',
          background_color: '#F8FAFC',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          lang: 'ar',
          dir: 'rtl',
          icons: [
            {
              src: '/icons/pwa-192x192.png?v=' + ICON_VERSION,
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/icons/pwa-512x512.png?v=' + ICON_VERSION,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/icons/pwa-maskable-512x512.png?v=' + ICON_VERSION,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
          shortcuts: [
            {
              name: 'تطبيق العميل – اطلبها',
              short_name: 'العميل',
              description: 'فتح تطبيق العميل للطلب من المتاجر والصيدليات والمشاوير',
              url: '/?portal=customer&standalone=1',
              icons: [{ src: '/icons/pwa-192x192.png?v=' + ICON_VERSION, sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'تطبيق الطيارين – اطلبها كابتن',
              short_name: 'الطيارين',
              description: 'فتح تطبيق الكابتن لاستلام الطلبات والمشاوير ونقطة البيع POS',
              url: '/?portal=captain&standalone=1',
              icons: [{ src: '/icons/pwa-192x192.png?v=' + ICON_VERSION, sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'بوابة التاجر والصيدلي',
              short_name: 'التاجر',
              description: 'إدارة طلبات المتجر والمنتجات',
              url: '/?portal=merchant&standalone=1',
              icons: [{ src: '/icons/pwa-192x192.png?v=' + ICON_VERSION, sizes: '192x192', type: 'image/png' }],
            },
          ],
        },
        workbox: {
          skipWaiting: true,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
          // Precache only the customer entry chunk + styles/icons. Lazy
          // portal/page chunks (admin/captain/merchant/xlsx/firebase…)
          // must not download in the background on first visit; they are
          // runtime-cached below after first real use.
          globPatterns: ['assets/index-*.js', 'assets/*.css', 'icons/favicon-32x32.png'],
          globIgnores: ['assets/aistudio/**', 'icons/og-image.png', 'icons/otlobha-logo-transparent.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
          navigateFallback: null,
          runtimeCaching: [
            {
              urlPattern: ({ url }) => url.pathname.startsWith('/assets/'),
              handler: 'CacheFirst',
              options: {
                cacheName: 'lazy-chunks-cache',
                expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 30 },
                cacheableResponse: { statuses: [200] },
              },
            },
            {
              urlPattern: ({ request, url }) =>
                request.mode === 'navigate' &&
                !url.pathname.startsWith('/api/') &&
                !url.pathname.startsWith('/ws/'),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'pages-cache',
                networkTimeoutSeconds: 3,
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24,
                },
                cacheableResponse: {
                  statuses: [200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    build: {
      sourcemap: false,
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      fs: {
        deny: [
          '.env',
          '.env.*',
          '*.db',
          '*.db-*',
          '*.sqlite*',
          '.backups',
          '.backups/**',
          'server.ts',
          'server.js',
          'src/server',
          'src/server/**',
          'scripts',
          'scripts/**',
          'tests',
          'tests/**',
          'deploy',
          'deploy/**',
          'mobile',
          'mobile/**',
        ],
      },
    },
  };
});
