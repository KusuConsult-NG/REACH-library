import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { fileURLToPath, URL } from 'node:url'

// The app is served from a sub-path on GitHub Pages but from root in dev/preview.
// Set REACH_BASE at build time (e.g. REACH_BASE=/REACH-library/) when deploying.
const base = process.env.REACH_BASE ?? '/'

export default defineConfig({
  base,
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        id: '/',
        name: 'REACH — University of Jos Library',
        short_name: 'REACH',
        description:
          'Resource, Engagement, Academic, Community, Hub — discover, borrow and earn XP with University of Jos Library.',
        theme_color: '#38B6F0',
        background_color: '#F7FCFF',
        display: 'standalone',
        // No orientation lock: this was `portrait`, which is a phone-app
        // declaration — it tells an installing desktop or tablet that the app
        // only expects to be tall.
        display_override: ['standalone', 'minimal-ui'],
        // Clicking a REACH link focuses the window that is already open rather
        // than starting a second copy, as a desktop app would.
        launch_handler: { client_mode: 'focus-existing' },
        start_url: '.',
        scope: '.',
        categories: ['education', 'books', 'productivity'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // Relative, like start_url and scope: an absolute '/search' points at
        // the domain root and breaks on a sub-path deployment.
        shortcuts: [
          { name: 'Search the catalogue', short_name: 'Search', url: 'search' },
          { name: 'My loans', short_name: 'Loans', url: 'profile' },
          { name: 'Spend your XP', short_name: 'Rewards', url: 'rewards' },
        ],
        /*
         * A wide screenshot is how an app declares that it is also a desktop
         * app: without one, the richer install UI treats it as mobile-only.
         * Both are generated from the running build — see
         * `scripts/screenshots.mjs`.
         */
        screenshots: [
          {
            src: 'screenshots/wide.png',
            sizes: '1280x800',
            type: 'image/png',
            form_factor: 'wide',
            label: 'The REACH dashboard on a laptop',
          },
          {
            src: 'screenshots/narrow.png',
            sizes: '412x915',
            type: 'image/png',
            form_factor: 'narrow',
            label: 'The REACH dashboard on a phone',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        /*
         * The install screenshots are half a megabyte, and only the browser's
         * install UI ever reads them — on demand, not from this cache. They
         * were adding ~460 KiB to what every visitor downloads and stores on
         * first load, which on a phone on campus data is a real cost for
         * something no user ever sees.
         */
        globIgnores: ['**/screenshots/**'],
        navigateFallback: `${base}index.html`,
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // Catalogue reads stay usable offline; refreshed in the background.
            urlPattern: ({ url }) => url.pathname.startsWith('/api/catalogue'),
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'reach-catalogue',
              expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 7 },
            },
          },
          {
            urlPattern: ({ request }) => request.destination === 'image',
            handler: 'CacheFirst',
            options: {
              cacheName: 'reach-images',
              expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
})
