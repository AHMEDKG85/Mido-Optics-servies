import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig } from 'vite';

const projectRoot = path.resolve(__dirname, 'mido-optics-tracking');

export default defineConfig({
  root: projectRoot,
  plugins: [react(), tailwindcss()],
  build: {
    outDir: path.resolve(__dirname, 'dist-tracker'),
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve(projectRoot, 'index.html'),
    },
  },
  resolve: {
    alias: {
      '@': projectRoot,
    },
  },
});
