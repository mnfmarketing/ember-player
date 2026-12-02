import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Relative paths: the same build works at mnfmarketing.github.io/ember-player/ and on a custom domain.
export default defineConfig({
  base: './',
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(process.env.EMBER_WEB_VERSION || 'dev') },
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 900 },
  test: { environment: 'node' },
} as any)
