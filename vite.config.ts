import { defineConfig } from 'vite';

const API_PORT = process.env.PORT ?? '3001';
const API = `http://localhost:${API_PORT}`;

// Single-package setup: Vite serves the client on :5173 and proxies REST + WebSocket
// to the Node server so the browser only ever talks to one origin.
export default defineConfig({
  build: { outDir: 'dist/client', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 1200 },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: API, changeOrigin: true },
      '/ws': { target: API.replace('http', 'ws'), ws: true, changeOrigin: true },
    },
  },
});
