import { defineConfig } from 'vite';

export default defineConfig({
  base: '/js/polyglot-reader/',
  publicDir: false,
  worker: {
    rollupOptions: {
      output: { entryFileNames: 'polyglot-reader-worker.js' },
    },
  },
  build: {
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        entryFileNames: 'polyglot-reader.js',
        assetFileNames: assetInfo => assetInfo.names?.some(name => name.endsWith('.css'))
          ? 'polyglot-reader.css'
          : 'polyglot-reader-[hash][extname]',
      },
    },
  },
});
