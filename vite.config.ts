import { defineConfig } from 'vite';

// Relative base, so the build works at /desk-planner/ on Pages and anywhere else.
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
});
