import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import { datasetPlugin } from './scripts/dataset-plugin.ts'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue(), datasetPlugin()],
})
