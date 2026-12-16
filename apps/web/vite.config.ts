import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_');
  const buildDir = process.env.GONGXU_WEB_BUILD_DIR;
  return {
    plugins: [react()],
    build: { target: ['chrome80', 'safari15'], ...(buildDir ? { outDir: buildDir, emptyOutDir: false } : {}) },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:3001',
          rewrite: (path) => path.replace(/^\/api/, ''),
        },
      },
    },
  };
});
