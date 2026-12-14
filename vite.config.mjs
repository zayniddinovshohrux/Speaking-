import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./client', import.meta.url));
const outDir = fileURLToPath(new URL('./dist', import.meta.url));

export default defineConfig({
  root,
  plugins: [react()],

  build: {
    outDir,
    emptyOutDir: true,
  },

  server: {
    host: '0.0.0.0',

    allowedHosts: [
      'assignments-wrote-ended-airport.trycloudflare.com',
      ...(process.env.FREECODE_PREVIEW_HOST
        ? [process.env.FREECODE_PREVIEW_HOST]
        : []),
    ],

    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3010',
        changeOrigin: false,
      },

      '/socket.io': {
        target: 'http://127.0.0.1:3010',
        ws: true,
      },

      '/ws': {
        target: 'ws://127.0.0.1:3010',
        ws: true,
      },
    },
  },
});
