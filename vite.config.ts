import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
export default defineConfig({
  root: at('./apps/web'),
  plugins: [react(), {
    name: 'gate0-local-route',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        const path = request.url?.split('?')[0];
        if (path === '/gate0') request.url = '/gate0.html';
        else if (path === '/auth/callback') request.url = '/index.html';
        next();
      });
    },
  }],
  resolve: { alias: { '@fcf/contracts': at('./packages/contracts/src/index.ts'), '@fcf/finance': at('./packages/finance/src/index.ts') } },
  build: { outDir: at('./dist'), emptyOutDir: true, chunkSizeWarningLimit: 900 },
  server: { port: 5173, strictPort: true },
});
