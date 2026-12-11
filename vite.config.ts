import vue from '@vitejs/plugin-vue'
import { configDefaults, defineConfig } from 'vitest/config'
import { datasetPlugin } from './scripts/dataset-plugin.ts'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue(), datasetPlugin()],
  test: {
    exclude: [...configDefaults.exclude, '.claude/**'],
  },
})
