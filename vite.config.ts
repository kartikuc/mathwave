import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// BASE_PATH lets the same app be served from a sub-path (e.g. /mathwave/ on GitHub Pages).
export default defineConfig({
  base: process.env.BASE_PATH || '/',
  plugins: [react()],
  server: { host: true, port: 5173 },
});
