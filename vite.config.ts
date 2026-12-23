import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'src/web',
  base: new URL(process.env.PUBLIC_URL || 'http://localhost').pathname.replace(/\/?$/, '/'),
  plugins: [react()],
  build: { outDir: '../../dist/web', emptyOutDir: true },
  server: { proxy: { '/api': 'http://localhost:8787', '/media': 'http://localhost:8787' } },
});
