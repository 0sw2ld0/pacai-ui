import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@pacai-ui/lang-core': fileURLToPath(new URL('../../packages/lang-core/src/index.ts', import.meta.url)),
    },
  },
});
