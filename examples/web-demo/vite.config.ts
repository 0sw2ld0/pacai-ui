import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: command === 'serve' ? Object.fromEntries(
      ['lang-core', 'react', 'react-shared'].map((name) => [
        `@pacai-ui/${name}`, fileURLToPath(new URL(`../../packages/${name}/src/index.ts`, import.meta.url)),
      ]),
    ) : {},
  },
}));
