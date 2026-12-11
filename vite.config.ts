import vue from '@vitejs/plugin-vue'
import { configDefaults, defineConfig } from 'vitest/config'
import { datasetPlugin } from './scripts/dataset-plugin.ts'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue(), datasetPlugin()],
  // The worker's imports are code-split, which the default "iife" format cannot do.
  worker: { format: 'es' },
  test: {
    exclude: [...configDefaults.exclude, '.claude/**'],
  },
})
