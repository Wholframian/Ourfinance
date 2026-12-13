/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// Ruta base: '/' en local o Vercel; '/Ourfinance/' en GitHub Pages (la fija el workflow)
const base = process.env.VITE_BASE ?? '/'

export default defineConfig({
  base,
  define: { __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Etxea',
        short_name: 'Etxea',
        description: 'Finanzas personales y compartidas de la pareja',
        lang: 'es',
        start_url: base,
        scope: base,
        display: 'standalone',
        // Se puede usar en vertical y en horizontal (móvil girado, tablet, ordenador)
        orientation: 'any',
        background_color: '#f8fafc',
        theme_color: '#0f172a',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Solo se cachean los estáticos de la app; los datos de Supabase nunca.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // El lector de PDF (importar extractos) se descarga solo cuando se usa
        globIgnores: ['**/pdf-*.js', '**/pdf.worker*'],
        navigateFallback: `${base}index.html`,
        runtimeCaching: [],
      },
    }),
  ],
  test: {
    environment: 'node',
  },
})
