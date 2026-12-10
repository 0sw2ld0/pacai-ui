import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const core = here('../lang-core/src/index.ts');

export default defineConfig({
  resolve: {
    alias: {
      '@pacai-ui/react-shared': here('../react-shared/src/index.ts'),
      'react-native-svg': here('./test/mocks/react-native-svg.tsx'),
      'react-native': here('./test/mocks/react-native.tsx'),
      // Mientras el núcleo no exporte todo desde index.ts, el tiempo de ejecución basta para dibujar.
      '@pacai-ui/lang-core': existsSync(core) ? core : here('../lang-core/src/runtime.ts'),
    },
  },
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    setupFiles: [here('./test/setup.ts')],
  },
});
