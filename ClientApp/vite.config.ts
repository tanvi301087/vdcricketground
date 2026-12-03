/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';

// Company name and colours come from the shared brand config (ClientApp/brand/brand.json).
const brand = JSON.parse(readFileSync(new URL('./brand/brand.json', import.meta.url), 'utf8')) as {
  name: string; shortName: string; tagline: string; colors: { navy: string };
};

// The React app is served by the ASP.NET Core app in production (same origin, cookie auth).
// In development, Vite proxies /api to the .NET backend so cookies and CSRF work the same way.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const backend = env.BACKEND_URL || 'https://localhost:7180';

  return {
    plugins: [
      react(),
      // index.html placeholders: %BRAND_NAME%, %BRAND_SHORT_NAME%, %BRAND_COLOR%
      {
        name: 'brand-html',
        transformIndexHtml: (html: string) => html.replaceAll('%BRAND_NAME%', brand.name).replaceAll('%BRAND_SHORT_NAME%', brand.shortName)
          .replaceAll('%BRAND_COLOR%', brand.colors.navy),
      },
      // Installable app + offline app shell. Only the app's own files (HTML, JS, CSS, icons, fonts)
      // are cached; /api is never cached, so booking data and the login session always come live
      // from the server.
      VitePWA({
        // Ask before switching to a new version, so a half-filled form is never reloaded away.
        registerType: 'prompt',
        // Registered from React (src/components/common/PwaStatus.tsx).
        injectRegister: false,
        includeAssets: ['favicon.png', 'apple-touch-icon-180x180.png'],
        manifest: {
          id: '/',
          name: brand.name,
          short_name: brand.shortName,
          description: `${brand.tagline}: customers, bookings, calendar, payments and reports.`,
          start_url: '/',
          scope: '/',
          display: 'standalone',
          orientation: 'any',
          background_color: '#f4f6fb',
          theme_color: brand.colors.navy,
          icons: [
            { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
            { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
            { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
            { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
          shortcuts: [
            { name: 'New Booking', url: '/bookings/new', icons: [{ src: 'pwa-192x192.png', sizes: '192x192' }] },
            { name: 'Calendar', url: '/calendar', icons: [{ src: 'pwa-192x192.png', sizes: '192x192' }] },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
          // Client routes (/bookings/5, /calendar?…) open the cached index.html, like the server fallback.
          navigateFallback: '/index.html',
          // …but never for the API.
          navigateFallbackDenylist: [/^\/api(\/|$)/],
          // bootstrap-icons loads its font as "…woff2?<32-char hash>"; match it to the cached file.
          ignoreURLParametersMatching: [/^utm_/, /^fbclid$/, /^[a-f0-9]{32}$/],
          cleanupOutdatedCaches: true,
        },
      }),
    ],
    server: {
      port: 5173,
      proxy: {
        '/api': { target: backend, changeOrigin: true, secure: false },
      },
    },
    build: {
      // Output straight into the .NET app's wwwroot, which serves index.html for all client routes.
      outDir: '../wwwroot',
      emptyOutDir: true,
      sourcemap: false,
      chunkSizeWarningLimit: 700,
    },
    test: {
      globals: true,
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
    },
  };
});
