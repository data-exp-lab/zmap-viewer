import { copyFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

const OUT_DIR = 'python/src/zmap_viewer/static'

// The notebook widget's bundle (see python/). anywidget loads it as one ES module from a blob: URL,
// so everything, dynamic imports included, goes in a single file. It never includes a dataset: the
// dataset plugin is left out on purpose, and the Python side sends the data at run time.
export default defineConfig({
  plugins: [
    vue(),
    {
      name: 'copy-document-schema',
      closeBundle() {
        copyFileSync('schemas/viewer-document.schema.json', `${OUT_DIR}/viewer-document.schema.json`)
      },
    },
  ],
  publicDir: false,
  resolve: {
    alias: [{ find: /^\.\/createMeshWorker\.ts$/, replacement: fileURLToPath(new URL('./src/widget/createMeshWorker.ts', import.meta.url)) }],
  },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: OUT_DIR,
    emptyOutDir: true,
    lib: {
      entry: 'src/widget/index.ts',
      formats: ['es'],
      fileName: () => 'widget.js',
      cssFileName: 'widget',
    },
    rolldownOptions: { output: { codeSplitting: false } },
    // laz-perf's wasm and other assets would otherwise be separate files.
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
  },
})
