// web — Phase 1 scaffold. Implemented in Foundational tasks (see specs/001-base-infrastructure/tasks.md).
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
  },
});
