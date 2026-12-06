import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'promote-tracker-html-to-index',
      apply: 'build',
      closeBundle(error?: Error): void {
        if (error) return;
        const outDir = path.resolve(__dirname, 'dist-tracker');
        const trackHtml = path.resolve(outDir, 'track.html');
        const indexHtml = path.resolve(outDir, 'index.html');
        if (fs.existsSync(trackHtml)) {
          fs.renameSync(trackHtml, indexHtml);
        }
      },
    },
  ],
  build: {
    outDir: 'dist-tracker',
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve(__dirname, 'track.html'),
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
});
