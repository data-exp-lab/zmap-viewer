import basicSsl from '@vitejs/plugin-basic-ssl'
import vue from '@vitejs/plugin-vue'
import { configDefaults, defineConfig } from 'vitest/config'
import { datasetPlugin } from './scripts/dataset-plugin.ts'

// https://vite.dev/config/
export default defineConfig({
  // SHARE_HTTPS=1 serves over HTTPS with a self-signed certificate, so phones on the network get the
  // secure context that WebRTC sharing needs.
  plugins: [vue(), datasetPlugin(), ...(process.env.SHARE_HTTPS === '1' ? [basicSsl()] : [])],
  // The worker's imports are code-split, which the default "iife" format cannot do.
  worker: { format: 'es' },
  test: {
    exclude: [...configDefaults.exclude, '.claude/**'],
  },
})
