import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the same build works at the site root or under /igo3d/ on GitHub Pages.
  base: './',
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
  },
});
