import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const { PGRAPH_DEV_API_ORIGIN: apiProxyTarget } = loadEnv(
    mode,
    '.',
    'PGRAPH_DEV_API_ORIGIN',
  );

  return {
    plugins: [react()],
    server: {
      host: '0.0.0.0',
      port: 5173,
      proxy: apiProxyTarget
        ? { '/api/v1': { target: apiProxyTarget, ws: true } }
        : undefined,
    },
    preview: {
      host: '0.0.0.0',
      port: 4173,
    },
    test: {
      environment: 'jsdom',
      setupFiles: './src/test/setup.ts',
    },
  };
});

