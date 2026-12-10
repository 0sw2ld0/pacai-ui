import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@pacai-ui/lang-core': fileURLToPath(new URL('../lang-core/src/index.ts', import.meta.url)),
      '@pacai-ui/react-shared': fileURLToPath(new URL('../react-shared/src/index.ts', import.meta.url)),
    },
  },
  esbuild: { jsx: 'automatic' },
  test: { environment: 'jsdom', include: ['test/**/*.test.tsx'] },
});
